'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, ExternalLink, KeyRound, Plus, RefreshCw, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../../api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Card } from '../../components/ui/Card.jsx';
import { Button, IconButton } from '../../components/ui/Button.jsx';
import { FormInput, FormSection, SelectInput, TagInput, TextArea, Toggle, fieldErrors } from '../../components/ui/Form.jsx';
import { dateTime, relativeTime } from '../../lib/format.js';
import { t } from '../../i18n/index.js';
import { CHANNELS, ChannelIcon, ConnectionPill, CopyField, VariableHint, isConfigured } from './shared.jsx';

/**
 * Field definitions per channel.
 *   connection: display names (credentials are in the API server's .env) · messages: reply settings
 * Field types: text | textarea | toggle | select | tags
 */
const SPECS = {
  messenger: {
    description: 'Auto-reply to Facebook Page messages and comments.',
    docs: 'https://developers.facebook.com/docs/messenger-platform/get-started',
    connection: [
      { key: 'pageName', label: 'Facebook Page name' },
    ],
    messages: [
      { key: 'greetingText', label: 'Greeting text (before the chat starts)', type: 'textarea', rows: 2, max: 160, hint: 'Shown on the Messenger welcome screen. Max 160 characters.' },
      { key: 'welcomeMessage', label: 'Welcome message', type: 'textarea', vars: true, hint: 'Empty = use the default from Automation System.' },
      { key: 'awayMessage', label: 'Away message', type: 'textarea', vars: true, hint: 'Empty = use the default from Automation System.' },
      { key: 'replyToComments', label: 'Reply to Page post comments', type: 'toggle', description: 'Public reply under the comment (needs the feed webhook field).' },
      { key: 'commentReplyMessage', label: 'Public comment reply', type: 'textarea', rows: 2, vars: true, showIf: 'replyToComments', placeholder: 'Thanks {{name}}! We have sent you a message. 😊' },
      { key: 'privateReplyMessage', label: 'Private message to the commenter', type: 'textarea', rows: 3, vars: true, showIf: 'replyToComments', hint: 'Sent to their inbox. Leave empty to skip.' },
    ],
    quickReplies: true,
    webhookFields: 'messages, messaging_postbacks, feed',
  },
  whatsapp: {
    description: 'Auto-reply on WhatsApp Business (Cloud API).',
    docs: 'https://developers.facebook.com/docs/whatsapp/cloud-api/get-started',
    connection: [
      { key: 'businessName', label: 'Business name' },
      { key: 'displayPhoneNumber', label: 'WhatsApp number', placeholder: '+8801XXXXXXXXX' },
    ],
    messages: [
      { key: 'welcomeMessage', label: 'Welcome message', type: 'textarea', vars: true, hint: 'Empty = use the default from Automation System.' },
      { key: 'awayMessage', label: 'Away message', type: 'textarea', vars: true, hint: 'Empty = use the default from Automation System.' },
      { key: 'sendReadReceipts', label: 'Mark incoming messages as read', type: 'toggle', description: 'Customers see blue ticks when the message is received.' },
    ],
    quickReplies: true,
    quickRepliesNote: 'WhatsApp shows up to 3 buttons. With more than 3, the message is sent as plain text.',
    webhookFields: 'messages',
  },
  instagram: {
    description: 'Auto-reply to Instagram Direct messages, comments and story replies.',
    docs: 'https://developers.facebook.com/docs/messenger-platform/instagram',
    connection: [
      { key: 'username', label: 'Instagram username', placeholder: '@yourshop' },
    ],
    messages: [
      { key: 'welcomeMessage', label: 'Welcome message', type: 'textarea', vars: true, hint: 'Empty = use the default from Automation System.' },
      { key: 'awayMessage', label: 'Away message', type: 'textarea', vars: true, hint: 'Empty = use the default from Automation System.' },
      { key: 'storyReplyMessage', label: 'Reply to story replies', type: 'textarea', rows: 2, vars: true, placeholder: 'Thank you for your reply to our story! 💚' },
      { key: 'storyMentionMessage', label: 'Reply when someone mentions you in a story', type: 'textarea', rows: 2, vars: true, placeholder: 'Thanks for the mention, {{name}}! 🙏' },
      { key: 'replyToComments', label: 'Reply to post comments', type: 'toggle', description: 'Public reply under the comment (needs the comments webhook field).' },
      { key: 'commentReplyMessage', label: 'Public comment reply', type: 'textarea', rows: 2, vars: true, showIf: 'replyToComments', placeholder: 'Thanks {{name}}! Please check your DM. 😊' },
      { key: 'privateReplyMessage', label: 'Private DM to the commenter', type: 'textarea', rows: 3, vars: true, showIf: 'replyToComments', hint: 'Leave empty to skip.' },
    ],
    quickReplies: true,
    webhookFields: 'messages, comments',
  },
  gmail: {
    description: 'Professional automatic email replies through the Gmail API with Google Pub/Sub push notifications.',
    docs: 'https://developers.google.com/gmail/api/guides/push',
    connection: [
      { key: 'senderName', label: 'Sender name', placeholder: 'Swasti Natural Support' },
    ],
    messages: [
      { key: 'subjectPrefix', label: 'Subject prefix', placeholder: 'Re:', max: 20 },
      { key: 'ccAddress', label: 'CC every reply to', type: 'email', placeholder: 'manager@example.com' },
      { key: 'welcomeMessage', label: 'First-email reply', type: 'textarea', rows: 5, vars: true, hint: 'Empty = use the default welcome message from Automation System.' },
      { key: 'awayMessage', label: 'Out-of-office reply', type: 'textarea', rows: 5, vars: true, hint: 'Sent outside business hours.' },
      { key: 'signature', label: 'Email signature', type: 'textarea', rows: 4, vars: true, placeholder: 'Best regards,\n{{store}} Customer Care\n+8801XXXXXXXXX' },
      { key: 'onlyFirstEmail', label: 'Reply only to the first email of a thread', type: 'toggle' },
      { key: 'skipNoReply', label: 'Never reply to no-reply / newsletter senders', type: 'toggle' },
      { key: 'skipSenders', label: 'Never reply to these senders', type: 'tags', hint: 'Email addresses or domains, e.g. @facebookmail.com' },
      { key: 'applyLabel', label: 'Add Gmail label to answered emails', placeholder: 'Auto-replied' },
    ],
    quickReplies: false,
  },
};

const DEFAULTS = {
  gmail: { connection: {}, messages: { subjectPrefix: 'Re:', skipNoReply: true, onlyFirstEmail: true } },
};

function initialForm(channel, data) {
  const defaults = DEFAULTS[channel] ?? {};
  return {
    enabled: data.enabled,
    connection: { ...defaults.connection, ...data.connection },
    messages: { ...defaults.messages, ...data.messages },
    quickReplies: data.quickReplies ?? [],
  };
}

function FieldControl({ field, value, onChange, error }) {
  const common = { label: field.label, hint: field.hint, error, placeholder: field.placeholder };
  if (field.type === 'toggle') return <Toggle checked={Boolean(value)} onChange={onChange} label={field.label} description={field.description} />;
  if (field.type === 'tags') return <TagInput label={field.label} hint={field.hint} value={value ?? []} onChange={onChange} />;
  if (field.type === 'select') return <SelectInput {...common} value={value ?? ''} onChange={(event) => onChange(event.target.value)} options={field.options} />;
  if (field.type === 'textarea') {
    return (
      <div>
        <TextArea {...common} hint={field.vars ? undefined : field.hint} rows={field.rows ?? 4} maxLength={field.max ?? 2000} value={value ?? ''} onChange={(event) => onChange(event.target.value)} />
        {field.vars && <><VariableHint />{field.hint && <p className="mt-1 text-xs text-slate-400">{t(field.hint)}</p>}</>}
      </div>
    );
  }
  return <FormInput {...common} required={field.required} type={field.type ?? 'text'} min={field.min} max={field.max && field.type === 'number' ? field.max : undefined} maxLength={field.type === 'number' ? undefined : field.max} suffix={field.suffix} value={value ?? ''} onChange={(event) => onChange(event.target.value)} />;
}

const visibleFields = (fields, form, group) => fields.filter((field) => {
  if (!field.showIf) return true;
  return typeof field.showIf === 'function' ? field.showIf(form) : Boolean(form[group][field.showIf]);
});

export default function ChannelSettings({ channel, data, onSaved }) {
  const toast = useToast();
  const spec = SPECS[channel];
  const meta = CHANNELS[channel];
  const [form, setForm] = useState(() => initialForm(channel, data));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [watching, setWatching] = useState(false);
  useEffect(() => { setForm(initialForm(channel, data)); }, [channel, data]);

  const setGroup = (group, key) => (value) => setForm((current) => ({ ...current, [group]: { ...current[group], [key]: value } }));

  async function save(event, overrides = {}) {
    event?.preventDefault();
    const body = { ...form, ...overrides };
    setSaving(true);
    setErrors({});
    try {
      const saved = await api.put(`/automation/channels/${channel}`, body);
      if (saved.warning) toast.error(saved.warning);
      else toast.success(`${meta.label} settings saved`);
      onSaved(channel, saved);
    } catch (error) {
      setErrors(fieldErrors(error));
      toast.error(error.message);
      if (overrides.enabled !== undefined) setForm((current) => ({ ...current, enabled: !overrides.enabled }));
    } finally {
      setSaving(false);
    }
  }

  async function restartWatch() {
    setWatching(true);
    try {
      onSaved(channel, await api.post('/automation/channels/gmail/watch'));
      toast.success('Gmail notifications started');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setWatching(false);
    }
  }

  const configured = isConfigured(channel, data);
  const err = (group, key) => errors[`${group}.${key}`];

  return (
    <div className="space-y-6">
      {/* Status bar */}
      <Card className="flex flex-wrap items-center gap-4 p-5">
        <ChannelIcon channel={channel} size="h-12 w-12" iconSize={22} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-lg font-bold text-slate-900">{meta.label} {t('auto-reply')}</h2>
            <ConnectionPill channel={channel} data={data} />
          </div>
          <p className="text-sm text-slate-500">{t(spec.description)} {data.lastEventAt && <span className="text-slate-400">· {t('Last message')} {relativeTime(data.lastEventAt)}</span>}</p>
        </div>
        <Toggle
          checked={form.enabled}
          disabled={saving || (!configured && !form.enabled)}
          onChange={(on) => { setForm((current) => ({ ...current, enabled: on })); save(null, { enabled: on }); }}
          label={form.enabled ? 'Auto-reply on' : 'Auto-reply off'}
          description={configured ? undefined : 'Add the credentials to the server .env file first.'}
        />
      </Card>

      <form onSubmit={save} className="space-y-6">
        <FormSection title="Credentials (.env)" description="Tokens and IDs are read only from the API server’s .env file. They are never stored in the database or shown in the browser.">
          {!data.credentials && (
            <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800 ring-1 ring-amber-200">{t('The API server is running an older version. Restart it to see the .env credential status.')}</p>
          )}
          <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200 empty:hidden">
            {(data.credentials?.variables ?? []).map((item) => (
              <li key={item.env} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                {item.set ? <CheckCircle2 size={16} className="shrink-0 text-emerald-600" /> : <CircleAlert size={16} className={`shrink-0 ${item.required ? 'text-amber-500' : 'text-slate-300'}`} />}
                <code className="text-[13px] font-semibold text-slate-800">{item.env}</code>
                <span className="text-xs text-slate-500">{t(item.label)}{item.required ? '' : ` · ${t('optional')}`}</span>
                <span className="ml-auto max-w-full truncate text-xs">
                  {item.set
                    ? (item.secret ? <span className="font-mono tracking-widest text-emerald-700">••••••••</span> : <span className="font-mono text-slate-700">{item.value}</span>)
                    : <span className={item.required ? 'font-semibold text-amber-700' : 'text-slate-400'}>{t('Not set')}</span>}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 flex items-start gap-2 text-xs text-slate-500">
            <KeyRound size={14} className="mt-0.5 shrink-0" />
            {t('Edit swasti_natureal_api_server/.env, then restart the API server to apply changes.')}
          </p>
          {spec.connection.length > 0 && (
            <div className="mt-5 grid gap-5 sm:grid-cols-2">
              {spec.connection.map((field) => (
                <FieldControl key={field.key} field={field} value={form.connection[field.key]} onChange={setGroup('connection', field.key)} error={err('connection', field.key)} />
              ))}
            </div>
          )}
          <a href={spec.docs} target="_blank" rel="noreferrer noopener" className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:underline">
            <ExternalLink size={13} /> {t('Setup guide')}
          </a>
        </FormSection>

        <FormSection title="Webhook (API server)" description={channel === 'gmail' ? 'Google Pub/Sub pushes new-mail notifications to this API server address. The web client never receives them.' : 'Meta calls this API server address directly. The web client never receives webhooks.'}>
          {data.webhook?.warning && <p className="mb-4 flex items-start gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800 ring-1 ring-amber-200"><CircleAlert size={16} className="mt-0.5 shrink-0" />{t(data.webhook.warning)}</p>}
          <div className="grid gap-5 sm:grid-cols-2">
            {data.webhook?.url
              ? <CopyField label={channel === 'gmail' ? 'Push endpoint URL' : 'Callback URL'} value={data.webhook.url} hint="Set from PUBLIC_API_URL in the API server .env." />
              : <CopyField label="Callback URL" value="PUBLIC_API_URL/api/v1/automation/webhooks/…" hint="Set PUBLIC_API_URL in the API server .env, then restart it." />}
            {spec.webhookFields && <CopyField label="Subscribe to fields" value={spec.webhookFields} />}
            {channel === 'gmail' && <CopyField label="Pub/Sub publisher to allow" value="gmail-api-push@system.gserviceaccount.com" />}
          </div>
          <ul className="mt-4 space-y-1.5 text-xs text-slate-500">
            {(channel === 'gmail' ? [
              'Every push must carry a Google-signed token from GMAIL_PUSH_SERVICE_ACCOUNT; anything else is rejected.',
              'Create a push subscription on GMAIL_PUBSUB_TOPIC with authentication enabled, using the URL above.',
            ] : [
              'Meta must sign every request with your app secret (X-Hub-Signature-256); unsigned requests are rejected.',
              'Verification uses the verify token from .env. Repeated deliveries are ignored, so a customer is never answered twice.',
            ]).map((line) => <li key={line} className="flex items-start gap-2"><ShieldCheck size={13} className="mt-0.5 shrink-0 text-emerald-600" />{t(line)}</li>)}
          </ul>
          {channel === 'gmail' && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200">
              <div className="text-sm">
                <p className="font-semibold text-slate-800">{t('Gmail notifications')}</p>
                <p className="text-xs text-slate-500">
                  {data.watch?.error ? <span className="text-rose-600">{data.watch.error}</span>
                    : data.watch?.expiration ? `${t('Active until')} ${dateTime(data.watch.expiration)} · ${t('renewed automatically')}` : t('Not started yet.')}
                </p>
              </div>
              <Button size="sm" variant="secondary" icon={RefreshCw} busy={watching} busyLabel="Starting…" disabled={!configured || !data.webhook?.url} onClick={restartWatch}>Start / renew now</Button>
            </div>
          )}
        </FormSection>

        <FormSection title="Messages" description="Text sent by this channel.">
          <div className="grid gap-5">
            {visibleFields(spec.messages, form, 'messages').map((field) => (
              <FieldControl key={field.key} field={field} value={form.messages[field.key]} onChange={setGroup('messages', field.key)} error={err('messages', field.key)} />
            ))}
          </div>
        </FormSection>

        {spec.quickReplies && (
          <FormSection title="Quick reply buttons" description="Buttons shown under the welcome message. When tapped, the button’s answer is sent.">
            {spec.quickRepliesNote && <p className="-mt-3 mb-4 text-xs text-amber-700">{t(spec.quickRepliesNote)}</p>}
            <div className="space-y-3">
              {form.quickReplies.map((item, index) => (
                <div key={index} className="grid gap-3 rounded-xl p-3 ring-1 ring-slate-200 sm:grid-cols-[180px_minmax(0,1fr)_auto]">
                  <FormInput label="Button text" maxLength={20} required value={item.title} error={errors[`quickReplies.${index}.title`]} onChange={(event) => setForm((current) => ({ ...current, quickReplies: current.quickReplies.map((entry, i) => (i === index ? { ...entry, title: event.target.value } : entry)) }))} placeholder="Price list" />
                  <TextArea label="Answer" rows={2} maxLength={1000} value={item.reply} onChange={(event) => setForm((current) => ({ ...current, quickReplies: current.quickReplies.map((entry, i) => (i === index ? { ...entry, reply: event.target.value } : entry)) }))} />
                  <IconButton icon={Trash2} label="Remove" variant="danger" className="sm:mt-7" onClick={() => setForm((current) => ({ ...current, quickReplies: current.quickReplies.filter((_, i) => i !== index) }))} />
                </div>
              ))}
              {form.quickReplies.length < 13 && (
                <Button variant="soft" size="sm" icon={Plus} onClick={() => setForm((current) => ({ ...current, quickReplies: [...current.quickReplies, { title: '', reply: '' }] }))}>Add button</Button>
              )}
            </div>
          </FormSection>
        )}

        <div className="flex justify-end">
          <Button type="submit" icon={Save} busy={saving} busyLabel="Saving…">Save changes</Button>
        </div>
      </form>
    </div>
  );
}
