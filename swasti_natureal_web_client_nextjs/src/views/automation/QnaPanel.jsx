'use client';

import { useCallback, useEffect, useState } from 'react';
import { MessageCircleQuestion, Pencil, Plus, Search, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { api } from '../../api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { Button, IconButton } from '../../components/ui/Button.jsx';
import { Field, FormInput, SelectInput, TagInput, TextArea, Toggle, fieldErrors } from '../../components/ui/Form.jsx';
import { ConfirmationModal, Modal } from '../../components/ui/Modal.jsx';
import { EmptyState, ErrorState } from '../../components/ui/EmptyState.jsx';
import { ListSkeleton } from '../../components/ui/Skeleton.jsx';
import { relativeTime } from '../../lib/format.js';
import { digits, t } from '../../i18n/index.js';
import { CHANNELS, CHANNEL_KEYS, ChannelIcon, VariableHint } from './shared.jsx';

const emptyQa = () => ({ name: '', keywords: [], response: '', channels: CHANNEL_KEYS, matchType: 'smart', schedule: 'always', priority: 10, status: 'active', emailSubject: '' });

/** Common shop questions to start from. */
const STARTERS = [
  { name: 'What is the delivery charge?', keywords: ['shipping cost', 'delivery fee', 'ডেলিভারি চার্জ কত'], response: 'Delivery inside Dhaka is ৳60 and outside Dhaka is ৳120. Orders above our free-delivery amount ship free. 🚚' },
  { name: 'How long does delivery take?', keywords: ['delivery time', 'kobe pabo', 'কবে পাবো', 'koto din'], response: 'Inside Dhaka: 1–2 days. Outside Dhaka: 3–5 days. You will get a tracking update by SMS.' },
  { name: 'Do you have cash on delivery?', keywords: ['COD', 'ক্যাশ অন ডেলিভারি'], response: 'Yes! Cash on delivery is available all over Bangladesh. You can also pay with bKash, Nagad or card.' },
  { name: 'How can I track my order?', keywords: ['order status', 'where is my order', 'অর্ডার কোথায়'], response: 'Please share your order number (e.g. SN-000123), or track it any time on our website’s Track Order page.' },
  { name: 'Are your products original?', keywords: ['authentic', 'genuine', 'আসল'], response: 'All our products are 100% original and sourced directly from trusted suppliers. ✅' },
  { name: 'What is your return policy?', keywords: ['refund', 'exchange', 'ফেরত'], response: 'If a product arrives damaged or wrong, tell us within 3 days and we will replace it or refund you.' },
];

function QaForm({ form, setForm, errors }) {
  const set = (field) => (value) => setForm((current) => ({ ...current, [field]: value?.target ? value.target.value : value }));
  const toggleChannel = (key) => setForm((current) => ({
    ...current, channels: current.channels.includes(key) ? current.channels.filter((item) => item !== key) : [...current.channels, key],
  }));
  return (
    <div className="grid gap-5">
      <FormInput label="Customer question" required maxLength={200} value={form.name} onChange={set('name')} error={errors.name} placeholder="e.g. What is the delivery charge?" />
      <TagInput
        label="Other ways customers ask"
        value={form.keywords}
        onChange={set('keywords')}
        placeholder="Type a wording and press Enter"
        hint="Add Bangla and Banglish versions too (e.g. ডেলিভারি চার্জ কত, delivery charge koto). Extra words and word order don’t matter."
      />
      <div>
        <TextArea label="Answer" required rows={5} maxLength={2000} value={form.response} onChange={set('response')} error={errors.response} placeholder="The reply customers receive" />
        <VariableHint />
      </div>
      <Field label="Answer on" error={errors.channels}>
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
      {form.channels.includes('gmail') && <FormInput label="Email subject (Gmail)" maxLength={200} value={form.emailSubject} onChange={set('emailSubject')} hint="Empty = “Re: original subject”." />}
      <div className="grid items-end gap-5 sm:grid-cols-2">
        <SelectInput label="Importance" value={String(form.priority)} onChange={(event) => set('priority')(Number(event.target.value))} options={[{ value: '50', label: 'High — wins when two answers fit' }, { value: '10', label: 'Normal' }, { value: '0', label: 'Low' }]} />
        <Toggle checked={form.status === 'active'} onChange={(on) => set('status')(on ? 'active' : 'inactive')} label="Answer is active" />
      </div>
    </div>
  );
}

/** Tries a question against the saved answers. Nothing is sent. */
function QaTester() {
  const toast = useToast();
  const [text, setText] = useState('');
  const [channel, setChannel] = useState('messenger');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  async function run(event) {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      setResult(await api.post('/automation/qa/match', { text, channel }));
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={run} className="rounded-2xl bg-gradient-to-br from-teal-50 to-white p-4 ring-1 ring-teal-100">
      <p className="flex items-center gap-2 text-sm font-semibold text-slate-800"><Wand2 size={16} className="text-teal-600" /> {t('Try a customer question')}</p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input value={text} onChange={(event) => setText(event.target.value)} maxLength={2000} placeholder={t('e.g. delivery charge koto?')} className="h-10 flex-1 rounded-xl border border-slate-200 bg-surface px-3.5 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/15" />
        <select value={channel} onChange={(event) => setChannel(event.target.value)} aria-label={t('Channel')} className="h-10 cursor-pointer rounded-xl border border-slate-200 bg-surface px-3 text-sm">
          {CHANNEL_KEYS.map((key) => <option key={key} value={key}>{CHANNELS[key].label}</option>)}
        </select>
        <Button type="submit" icon={Search} busy={busy} busyLabel="Checking…" disabled={!text.trim()}>Find answer</Button>
      </div>
      {result && (
        result.matches.length ? (
          <div className="mt-3 space-y-2">
            {result.matches.map((match, index) => (
              <div key={match.id} className={`rounded-xl bg-surface p-3 text-sm ring-1 ${index === 0 ? 'ring-teal-300' : 'ring-slate-200 opacity-70'}`}>
                <p className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                  {index === 0 ? <><Sparkles size={13} className="text-teal-600" /> {t('Will be sent')}</> : t('Also fits')}
                  <span className="ml-auto">{digits(Math.round(match.score * 100))}% {t('match')}</span>
                </p>
                <p className="mt-1 font-medium text-slate-800">{match.question}</p>
                <p className="mt-0.5 whitespace-pre-line text-slate-600">{match.answer}</p>
              </div>
            ))}
          </div>
        ) : <p className="mt-3 text-sm text-amber-700">{t('No saved answer fits. The welcome / away message would be used instead.')}</p>
      )}
    </form>
  );
}

export default function QnaPanel() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, items: [] });
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(null);

  const load = useCallback(() => {
    setState((current) => ({ ...current, loading: true, error: null }));
    api.get('/automation/rules', { limit: 200 })
      .then((data) => setState({ loading: false, error: null, items: data.items }))
      .catch((error) => setState({ loading: false, error, items: [] }));
  }, []);
  useEffect(load, [load]);

  const open = (item) => { setErrors({}); setEditing({ id: item?.id, form: { ...emptyQa(), ...item, matchType: 'smart' } }); };

  async function save() {
    setSaving(true);
    setErrors({});
    try {
      const { form, id } = editing;
      const body = {
        name: form.name, keywords: form.keywords, response: form.response, channels: form.channels, matchType: 'smart',
        schedule: form.schedule ?? 'always', priority: Number(form.priority) || 0, status: form.status, emailSubject: form.emailSubject ?? '',
      };
      if (id) await api.put(`/automation/rules/${id}`, body);
      else await api.post('/automation/rules', body);
      toast.success(id ? 'Answer updated' : 'Answer added');
      setEditing(null);
      load();
    } catch (error) {
      setErrors(fieldErrors(error));
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  }

  async function toggle(item) {
    const status = item.status === 'active' ? 'inactive' : 'active';
    setState((current) => ({ ...current, items: current.items.map((entry) => (entry.id === item.id ? { ...entry, status } : entry)) }));
    try {
      await api.patch(`/automation/rules/${item.id}/status`, { status });
    } catch (error) {
      toast.error(error.message);
      load();
    }
  }

  async function remove() {
    try {
      await api.delete(`/automation/rules/${deleting.id}`);
      toast.success('Answer deleted');
      setDeleting(null);
      load();
    } catch (error) {
      toast.error(error.message);
    }
  }

  const term = search.trim().toLowerCase();
  const items = term
    ? state.items.filter((item) => [item.name, item.response, ...(item.keywords ?? [])].some((value) => String(value).toLowerCase().includes(term)))
    : state.items;
  const unused = STARTERS.filter((starter) => !state.items.some((item) => item.name.toLowerCase() === starter.name.toLowerCase()));

  return (
    <Card>
      <CardHeader
        icon={MessageCircleQuestion}
        title="Smart Q&A"
        description="Questions customers often ask, with ready answers. The matching answer is sent automatically on every channel, even when the question is worded differently."
        actions={<Button size="sm" icon={Plus} onClick={() => open()}>Add question</Button>}
      />
      <div className="space-y-5 p-5">
        <QaTester />

        {state.loading ? <ListSkeleton rows={4} /> : state.error ? <ErrorState error={state.error} onRetry={load} /> : (
          <>
            {state.items.length > 0 && (
              <label className="relative block max-w-sm">
                <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400" />
                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('Search questions and answers…')} className="h-9 w-full rounded-xl border border-slate-200 bg-surface pr-3 pl-9 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/15" />
              </label>
            )}

            {!state.items.length ? (
              <EmptyState icon={MessageCircleQuestion} title="No questions yet" message="Add the questions your customers ask most, or start from a suggestion below." />
            ) : !items.length ? <p className="text-sm text-slate-500">{t('Nothing matches your search.')}</p> : (
              <ul className="divide-y divide-slate-100 rounded-2xl ring-1 ring-slate-200">
                {items.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-start gap-3 p-4">
                    <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg ${item.status === 'active' ? 'bg-teal-50 text-teal-600' : 'bg-slate-100 text-slate-400'}`}><MessageCircleQuestion size={16} /></span>
                    <div className="min-w-0 flex-1">
                      <p className={`font-semibold ${item.status === 'active' ? 'text-slate-900' : 'text-slate-400'}`}>{item.name}</p>
                      {item.keywords?.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {item.keywords.slice(0, 6).map((keyword) => <span key={keyword} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">{keyword}</span>)}
                          {item.keywords.length > 6 && <span className="text-[11px] text-slate-400">+{digits(item.keywords.length - 6)}</span>}
                        </div>
                      )}
                      <p className="mt-2 line-clamp-2 border-l-2 border-teal-200 pl-3 text-sm whitespace-pre-line text-slate-600">{item.response}</p>
                      <p className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                        <span className="flex -space-x-1">{item.channels.map((key) => <ChannelIcon key={key} channel={key} size="h-5 w-5" iconSize={10} />)}</span>
                        <span>{t('Sent')} {digits(item.hits)}×{item.lastTriggeredAt ? ` · ${t('last')} ${relativeTime(item.lastTriggeredAt)}` : ''}</span>
                        {item.matchType !== 'smart' && <span className="rounded bg-amber-50 px-1.5 text-amber-700">{t('keyword rule — edit to make it smart')}</span>}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Toggle size="sm" checked={item.status === 'active'} onChange={() => toggle(item)} />
                      <IconButton icon={Pencil} label="Edit" onClick={() => open(item)} />
                      <IconButton icon={Trash2} label="Delete" variant="danger" onClick={() => setDeleting(item)} />
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {unused.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">{t('Suggested questions')}</p>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {unused.map((starter) => (
                    <button key={starter.name} type="button" onClick={() => open(starter)} className="cursor-pointer rounded-xl p-3 text-left ring-1 ring-slate-200 transition hover:bg-teal-50/50 hover:ring-teal-300">
                      <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-800"><Plus size={14} className="text-teal-600" />{t(starter.name)}</span>
                      <span className="mt-0.5 block truncate text-xs text-slate-500">{starter.response}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        size="lg"
        title={editing?.id ? 'Edit question' : 'New question'}
        description="When a customer asks this (in any wording), the answer is sent automatically."
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button onClick={save} busy={saving} busyLabel="Saving…">Save answer</Button></>}
      >
        {editing && <QaForm form={editing.form} setForm={(update) => setEditing((current) => ({ ...current, form: typeof update === 'function' ? update(current.form) : update }))} errors={errors} />}
      </Modal>
      <ConfirmationModal open={Boolean(deleting)} onClose={() => setDeleting(null)} onConfirm={remove} title="Delete this question?" message={deleting ? `“${deleting.name}” will no longer be answered automatically.` : ''} />
    </Card>
  );
}
