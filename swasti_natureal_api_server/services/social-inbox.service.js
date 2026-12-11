import AppError from '../utils/AppError.js';
import { assertObjectId, escapeRegex, parseListQuery } from '../utils/query.js';
import { AUTOMATION_CHANNELS } from '../models/Automation.js';
import { SocialConversation, SocialMessage } from '../models/SocialInbox.js';
import { getConfig } from './automation-config.js';
import { fetchMetaProfile, sendMetaMessage } from './meta.service.js';
import { sendEmail } from './gmail.service.js';
import { emitSocial } from './chat-events.js';
import { getSettings } from './setting.service.js';

/**
 * Customer inbox for Messenger, WhatsApp, Instagram and Gmail: every message in and out is stored
 * here, whether it came from a customer, the automation, a team member or the channel's own app.
 */
const PROFILE_TTL = 7 * 24 * 3600 * 1000;
const STATUS_RANK = { failed: 0, sent: 1, delivered: 2, read: 3 };
const preview = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
const isDuplicateKey = (error) => error?.code === 11000;

function assertChannel(channel) {
  if (!AUTOMATION_CHANNELS.includes(channel)) throw new AppError('Unknown channel', 404);
  return channel;
}

const publish = (type, conversation, message) => emitSocial({
  type, channel: conversation.channel, conversation: conversation.toJSON?.() ?? conversation, message: message?.toJSON?.() ?? message ?? null,
});

/* ───────────── Incoming ───────────── */

/**
 * Stores one customer message. Returns { duplicate: true } when the channel re-delivers a message
 * we already have (webhook retries), so the automation never answers twice.
 */
export async function recordInbound({ channel, externalUserId, profile = {}, message, email }) {
  if (message.externalId && await SocialMessage.exists({ channel, externalId: message.externalId })) return { duplicate: true };
  const now = new Date();
  const customerSet = Object.fromEntries(Object.entries(profile).filter(([, value]) => value).map(([key, value]) => [`customer.${key}`, String(value)]));
  const update = {
    $set: {
      ...customerSet,
      status: 'open',
      lastMessage: { text: preview(message.text || (message.attachments?.length ? `[${message.attachments[0].type}]` : '')), direction: 'in' },
      lastMessageAt: now,
      lastInboundAt: now,
      ...(email ? { email } : {}),
    },
    $inc: { unread: 1, messageCount: 1 },
  };
  const filter = { channel, externalUserId: String(externalUserId).slice(0, 254) };
  const blocked = Boolean((await SocialConversation.findOne(filter).select('blocked').lean())?.blocked);
  if (blocked) { // keep the record, but no unread badge, no reopening, no alert
    delete update.$set.status;
    update.$inc = { messageCount: 1 };
  }
  let conversation;
  try {
    conversation = await SocialConversation.findOneAndUpdate(filter, update, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    conversation = await SocialConversation.findOneAndUpdate(filter, update, { returnDocument: 'after' }); // lost an upsert race
  }

  let saved;
  try {
    saved = await SocialMessage.create({
      conversation: conversation._id, channel, direction: 'in', sender: 'customer', status: 'received',
      text: String(message.text ?? '').slice(0, 20000), subject: message.subject ?? '', attachments: message.attachments ?? [], externalId: message.externalId || undefined,
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    await SocialConversation.updateOne({ _id: conversation._id }, { $inc: { unread: blocked ? 0 : -1, messageCount: -1 } });
    return { duplicate: true };
  }

  if (blocked) {
    publish('conversation', conversation);
    return { duplicate: false, blocked: true, conversation, message: saved };
  }
  if ((channel === 'messenger' || channel === 'instagram') && (!conversation.profileFetchedAt || now - conversation.profileFetchedAt > PROFILE_TTL)) {
    const fetched = await fetchMetaProfile(channel, conversation.externalUserId);
    if (fetched) {
      conversation.set({ customer: { ...conversation.toObject().customer, ...Object.fromEntries(Object.entries(fetched).filter(([, value]) => value)) }, profileFetchedAt: now });
      await conversation.save();
    }
  }
  publish('message', conversation, saved);
  return { duplicate: false, conversation, message: saved };
}

/** A reply typed directly in Meta Business Suite / the Instagram app (webhook "echo"). Stored once. */
export async function recordEcho({ channel, externalUserId, externalId, text }) {
  const conversation = await SocialConversation.findOne({ channel, externalUserId });
  if (!conversation || !externalId) return;
  const result = await SocialMessage.updateOne(
    { channel, externalId },
    { $setOnInsert: { conversation: conversation._id, channel, direction: 'out', sender: 'page', status: 'sent', text: String(text ?? '').slice(0, 20000), externalId } },
    { upsert: true },
  );
  if (!result.upsertedCount) return; // we sent it ourselves; already stored
  conversation.set({ lastMessage: { text: preview(text), direction: 'out' }, lastMessageAt: new Date(), messageCount: conversation.messageCount + 1 });
  await conversation.save();
  publish('message', conversation, await SocialMessage.findOne({ channel, externalId }));
}

/** WhatsApp delivery receipts: sent → delivered → read (never goes backwards), or failed. */
export async function recordStatus({ channel, externalId, status, error = '' }) {
  if (!(status in STATUS_RANK)) return;
  const lower = Object.keys(STATUS_RANK).filter((key) => STATUS_RANK[key] < STATUS_RANK[status] || status === 'failed');
  const message = await SocialMessage.findOneAndUpdate(
    { channel, externalId, status: { $in: lower } },
    { $set: { status, ...(error ? { error: String(error).slice(0, 500) } : {}) } },
    { returnDocument: 'after' },
  );
  if (message) emitSocial({ type: 'status', channel, conversationId: String(message.conversation), message: message.toJSON() });
}

/* ───────────── Outgoing ───────────── */

/**
 * Sends a message to the customer on their channel and stores it (also when it fails).
 * sender: 'bot' (automation) or 'agent' (dashboard). Returns the stored message.
 */
export async function deliver(conversation, { text, sender, agent, quickReplies = [], automationKind = '', subject, automatic = sender === 'bot' }) {
  const config = await getConfig();
  const channelConfig = config.channels?.[conversation.channel] ?? {};
  let externalId = null;
  let emailSubject = '';
  let status = 'sent';
  let error = '';
  try {
    if (conversation.channel === 'gmail') {
      const settings = channelConfig.messages ?? {};
      const prefix = settings.subjectPrefix ?? 'Re:';
      const original = conversation.email?.subject || 'Your message';
      emailSubject = subject || (original.toLowerCase().startsWith(prefix.toLowerCase()) ? original : `${prefix} ${original}`.trim());
      const sent = await sendEmail({
        to: conversation.externalUserId, subject: emailSubject, text, threadId: conversation.email?.threadId,
        inReplyTo: conversation.email?.messageIdHeader, references: conversation.email?.references,
        cc: settings.ccAddress, senderName: channelConfig.connection?.senderName, automatic,
      });
      externalId = sent.id;
    } else {
      externalId = await sendMetaMessage(conversation.channel, conversation.externalUserId, text, {
        quickReplies, lastInboundAt: conversation.lastInboundAt, human: sender === 'agent',
      });
    }
  } catch (sendError) {
    status = 'failed';
    error = String(sendError.message).slice(0, 500);
  }

  const fields = {
    conversation: conversation._id, channel: conversation.channel, direction: 'out', sender, status, error, automationKind,
    text: String(text).slice(0, 20000), subject: emailSubject, agent: agent ? { id: agent.id, name: agent.name } : undefined,
  };
  // A Meta "echo" of this message may already have arrived; take it over instead of duplicating.
  const message = externalId
    ? await SocialMessage.findOneAndUpdate({ channel: conversation.channel, externalId }, { $set: { ...fields, externalId } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true })
    : await SocialMessage.create(fields);

  const set = { lastMessage: { text: preview(text), direction: 'out' }, lastMessageAt: new Date() };
  if (sender === 'agent' && status === 'sent') {
    const pause = config.system?.handoff?.pauseMinutes ?? 0;
    set.unread = 0;
    if (pause > 0) set.botPausedUntil = new Date(Date.now() + pause * 60000);
  }
  const updated = await SocialConversation.findByIdAndUpdate(conversation._id, { $set: set, $inc: { messageCount: 1 } }, { returnDocument: 'after' });
  publish('message', updated, message);
  return message;
}

/* ───────────── Dashboard ───────────── */

export async function listConversations(query = {}) {
  const channel = assertChannel(query.channel);
  const { page, limit, skip, sort } = parseListQuery(query, { maxLimit: 100, sortable: ['lastMessageAt', 'messageCount', 'createdAt'], defaultSort: 'lastMessageAt' });
  const filter = { channel };
  if (query.view === 'blocked') filter.blocked = true;
  else if (query.view !== 'all') filter.blocked = { $ne: true };
  if (query.view === 'open' || query.view === 'closed') filter.status = query.view;
  if (query.view === 'unread') filter.unread = { $gt: 0 };
  const term = String(query.search ?? '').trim().slice(0, 100);
  if (term) {
    const regex = new RegExp(escapeRegex(term), 'i');
    filter.$or = [{ 'customer.name': regex }, { 'customer.username': regex }, { 'customer.phone': regex }, { 'customer.email': regex }, { externalUserId: regex }, { 'lastMessage.text': regex }];
  }
  const [items, total, counts] = await Promise.all([
    SocialConversation.find(filter).sort(sort).skip(skip).limit(limit),
    SocialConversation.countDocuments(filter),
    SocialConversation.aggregate([
      { $match: { channel } },
      {
        $group: {
          _id: null,
          all: { $sum: 1 },
          blocked: { $sum: { $cond: ['$blocked', 1, 0] } },
          open: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'open'] }, { $ne: ['$blocked', true] }] }, 1, 0] } },
          closed: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'closed'] }, { $ne: ['$blocked', true] }] }, 1, 0] } },
          unread: { $sum: { $cond: [{ $and: [{ $gt: ['$unread', 0] }, { $ne: ['$blocked', true] }] }, 1, 0] } },
        },
      },
    ]),
  ]);
  return { items, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) }, counts: Object.fromEntries(['all', 'open', 'unread', 'closed', 'blocked'].map((key) => [key, counts[0]?.[key] ?? 0])) };
}

async function findConversation(id) {
  const conversation = await SocialConversation.findById(assertObjectId(id));
  if (!conversation) throw new AppError('Conversation not found', 404);
  return conversation;
}

/** Conversation + its latest messages (older ones with ?before=<ISO date>). */
export async function getConversation(id, { before, limit = 50 } = {}) {
  const conversation = await findConversation(id);
  const filter = { conversation: conversation._id };
  const beforeDate = before ? new Date(before) : null;
  if (beforeDate && !Number.isNaN(beforeDate.getTime())) filter.createdAt = { $lt: beforeDate };
  const size = Math.min(100, Math.max(1, Number(limit) || 50));
  const messages = await SocialMessage.find(filter).sort({ createdAt: -1 }).limit(size + 1);
  return { conversation, messages: messages.slice(0, size).reverse(), hasMore: messages.length > size };
}

export async function markRead(id) {
  const conversation = await SocialConversation.findByIdAndUpdate(assertObjectId(id), { $set: { unread: 0 } }, { returnDocument: 'after' });
  if (!conversation) throw new AppError('Conversation not found', 404);
  publish('conversation', conversation);
  return conversation;
}

/** Status (open/closed), block, and the per-conversation bot switch. */
export async function updateConversation(id, { status, botPaused, blocked }, user) {
  const set = {};
  if (blocked !== undefined) Object.assign(set, blocked ? { blocked: true, blockedAt: new Date(), blockedBy: user?.name ?? '', unread: 0 } : { blocked: false, blockedAt: null, blockedBy: '' });
  if (status) set.status = status;
  if (botPaused !== undefined) set.botPausedUntil = botPaused ? new Date('9999-12-31T00:00:00Z') : null;
  const conversation = await SocialConversation.findByIdAndUpdate(assertObjectId(id), { $set: set }, { returnDocument: 'after' });
  if (!conversation) throw new AppError('Conversation not found', 404);
  publish('conversation', conversation);
  return conversation;
}

/** A team member's reply from the dashboard. */
export async function agentReply(id, { text }, user) {
  const conversation = await findConversation(id);
  if (conversation.blocked) throw new AppError('This customer is blocked. Unblock them to reply.', 400);
  const config = await getConfig();
  let body = text;
  const signature = conversation.channel === 'gmail' ? (config.channels?.gmail?.messages?.signature || config.system?.signature) : '';
  if (signature) {
    const store = (await getSettings()).general?.storeName ?? '';
    const filled = signature.replace(/\{\{\s*store\s*\}\}/g, store).replace(/\{\{\s*name\s*\}\}/g, conversation.customer?.name || '').trim();
    body = `${text}\n\n${filled}`;
  }
  const message = await deliver(conversation, { text: body, sender: 'agent', agent: { id: user._id, name: user.name } });
  if (message.status === 'failed') throw new AppError(`Not delivered: ${message.error}`, 422);
  return message;
}

export async function unreadSummary() {
  const rows = await SocialConversation.aggregate([{ $match: { unread: { $gt: 0 }, blocked: { $ne: true } } }, { $group: { _id: '$channel', count: { $sum: 1 } } }]);
  return Object.fromEntries(AUTOMATION_CHANNELS.map((channel) => [channel, rows.find((row) => row._id === channel)?.count ?? 0]));
}
