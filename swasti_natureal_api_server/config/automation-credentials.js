import './env.js'; // loads .env

/**
 * Messenger / WhatsApp / Instagram / Gmail credentials come only from the server's .env file.
 * They are never stored in the database and never sent to the browser; the dashboard only sees
 * whether each variable is set (and the value of non-secret IDs).
 * Restart the API server after changing .env.
 */
export const CHANNEL_ENV = {
  messenger: [
    { field: 'pageId', env: 'MESSENGER_PAGE_ID', label: 'Page ID', required: true },
    { field: 'appId', env: 'MESSENGER_APP_ID', label: 'Meta App ID' },
    { field: 'pageAccessToken', env: 'MESSENGER_PAGE_ACCESS_TOKEN', label: 'Page access token', secret: true, required: true },
    { field: 'appSecret', env: 'MESSENGER_APP_SECRET', label: 'App secret', secret: true, required: true },
    { field: 'verifyToken', env: 'MESSENGER_VERIFY_TOKEN', label: 'Webhook verify token', secret: true, required: true },
  ],
  whatsapp: [
    { field: 'phoneNumberId', env: 'WHATSAPP_PHONE_NUMBER_ID', label: 'Phone number ID', required: true },
    { field: 'businessAccountId', env: 'WHATSAPP_BUSINESS_ACCOUNT_ID', label: 'WhatsApp Business Account ID' },
    { field: 'appId', env: 'WHATSAPP_APP_ID', label: 'Meta App ID' },
    { field: 'accessToken', env: 'WHATSAPP_ACCESS_TOKEN', label: 'Permanent access token', secret: true, required: true },
    { field: 'appSecret', env: 'WHATSAPP_APP_SECRET', label: 'App secret', secret: true, required: true },
    { field: 'verifyToken', env: 'WHATSAPP_VERIFY_TOKEN', label: 'Webhook verify token', secret: true, required: true },
  ],
  instagram: [
    { field: 'instagramAccountId', env: 'INSTAGRAM_ACCOUNT_ID', label: 'Instagram Business Account ID', required: true },
    { field: 'linkedPageId', env: 'INSTAGRAM_PAGE_ID', label: 'Linked Facebook Page ID' },
    { field: 'appId', env: 'INSTAGRAM_APP_ID', label: 'Meta App ID' },
    { field: 'accessToken', env: 'INSTAGRAM_ACCESS_TOKEN', label: 'Access token', secret: true, required: true },
    { field: 'appSecret', env: 'INSTAGRAM_APP_SECRET', label: 'App secret', secret: true, required: true },
    { field: 'verifyToken', env: 'INSTAGRAM_VERIFY_TOKEN', label: 'Webhook verify token', secret: true, required: true },
  ],
  gmail: [
    { field: 'emailAddress', env: 'GMAIL_ADDRESS', label: 'Gmail address', required: true },
    { field: 'clientId', env: 'GMAIL_CLIENT_ID', label: 'OAuth client ID', required: true },
    { field: 'clientSecret', env: 'GMAIL_CLIENT_SECRET', label: 'OAuth client secret', secret: true, required: true },
    { field: 'refreshToken', env: 'GMAIL_REFRESH_TOKEN', label: 'OAuth refresh token', secret: true, required: true },
    { field: 'pubsubTopic', env: 'GMAIL_PUBSUB_TOPIC', label: 'Pub/Sub topic (projects/…/topics/…)', required: true },
    { field: 'pushServiceAccount', env: 'GMAIL_PUSH_SERVICE_ACCOUNT', label: 'Push subscription service account email', required: true },
    { field: 'pushAudience', env: 'GMAIL_PUSH_AUDIENCE', label: 'Push token audience (default: the webhook URL)' },
  ],
};

const read = (name) => String(process.env[name] ?? '').trim();

/** All credentials of one channel, keyed by field name ('' when not set). */
export function channelCredentials(channel) {
  const values = Object.fromEntries((CHANNEL_ENV[channel] ?? []).map((item) => [item.field, read(item.env)]));
  return values;
}

/** True when every required variable of the channel is set. */
export function isChannelConfigured(channel) {
  const values = channelCredentials(channel);
  return (CHANNEL_ENV[channel] ?? []).every((item) => {
    return !item.required || Boolean(values[item.field]);
  });
}

/** What the dashboard may see: variable names, set/not set, and values of non-secret fields only. */
export function publicCredentials(channel) {
  const values = channelCredentials(channel);
  return {
    configured: isChannelConfigured(channel),
    variables: (CHANNEL_ENV[channel] ?? []).map((item) => ({
      env: item.env,
      label: item.label,
      secret: Boolean(item.secret),
      required: Boolean(item.required),
      set: Boolean(read(item.env)),
      value: item.secret ? '' : values[item.field],
    })),
  };
}
