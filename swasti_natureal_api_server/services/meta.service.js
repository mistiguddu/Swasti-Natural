import { channelCredentials } from '../config/automation-credentials.js';

/** Meta Graph API client for Messenger, Instagram and WhatsApp. Tokens come only from .env. */
const GRAPH = 'https://graph.facebook.com/v21.0';
const DAY = 24 * 3600 * 1000;

export class ChannelSendError extends Error {}

function tokenFor(channel) {
  const credentials = channelCredentials(channel);
  const token = channel === 'messenger' ? credentials.pageAccessToken : credentials.accessToken;
  if (!token) throw new ChannelSendError('Access token is not set in the API server .env file');
  return token;
}

async function graph(method, path, token, payload) {
  const url = new URL(`${GRAPH}/${path}`);
  const init = { method, headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) };
  if (method === 'GET') Object.entries(payload ?? {}).forEach(([key, value]) => url.searchParams.set(key, value));
  else {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(payload);
  }
  const response = await fetch(url, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ChannelSendError(data?.error?.message || `Meta API error ${response.status}`);
  return data;
}

export const graphPost = (channel, path, payload) => graph('POST', path, tokenFor(channel), payload);

/**
 * Sends a text to a Messenger/Instagram user or WhatsApp number. Returns the channel's message id.
 * `lastInboundAt` decides the messaging window: Meta allows normal replies for 24 hours after the
 * customer's last message; Messenger/Instagram allow a human agent up to 7 days (HUMAN_AGENT tag).
 */
export async function sendMetaMessage(channel, recipientId, text, { quickReplies = [], lastInboundAt, human = false } = {}) {
  const age = lastInboundAt ? Date.now() - new Date(lastInboundAt).getTime() : Infinity;

  if (channel === 'whatsapp') {
    if (age > DAY) throw new ChannelSendError('More than 24 hours since the customer’s last message. WhatsApp only allows approved template messages now.');
    const { phoneNumberId } = channelCredentials('whatsapp');
    if (!phoneNumberId) throw new ChannelSendError('WHATSAPP_PHONE_NUMBER_ID is not set in the API server .env file');
    const body = text.slice(0, 4096);
    const buttons = quickReplies.slice(0, 3);
    const content = quickReplies.length && quickReplies.length <= 3
      ? { type: 'interactive', interactive: { type: 'button', body: { text: body.slice(0, 1024) }, action: { buttons: buttons.map((item, index) => ({ type: 'reply', reply: { id: `QR_${index}`, title: item.title.slice(0, 20) } })) } } }
      : { type: 'text', text: { body, preview_url: false } };
    const data = await graphPost('whatsapp', `${phoneNumberId}/messages`, { messaging_product: 'whatsapp', recipient_type: 'individual', to: recipientId, ...content });
    return data.messages?.[0]?.id ?? null;
  }

  let messaging = { messaging_type: 'RESPONSE' };
  if (age > DAY) {
    if (!human || age > 7 * DAY) throw new ChannelSendError('The customer’s last message is too old. Meta only allows replies within 24 hours (7 days for a team member).');
    messaging = { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' };
  }
  const message = { text: text.slice(0, 2000) };
  if (quickReplies.length) message.quick_replies = quickReplies.slice(0, 13).map((item, index) => ({ content_type: 'text', title: item.title.slice(0, 20), payload: `QR_${index}` }));
  const data = await graphPost(channel, 'me/messages', { recipient: { id: recipientId }, ...messaging, message });
  return data.message_id ?? null;
}

/** Name, username and picture of a Messenger/Instagram user (best effort, empty on failure). */
export async function fetchMetaProfile(channel, userId) {
  try {
    const fields = channel === 'instagram' ? 'name,username,profile_pic' : 'first_name,last_name,profile_pic';
    const data = await graph('GET', encodeURIComponent(userId), tokenFor(channel), { fields });
    return {
      name: data.name || [data.first_name, data.last_name].filter(Boolean).join(' '),
      username: data.username ?? '',
      avatar: typeof data.profile_pic === 'string' && data.profile_pic.startsWith('https://') ? data.profile_pic : '',
    };
  } catch {
    return null;
  }
}

export function markWhatsAppRead(messageId) {
  const { phoneNumberId } = channelCredentials('whatsapp');
  if (!phoneNumberId) return Promise.resolve();
  return graphPost('whatsapp', `${phoneNumberId}/messages`, { messaging_product: 'whatsapp', status: 'read', message_id: messageId }).catch(() => {});
}
