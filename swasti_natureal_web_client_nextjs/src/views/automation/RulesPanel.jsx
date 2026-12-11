'use client';

import { useCallback, useEffect, useState } from 'react';
import { ListChecks, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../../api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { Button, IconButton } from '../../components/ui/Button.jsx';
import { FormInput, SelectInput, TagInput, TextArea, Toggle, Field, fieldErrors } from '../../components/ui/Form.jsx';
import { ConfirmationModal, Modal } from '../../components/ui/Modal.jsx';
import { EmptyState, ErrorState } from '../../components/ui/EmptyState.jsx';
import { ListSkeleton } from '../../components/ui/Skeleton.jsx';
import { relativeTime } from '../../lib/format.js';
import { t } from '../../i18n/index.js';
import { CHANNELS, CHANNEL_KEYS, ChannelIcon, VariableHint } from './shared.jsx';

const MATCH_TYPES = [
  { value: 'contains', label: 'Message contains a keyword' },
  { value: 'exact', label: 'Message is exactly a keyword' },
  { value: 'starts_with', label: 'Message starts with a keyword' },
];
const SCHEDULES = [
  { value: 'always', label: 'Always' },
  { value: 'business_hours', label: 'Only during business hours' },
  { value: 'after_hours', label: 'Only outside business hours' },
];

const emptyRule = (channel) => ({
  name: '', channels: channel ? [channel] : CHANNEL_KEYS, matchType: 'contains', keywords: [], response: '', emailSubject: '', schedule: 'always', priority: 10, status: 'active',
});

/** Ready-made rules a shop usually needs, offered when the list is empty. */
const TEMPLATES = [
  { name: 'Price inquiry', keywords: ['price', 'dam', 'koto', 'দাম', 'কত'], response: 'Hi {{name}}! You can see the latest prices of all our products on our website. Tell us the product name and we will share the details right away.' },
  { name: 'Delivery information', keywords: ['delivery', 'shipping', 'ডেলিভারি'], response: 'We deliver all over Bangladesh. Inside Dhaka: 1–2 days, outside Dhaka: 3–5 days. Cash on delivery is available.' },
  { name: 'Order status', keywords: ['order status', 'where is my order', 'track', 'অর্ডার'], response: 'Please share your order number (e.g. SN-000123) and we will check the status for you.' },
  { name: 'Payment methods', keywords: ['payment', 'bkash', 'nagad', 'বিকাশ'], response: 'We accept Cash on Delivery, bKash, Nagad and cards.' },
];

function RuleForm({ form, setForm, errors, channelLocked }) {
  const set = (field) => (value) => setForm((current) => ({ ...current, [field]: value?.target ? value.target.value : value }));
  const toggleChannel = (key) => setForm((current) => ({
    ...current, channels: current.channels.includes(key) ? current.channels.filter((item) => item !== key) : [...current.channels, key],
  }));
  return (
    <div className="grid gap-5">
      <FormInput label="Rule name" required value={form.name} onChange={set('name')} error={errors.name} placeholder="e.g. Price inquiry" />
      <Field label="Channels" error={errors.channels} hint={channelLocked ? 'You can also use this rule on other channels.' : undefined}>
        <div className="flex flex-wrap gap-2">
          {CHANNEL_KEYS.map((key) => {
            const on = form.channels.includes(key);
            return (
              <button key={key} type="button" onClick={() => toggleChannel(key)} aria-pressed={on} className={`inline-flex cursor-pointer items-center gap-2 rounded-xl px-3 py-1.5 text-sm font-medium ring-1 transition ${on ? 'bg-teal-50 text-teal-800 ring-teal-300' : 'text-slate-500 ring-slate-200 hover:bg-slate-50'}`}>
                <ChannelIcon channel={key} size="h-6 w-6" iconSize={13} /> {CHANNELS[key].label}
              </button>
            );
          })}
        </div>
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <SelectInput label="Trigger" value={form.matchType} onChange={set('matchType')} options={MATCH_TYPES} />
        <SelectInput label="When" value={form.schedule} onChange={set('schedule')} options={SCHEDULES} />
      </div>
      <div>
        <TagInput label="Keywords" value={form.keywords} onChange={set('keywords')} hint="Not case-sensitive. Add Bangla and Banglish spellings too (e.g. দাম, dam, price)." />
        {errors.keywords && <p className="mt-1.5 text-xs text-rose-600">{t(errors.keywords)}</p>}
      </div>
      <div>
        <TextArea label="Reply message" required rows={5} maxLength={2000} value={form.response} onChange={set('response')} error={errors.response} />
        <VariableHint />
      </div>
      {form.channels.includes('gmail') && (
        <FormInput label="Email subject (Gmail)" value={form.emailSubject} onChange={set('emailSubject')} hint="Empty = “Re: original subject”." />
      )}
      <div className="grid items-end gap-5 sm:grid-cols-2">
        <FormInput label="Priority" type="number" min="0" max="1000" value={form.priority} onChange={set('priority')} hint="Higher runs first when several rules match." />
        <Toggle checked={form.status === 'active'} onChange={(on) => set('status')(on ? 'active' : 'inactive')} label="Rule is active" />
      </div>
    </div>
  );
}

export default function RulesPanel({ channel }) {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, items: [] });
  const [editing, setEditing] = useState(null); // { id?, form }
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(null);

  const load = useCallback(() => {
    setState((current) => ({ ...current, loading: true, error: null }));
    api.get('/automation/rules', { channel, limit: 200 })
      .then((data) => setState({ loading: false, error: null, items: data.items }))
      .catch((error) => setState({ loading: false, error, items: [] }));
  }, [channel]);
  useEffect(load, [load]);

  async function save() {
    setSaving(true);
    setErrors({});
    try {
      const body = { ...editing.form, priority: Number(editing.form.priority) || 0 };
      if (editing.id) await api.put(`/automation/rules/${editing.id}`, body);
      else await api.post('/automation/rules', body);
      toast.success(editing.id ? 'Rule updated' : 'Rule created');
      setEditing(null);
      load();
    } catch (error) {
      setErrors(fieldErrors(error));
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus(rule) {
    const status = rule.status === 'active' ? 'inactive' : 'active';
    setState((current) => ({ ...current, items: current.items.map((item) => (item.id === rule.id ? { ...item, status } : item)) }));
    try {
      await api.patch(`/automation/rules/${rule.id}/status`, { status });
    } catch (error) {
      toast.error(error.message);
      load();
    }
  }

  async function remove() {
    try {
      await api.delete(`/automation/rules/${deleting.id}`);
      toast.success('Rule deleted');
      setDeleting(null);
      load();
    } catch (error) {
      toast.error(error.message);
    }
  }

  const openNew = (template) => { setErrors({}); setEditing({ form: { ...emptyRule(channel), ...template } }); };

  return (
    <Card>
      <CardHeader
        icon={ListChecks}
        title="Keyword reply rules"
        description={channel ? `Automatic answers when a ${CHANNELS[channel].label} message contains these keywords.` : 'Automatic answers for common questions on every channel.'}
        actions={<Button size="sm" icon={Plus} onClick={() => openNew()}>Add rule</Button>}
      />
      <div className="p-5">
        {state.loading ? <ListSkeleton rows={3} /> : state.error ? <ErrorState error={state.error} onRetry={load} /> : !state.items.length ? (
          <div>
            <EmptyState icon={ListChecks} title="No rules yet" message="Start from a template or create your own rule." />
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {TEMPLATES.map((template) => (
                <button key={template.name} type="button" onClick={() => openNew(template)} className="cursor-pointer rounded-xl p-3 text-left ring-1 ring-slate-200 transition hover:bg-teal-50/50 hover:ring-teal-300">
                  <span className="block text-sm font-semibold text-slate-800">+ {t(template.name)}</span>
                  <span className="mt-0.5 block truncate text-xs text-slate-500">{template.keywords.join(', ')}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {state.items.map((rule) => (
              <li key={rule.id} className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`font-semibold ${rule.status === 'active' ? 'text-slate-900' : 'text-slate-400'}`}>{rule.name}</span>
                    <span className="flex -space-x-1">{rule.channels.map((key) => <ChannelIcon key={key} channel={key} size="h-5 w-5" iconSize={11} />)}</span>
                    {rule.schedule !== 'always' && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">{t(SCHEDULES.find((item) => item.value === rule.schedule)?.label)}</span>}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {rule.keywords.slice(0, 8).map((keyword) => <span key={keyword} className="rounded-md bg-teal-50 px-1.5 py-0.5 text-[11px] font-medium text-teal-700">{keyword}</span>)}
                    {rule.keywords.length > 8 && <span className="text-[11px] text-slate-400">+{rule.keywords.length - 8}</span>}
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-sm text-slate-500">{rule.response}</p>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {t('Priority')} {rule.priority} · {t('Used')} {rule.hits}× {rule.lastTriggeredAt ? `· ${t('last')} ${relativeTime(rule.lastTriggeredAt)}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Toggle size="sm" checked={rule.status === 'active'} onChange={() => toggleStatus(rule)} />
                  <IconButton icon={Pencil} label="Edit" onClick={() => { setErrors({}); setEditing({ id: rule.id, form: { ...emptyRule(), ...rule } }); }} />
                  <IconButton icon={Trash2} label="Delete" variant="danger" onClick={() => setDeleting(rule)} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        size="lg"
        title={editing?.id ? 'Edit rule' : 'New rule'}
        description="When a customer’s message matches, this reply is sent automatically."
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button onClick={save} busy={saving} busyLabel="Saving…">Save rule</Button></>}
      >
        {editing && <RuleForm form={editing.form} setForm={(update) => setEditing((current) => ({ ...current, form: typeof update === 'function' ? update(current.form) : update }))} errors={errors} channelLocked={Boolean(channel)} />}
      </Modal>
      <ConfirmationModal open={Boolean(deleting)} onClose={() => setDeleting(null)} onConfirm={remove} title="Delete this rule?" message={deleting ? `“${deleting.name}” will stop replying on every channel.` : ''} />
    </Card>
  );
}
