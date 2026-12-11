'use client';

import { Copy, Instagram, Mail, MessageCircle, Phone } from 'lucide-react';
import { useToast } from '../../context/ToastContext.jsx';
import { Field } from '../../components/ui/Form.jsx';
import { t } from '../../i18n/index.js';

export const CHANNELS = {
  messenger: { label: 'Messenger', icon: MessageCircle, color: 'bg-sky-50 text-sky-600 ring-sky-100' },
  whatsapp: { label: 'WhatsApp', icon: Phone, color: 'bg-emerald-50 text-emerald-600 ring-emerald-100' },
  instagram: { label: 'Instagram', icon: Instagram, color: 'bg-pink-50 text-pink-600 ring-pink-100' },
  gmail: { label: 'Gmail', icon: Mail, color: 'bg-rose-50 text-rose-600 ring-rose-100' },
};
export const CHANNEL_KEYS = Object.keys(CHANNELS);

export const KIND_LABELS = {
  welcome: 'Welcome', rule: 'Keyword rule', away: 'Away', fallback: 'Fallback', handoff: 'Human handoff', comment: 'Comment reply', story: 'Story reply', skipped: 'No reply',
};

export function ChannelIcon({ channel, size = 'h-9 w-9', iconSize = 17 }) {
  const meta = CHANNELS[channel];
  if (!meta) return null;
  const Icon = meta.icon;
  return <span className={`grid shrink-0 place-items-center rounded-xl ring-1 ${meta.color} ${size}`}><Icon size={iconSize} /></span>;
}

/** Variables the reply text may use. */
export function VariableHint({ extra = [] }) {
  const vars = ['{{name}}', '{{store}}', '{{hours}}', '{{channel}}', ...extra];
  return (
    <p className="mt-1.5 flex flex-wrap items-center gap-1 text-xs text-slate-400">
      {t('Variables:')} {vars.map((item) => <code key={item} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">{item}</code>)}
    </p>
  );
}

export function CopyField({ label, value, hint }) {
  const toast = useToast();
  return (
    <Field label={label} hint={hint}>
      <div className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 pr-1 pl-3.5">
        <code className="min-w-0 flex-1 truncate text-[13px] text-slate-700">{value}</code>
        <button
          type="button"
          onClick={() => navigator.clipboard?.writeText(value).then(() => toast.success('Copied'), () => toast.error('Copy failed'))}
          className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-slate-500 hover:bg-white hover:text-slate-900"
          aria-label={t('Copy')}
        >
          <Copy size={15} />
        </button>
      </div>
    </Field>
  );
}

/** Small "Connected / Not set up / Off" pill for a channel. */
export function ConnectionPill({ channel, data }) {
  const ready = isConfigured(channel, data);
  const [tone, label] = !ready ? ['bg-amber-50 text-amber-700 ring-amber-200', 'Not set up'] : data.enabled ? ['bg-emerald-50 text-emerald-700 ring-emerald-200', 'Active'] : ['bg-slate-100 text-slate-600 ring-slate-200', 'Paused'];
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${tone}`}><span className="h-1.5 w-1.5 rounded-full bg-current" />{t(label)}</span>;
}

export function isConfigured(channel, data) {
  return Boolean(data?.credentials?.configured);
}
