import crypto from 'node:crypto';
import AppError from '../utils/AppError.js';
import { channelCredentials, isChannelConfigured } from '../config/automation-credentials.js';
import { getConfig } from './automation-config.js';
import { markWhatsAppRead } from './meta.service.js';
import { getMessage, newMessageIds, verifyPushToken } from './gmail.service.js';
import { recordEcho, recordInbound, recordStatus } from './social-inbox.service.js';
import { runAutomation, runCommentReply, runStoryReply } from './automation.service.js';

/**
 * Webhook receivers. They are served only by the API server (PUBLIC_API_URL); the web client
 * refuses these paths. Every request must prove it comes from Meta (HMAC signature) or Google
 * (signed OIDC token) before anything is read.
 */
export const META_CHANNELS = ['messenger', 'instagram', 'whatsapp'];
const safeEqual = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/* ───────────── Meta ───────────── */

/** GET handshake: Meta sends hub.verify_token and expects hub.challenge back. */
export function verifyMetaSubscription(channel, query) {
  const expected = channelCredentials(channel).verifyToken;
  const challenge = String(query['hub.challenge'] ?? '');
  if (query['hub.mode'] !== 'subscribe' || !expected || !safeEqual(String(query['hub.verify_token'] ?? ''), expected) || !/^[\w-]{1,128}$/.test(challenge)) {
    throw new AppError('Verification failed', 403);
  }
  return challenge;
}

/** X-Hub-Signature-256 = HMAC-SHA256(app secret, exact raw body). */
export function verifyMetaSignature(channel, rawBody, header) {
  const secret = channelCredentials(channel).appSecret;
  if (!secret || !Buffer.isBuffer(rawBody) || !header?.startsWith('sha256=')) return false;
  return safeEqual(`sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`, header);
}

const EXPECTED_OBJECT = { messenger: 'page', instagram: 'instagram', whatsapp: 'whatsapp_business_account' };

function metaAttachments(list = []) {
  return list.slice(0, 10).map((item) => ({
    type: String(item.type ?? 'file').slice(0, 30),
    url: typeof item.payload?.url === 'string' && item.payload.url.startsWith('https://') ? item.payload.url.slice(0, 2000) : '',
    name: '',
  }));
}

/** Handles one verified Meta webhook payload: store every message, then let the automation answer. */
export async function processMetaWebhook(channel, payload) {
  if (payload?.object !== EXPECTED_OBJECT[channel]) return;
  const credentials = channelCredentials(channel);
  const config = await getConfig();
  const ownIds = new Set([credentials.pageId, credentials.instagramAccountId, credentials.linkedPageId].filter(Boolean).map(String));
  const jobs = [];

  for (const entry of payload.entry ?? []) {
    // Messenger + Instagram direct messages
    for (const event of entry.messaging ?? []) {
      const senderId = String(event.sender?.id ?? '');
      const recipientId = String(event.recipient?.id ?? '');
      if (event.message?.is_echo) {
        jobs.push(recordEcho({ channel, externalUserId: recipientId, externalId: event.message.mid, text: event.message.text ?? '' }));
        continue;
      }
      if (!senderId || ownIds.has(senderId)) continue;
      jobs.push((async () => {
        const message = event.message ?? {};
        const isStoryReply = channel === 'instagram' && Boolean(message.reply_to?.story);
        const isStoryMention = channel === 'instagram' && Boolean(message.attachments?.some((item) => item.type === 'story_mention'));
        const text = event.postback ? (event.postback.title ?? '') : (message.text ?? '');
        const attachments = metaAttachments(message.attachments);
        if (!text && !attachments.length) return;
        const externalId = message.mid ?? (event.postback?.mid || undefined);
        const saved = await recordInbound({ channel, externalUserId: senderId, message: { externalId, text: isStoryMention && !text ? '[mentioned you in a story]' : text, attachments } });
        if (saved.duplicate || saved.blocked) return;
        if (isStoryReply || isStoryMention) return runStoryReply(saved.conversation, isStoryMention ? 'story_mention' : 'story_reply');
        const quick = message.quick_reply?.payload;
        return runAutomation(saved.conversation, { text, quickReplyIndex: quick?.startsWith('QR_') ? Number(quick.slice(3)) : undefined });
      })());
    }

    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      // WhatsApp Cloud API: messages + delivery statuses
      if (channel === 'whatsapp' && change.field === 'messages') {
        if (value.metadata?.phone_number_id && credentials.phoneNumberId && String(value.metadata.phone_number_id) !== String(credentials.phoneNumberId)) continue;
        const names = Object.fromEntries((value.contacts ?? []).map((contact) => [contact.wa_id, contact.profile?.name ?? '']));
        for (const message of value.messages ?? []) {
          jobs.push((async () => {
            const text = message.text?.body ?? message.button?.text ?? message.interactive?.button_reply?.title ?? message.interactive?.list_reply?.title
              ?? message[message.type]?.caption ?? '';
            const attachments = ['image', 'video', 'audio', 'document', 'sticker', 'location'].includes(message.type)
              ? [{ type: message.type, url: '', name: message.document?.filename ?? '' }] : [];
            if (!text && !attachments.length) return;
            const saved = await recordInbound({
              channel, externalUserId: message.from, profile: { name: names[message.from] ?? '', phone: `+${message.from}` },
              message: { externalId: message.id, text, attachments },
            });
            if (saved.duplicate || saved.blocked) return;
            if (config.channels?.whatsapp?.messages?.sendReadReceipts) markWhatsAppRead(message.id);
            const buttonId = message.interactive?.button_reply?.id;
            return runAutomation(saved.conversation, { text, quickReplyIndex: buttonId?.startsWith('QR_') ? Number(buttonId.slice(3)) : undefined });
          })());
        }
        for (const status of value.statuses ?? []) {
          jobs.push(recordStatus({ channel, externalId: status.id, status: status.status, error: status.errors?.[0]?.title ?? '' }));
        }
      }
      // Facebook Page comments
      if (channel === 'messenger' && change.field === 'feed' && value.item === 'comment' && value.verb === 'add') {
        if (value.from?.id && !ownIds.has(String(value.from.id)) && value.comment_id) {
          jobs.push(runCommentReply('messenger', { commentId: value.comment_id, fromId: String(value.from.id), name: value.from.name ?? '', text: value.message ?? '' }));
        }
      }
      // Instagram post comments
      if (channel === 'instagram' && change.field === 'comments') {
        if (value.from?.id && !ownIds.has(String(value.from.id)) && value.id) {
          jobs.push(runCommentReply('instagram', { commentId: value.id, fromId: String(value.from.id), name: value.from.username ?? '', text: value.text ?? '' }));
        }
      }
    }
  }
  const results = await Promise.allSettled(jobs);
  results.filter((result) => result.status === 'rejected').forEach((result) => console.error('[webhook]', result.reason));
}

/* ───────────── Gmail (Pub/Sub push) ───────────── */

export const verifyGmailPush = (authorization) => verifyPushToken(authorization);

let gmailQueue = Promise.resolve();

/** Pub/Sub push body: { message: { data: base64({ emailAddress, historyId }) } }. Processed one at a time. */
export function processGmailPush(body) {
  gmailQueue = gmailQueue.then(() => handleGmailPush(body)).catch((error) => console.error('[gmail push]', error.message));
  return gmailQueue;
}

async function handleGmailPush(body) {
  if (!isChannelConfigured('gmail')) return;
  let notification;
  try {
    notification = JSON.parse(Buffer.from(String(body?.message?.data ?? ''), 'base64').toString('utf8'));
  } catch {
    return;
  }
  const { emailAddress } = channelCredentials('gmail');
  if (String(notification.emailAddress ?? '').toLowerCase() !== emailAddress.toLowerCase()) return;

  for (const id of await newMessageIds(notification.historyId)) {
    const mail = await getMessage(id).catch(() => null);
    if (!mail || mail.labelIds.includes('SENT') || mail.labelIds.includes('DRAFT') || mail.labelIds.includes('SPAM')) continue;
    if (!mail.from.email || mail.from.email === emailAddress.toLowerCase()) continue;
    const saved = await recordInbound({
      channel: 'gmail',
      externalUserId: mail.from.email,
      profile: { name: mail.from.name, email: mail.from.email },
      message: { externalId: mail.id, text: mail.text, subject: mail.subject, attachments: mail.attachments },
      email: { threadId: mail.threadId, subject: mail.subject, messageIdHeader: mail.messageIdHeader.slice(0, 500), references: mail.references.slice(0, 4000) },
    });
    if (saved.duplicate || saved.blocked) continue;
    await runAutomation(saved.conversation, {
      text: `${mail.subject}\n${mail.text}`,
      email: { from: mail.from.email, autoGenerated: mail.autoGenerated, messageId: mail.id, threadId: mail.threadId },
    });
  }
}
