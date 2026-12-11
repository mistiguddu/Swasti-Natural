import { env } from '../config/env.js';
import { AutomationSetting } from '../models/Automation.js';

export const CHANNEL_LABELS = { messenger: 'Messenger', whatsapp: 'WhatsApp', instagram: 'Instagram', gmail: 'Gmail' };

export async function getConfigDocument() {
  return (await AutomationSetting.findById('automation')) ?? AutomationSetting.create({ _id: 'automation' });
}

export async function getConfig() {
  return (await getConfigDocument()).toObject();
}

/** Saves server-managed sync state for a channel (e.g. Gmail historyId). */
export async function setChannelState(channel, values) {
  const set = Object.fromEntries(Object.entries(values).map(([key, value]) => [`channels.${channel}.state.${key}`, value]));
  await AutomationSetting.updateOne({ _id: 'automation' }, { $set: set }, { upsert: true });
}

/**
 * Webhook callback URL of the API server itself (PUBLIC_API_URL). It is never derived from the web
 * client's address: Meta and Google call the API directly, not through the browser-facing site.
 */
export function webhookInfo(channel) {
  const base = env.publicApiUrl;
  const url = base ? `${base}/api/v1/automation/webhooks/${channel}` : '';
  const secure = url.startsWith('https://');
  let warning = '';
  if (!base) warning = 'PUBLIC_API_URL is not set in the API server .env file.';
  else if (!secure) warning = env.nodeEnv === 'production' ? 'PUBLIC_API_URL must use https:// in production.' : 'Meta and Google require an https:// URL. Use a tunnel or a deployed API for real webhooks.';
  return { url, secure, warning };
}
