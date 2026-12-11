import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { channelCredentials, isChannelConfigured } from '../config/automation-credentials.js';
import { getConfig, setChannelState, webhookInfo } from './automation-config.js';
import { ChannelSendError } from './meta.service.js';

/**
 * Gmail through the official Gmail API (OAuth refresh token from .env) with Google Cloud Pub/Sub
 * push notifications to this API server's webhook. No IMAP polling, no password stored anywhere.
 */
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const GOOGLE_CERTS = 'https://www.googleapis.com/oauth2/v3/certs';

let accessToken = { value: '', expiresAt: 0 };

async function getAccessToken() {
  if (accessToken.value && accessToken.expiresAt > Date.now() + 60000) return accessToken.value;
  const { clientId, clientSecret, refreshToken } = channelCredentials('gmail');
  if (!clientId || !clientSecret || !refreshToken) throw new ChannelSendError('Gmail OAuth credentials are not set in the API server .env file');
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ChannelSendError(`Google sign-in failed: ${data.error_description || data.error || response.status}`);
  accessToken = { value: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 };
  return accessToken.value;
}

async function gmail(method, path, { query, body } = {}) {
  const url = new URL(`${API}/${path}`);
  Object.entries(query ?? {}).forEach(([key, value]) => {
    if (Array.isArray(value)) value.forEach((item) => url.searchParams.append(key, item));
    else if (value !== undefined && value !== '') url.searchParams.set(key, value);
  });
  const response = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${await getAccessToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new ChannelSendError(data?.error?.message || `Gmail API error ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return data;
}

/* ───────────── Watch (push notifications) ───────────── */

/** Asks Gmail to publish INBOX changes to the Pub/Sub topic. Must be renewed at least every 7 days. */
export async function startWatch() {
  const { pubsubTopic } = channelCredentials('gmail');
  if (!pubsubTopic) throw new ChannelSendError('GMAIL_PUBSUB_TOPIC is not set in the API server .env file');
  const data = await gmail('POST', 'watch', { body: { topicName: pubsubTopic, labelIds: ['INBOX'], labelFilterBehavior: 'INCLUDE' } });
  const state = { historyId: String(data.historyId), watchExpiration: new Date(Number(data.expiration)), watchError: '' };
  await setChannelState('gmail', state);
  return state;
}

/** Renews the watch when it expires within 2 days. Called on startup and every 6 hours. */
export async function renewWatchIfNeeded() {
  if (!isChannelConfigured('gmail')) return;
  const config = await getConfig();
  if (!config.channels?.gmail?.enabled) return;
  const expires = config.channels.gmail.state?.watchExpiration ? new Date(config.channels.gmail.state.watchExpiration).getTime() : 0;
  if (expires > Date.now() + 2 * 24 * 3600 * 1000) return;
  try {
    await startWatch();
  } catch (error) {
    await setChannelState('gmail', { watchError: String(error.message).slice(0, 300) });
    console.error('[gmail] watch renewal failed:', error.message);
  }
}

/* ───────────── Push authentication ───────────── */

let certCache = { keys: null, expiresAt: 0 };
async function googleKey(kid) {
  if (!certCache.keys || certCache.expiresAt < Date.now()) {
    const response = await fetch(GOOGLE_CERTS, { signal: AbortSignal.timeout(10000) });
    const data = await response.json();
    const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get('cache-control') ?? '')?.[1] ?? 3600);
    certCache = { keys: data.keys ?? [], expiresAt: Date.now() + maxAge * 1000 };
  }
  const jwk = certCache.keys.find((key) => key.kid === kid);
  return jwk ? crypto.createPublicKey({ key: jwk, format: 'jwk' }) : null;
}

/**
 * Verifies the OIDC token Google attaches to every Pub/Sub push: signed by Google, for our audience,
 * issued to the configured service account. Anything else is rejected.
 */
export async function verifyPushToken(authorization) {
  const [scheme, token] = String(authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) return false;
  const { pushServiceAccount, pushAudience } = channelCredentials('gmail');
  const audience = pushAudience || webhookInfo('gmail').url;
  if (!pushServiceAccount || !audience) return false;
  try {
    const decoded = jwt.decode(token, { complete: true });
    const key = decoded?.header?.kid ? await googleKey(decoded.header.kid) : null;
    if (!key) return false;
    const payload = jwt.verify(token, key, { algorithms: ['RS256'], audience, issuer: ['https://accounts.google.com', 'accounts.google.com'] });
    return payload.email === pushServiceAccount && payload.email_verified === true;
  } catch {
    return false;
  }
}

/* ───────────── Reading mail ───────────── */

const decode = (data = '') => Buffer.from(String(data).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

function htmlToText(html) {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\'')
    .replace(/\n{3,}/g, '\n\n').trim();
}

/** Removes the quoted previous conversation from a reply. */
function stripQuoted(text) {
  const cut = text.search(/\n\s*(On .{1,200}wrote:|-{2,}\s*Original Message\s*-{2,}|From: .+\n(Sent|Date): )/i);
  const body = cut > 0 ? text.slice(0, cut) : text;
  return body.split('\n').filter((line, index, lines) => !(line.startsWith('>') && lines.slice(index).every((rest) => !rest.trim() || rest.startsWith('>')))).join('\n').trim();
}

function walkParts(part, found = { plain: '', html: '', attachments: [] }) {
  if (!part) return found;
  if (part.filename && part.body?.attachmentId) found.attachments.push({ type: part.mimeType?.split('/')[0] || 'file', name: part.filename.slice(0, 200), url: '' });
  else if (part.mimeType === 'text/plain' && part.body?.data && !found.plain) found.plain = decode(part.body.data);
  else if (part.mimeType === 'text/html' && part.body?.data && !found.html) found.html = decode(part.body.data);
  (part.parts ?? []).forEach((child) => walkParts(child, found));
  return found;
}

function parseAddress(value = '') {
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(value);
  return match ? { name: match[1].trim(), email: match[2].trim().toLowerCase() } : { name: '', email: value.trim().toLowerCase() };
}

export async function getMessage(id) {
  const data = await gmail('GET', `messages/${encodeURIComponent(id)}`, { query: { format: 'full' } });
  const headers = Object.fromEntries((data.payload?.headers ?? []).map((header) => [header.name.toLowerCase(), header.value]));
  const parts = walkParts(data.payload);
  const text = stripQuoted(parts.plain || htmlToText(parts.html) || data.snippet || '');
  return {
    id: data.id,
    threadId: data.threadId,
    labelIds: data.labelIds ?? [],
    from: parseAddress(headers.from),
    subject: (headers.subject ?? '').slice(0, 300),
    messageIdHeader: headers['message-id'] ?? '',
    references: headers.references ?? '',
    autoGenerated: Boolean((headers['auto-submitted'] && headers['auto-submitted'] !== 'no') || /bulk|list|junk/i.test(headers.precedence ?? '') || headers['list-unsubscribe'] || headers['list-id']),
    text: text.slice(0, 20000),
    attachments: parts.attachments.slice(0, 10),
  };
}

/** New INBOX message ids since the stored historyId. Resets the cursor if Google expired it. */
export async function newMessageIds(fallbackHistoryId) {
  const config = await getConfig();
  const start = config.channels?.gmail?.state?.historyId || fallbackHistoryId;
  if (!start) return [];
  const ids = [];
  let pageToken;
  let latest = start;
  try {
    do {
      const data = await gmail('GET', 'history', { query: { startHistoryId: start, historyTypes: 'messageAdded', labelId: 'INBOX', pageToken } });
      for (const item of data.history ?? []) {
        for (const added of item.messagesAdded ?? []) ids.push(added.message.id);
      }
      latest = data.historyId ?? latest;
      pageToken = data.nextPageToken;
    } while (pageToken && ids.length < 500);
  } catch (error) {
    if (error.status === 404) { // history too old: start again from the notification
      await setChannelState('gmail', { historyId: String(fallbackHistoryId) });
      return [];
    }
    throw error;
  }
  await setChannelState('gmail', { historyId: String(latest) });
  return [...new Set(ids)];
}

/* ───────────── Sending ───────────── */

const headerSafe = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
const encodeWord = (value) => (/^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`);

/** Sends a plain-text email (in an existing thread when threadId is given). Returns Gmail's ids. */
export async function sendEmail({ to, subject, text, threadId, inReplyTo, references, cc, senderName, automatic = false }) {
  const { emailAddress } = channelCredentials('gmail');
  if (!emailAddress) throw new ChannelSendError('GMAIL_ADDRESS is not set in the API server .env file');
  const from = senderName ? `${encodeWord(headerSafe(senderName).replace(/"/g, ''))} <${emailAddress}>` : emailAddress;
  const lines = [
    `From: ${from}`,
    `To: ${headerSafe(to)}`,
    ...(cc ? [`Cc: ${headerSafe(cc)}`] : []),
    `Subject: ${encodeWord(headerSafe(subject))}`,
    ...(inReplyTo ? [`In-Reply-To: ${headerSafe(inReplyTo)}`, `References: ${headerSafe(`${references ?? ''} ${inReplyTo}`)}`] : []),
    ...(automatic ? ['Auto-Submitted: auto-replied'] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(text, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n'),
  ];
  const raw = Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
  const data = await gmail('POST', 'messages/send', { body: { raw, ...(threadId ? { threadId } : {}) } });
  return { id: data.id, threadId: data.threadId };
}

let labelCache = new Map();
/** Adds a Gmail label (created if missing) to a message. Best effort. */
export async function applyLabel(messageId, name) {
  if (!name) return;
  try {
    let id = labelCache.get(name);
    if (!id) {
      const { labels = [] } = await gmail('GET', 'labels');
      id = labels.find((label) => label.name.toLowerCase() === name.toLowerCase())?.id;
      if (!id) id = (await gmail('POST', 'labels', { body: { name, labelListVisibility: 'labelShow', messageListVisibility: 'show' } })).id;
      labelCache.set(name, id);
    }
    await gmail('POST', `messages/${encodeURIComponent(messageId)}/modify`, { body: { addLabelIds: [id] } });
  } catch (error) {
    labelCache = new Map();
    console.error('[gmail] label failed:', error.message);
  }
}
