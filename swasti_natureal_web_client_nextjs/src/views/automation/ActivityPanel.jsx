'use client';

import { useCallback, useEffect, useState } from 'react';
import { Activity, Bot, FlaskConical, RefreshCw, Send } from 'lucide-react';
import { api } from '../../api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { Button, IconButton } from '../../components/ui/Button.jsx';
import { FormInput, SelectInput, TextArea, Toggle, fieldErrors } from '../../components/ui/Form.jsx';
import { EmptyState, ErrorState } from '../../components/ui/EmptyState.jsx';
import { ListSkeleton } from '../../components/ui/Skeleton.jsx';
import Pagination from '../../components/ui/Pagination.jsx';
import { dateTime, relativeTime } from '../../lib/format.js';
import { t } from '../../i18n/index.js';
import { CHANNELS, CHANNEL_KEYS, ChannelIcon, KIND_LABELS } from './shared.jsx';

const STATUS_TONE = { sent: 'bg-emerald-50 text-emerald-700', failed: 'bg-rose-50 text-rose-700', skipped: 'bg-slate-100 text-slate-500' };

/** Recent automatic replies (sent, failed or skipped). */
export function ActivityPanel({ channel }) {
  const [query, setQuery] = useState({ page: 1, limit: 10, status: '' });
  const [state, setState] = useState({ loading: true, error: null, items: [], pagination: null });

  const load = useCallback(() => {
    setState((current) => ({ ...current, loading: true, error: null }));
    api.get('/automation/logs', { ...query, channel })
      .then((data) => setState({ loading: false, error: null, ...data }))
      .catch((error) => setState({ loading: false, error, items: [], pagination: null }));
  }, [channel, query]);
  useEffect(load, [load]);

  return (
    <Card>
      <CardHeader
        icon={Activity}
        title="Recent activity"
        description="Every incoming message and what the automation did. Kept for 90 days."
        actions={(
          <>
            <select value={query.status} onChange={(event) => setQuery((current) => ({ ...current, page: 1, status: event.target.value }))} aria-label={t('Status')} className="h-8 cursor-pointer rounded-lg border border-slate-200 bg-surface px-2 text-xs text-slate-700">
              <option value="">{t('All')}</option><option value="sent">{t('Sent')}</option><option value="failed">{t('Failed')}</option><option value="skipped">{t('No reply')}</option>
            </select>
            <IconButton icon={RefreshCw} label="Refresh" onClick={load} />
          </>
        )}
      />
      <div className="p-5">
        {state.loading && !state.items.length ? <ListSkeleton rows={3} /> : state.error ? <ErrorState error={state.error} onRetry={load} /> : !state.items.length ? (
          <EmptyState icon={Activity} title="No activity yet" message="Messages answered by the automation will appear here." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {state.items.map((log) => (
              <li key={log.id} className="flex gap-3 py-3 first:pt-0">
                <ChannelIcon channel={log.channel} size="h-8 w-8" iconSize={15} />
                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-semibold text-slate-800">{log.contactName || log.contactId}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_TONE[log.status]}`}>{t(log.status === 'skipped' ? 'No reply' : log.status === 'sent' ? 'Sent' : 'Failed')}</span>
                    <span className="text-[11px] text-slate-400">{t(KIND_LABELS[log.kind] ?? log.kind)}{log.rule?.name ? ` · ${log.rule.name}` : ''}</span>
                    <span className="ml-auto text-[11px] text-slate-400" title={dateTime(log.createdAt)}>{relativeTime(log.createdAt)}</span>
                  </div>
                  {log.incoming && <p className="mt-1 line-clamp-2 text-slate-600">“{log.incoming}”</p>}
                  {log.reply && <p className="mt-1 line-clamp-2 flex gap-1.5 text-slate-500"><Bot size={14} className="mt-0.5 shrink-0 text-teal-600" />{log.reply}</p>}
                  {log.error && <p className="mt-1 text-xs text-rose-600">{log.error}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {state.pagination?.pages > 1 && (
          <div className="mt-4"><Pagination pagination={state.pagination} onPageChange={(page) => setQuery((current) => ({ ...current, page }))} onLimitChange={(limit) => setQuery((current) => ({ ...current, page: 1, limit }))} /></div>
        )}
      </div>
    </Card>
  );
}

/** Try a message and see which reply the automation would send — nothing is sent. */
export function SimulatorPanel({ channel: fixedChannel }) {
  const toast = useToast();
  const [form, setForm] = useState({ channel: fixedChannel ?? 'messenger', text: '', contactName: 'Rahim', firstContact: false });
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});

  async function run(event) {
    event.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      setResult(await api.post('/automation/simulate', form));
    } catch (error) {
      setErrors(fieldErrors(error));
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader icon={FlaskConical} title="Test console" description="Type a customer message to preview the automatic reply. Nothing is sent." />
      <form onSubmit={run} className="grid gap-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          {!fixedChannel && <SelectInput label="Channel" value={form.channel} onChange={(event) => setForm({ ...form, channel: event.target.value })} options={CHANNEL_KEYS.map((key) => ({ value: key, label: CHANNELS[key].label }))} />}
          <FormInput label="Customer name" value={form.contactName} onChange={(event) => setForm({ ...form, contactName: event.target.value })} />
        </div>
        <TextArea label="Customer message" rows={2} required value={form.text} onChange={(event) => setForm({ ...form, text: event.target.value })} error={errors.text} placeholder="e.g. What is the price of aloe vera gel?" />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Toggle size="sm" checked={form.firstContact} onChange={(on) => setForm({ ...form, firstContact: on })} label="First message from this customer" />
          <Button type="submit" icon={Send} busy={busy} busyLabel="Checking…">Preview reply</Button>
        </div>
        {result && (
          <div className={`rounded-xl p-4 ring-1 ${result.kind === 'skipped' ? 'bg-amber-50/60 ring-amber-200' : 'bg-teal-50/60 ring-teal-200'}`}>
            <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
              {t(KIND_LABELS[result.kind])}{result.rule ? ` · ${result.rule.name}` : ''} · {t(result.openNow ? 'Business hours' : 'Outside business hours')}
            </p>
            {result.kind === 'skipped'
              ? <p className="mt-1.5 text-sm text-amber-800">{result.reason}</p>
              : <p className="mt-1.5 text-sm whitespace-pre-line text-slate-800">{result.reply}</p>}
            {result.quickReplies?.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">{result.quickReplies.map((item) => <span key={item.title} className="rounded-full bg-white px-2.5 py-1 text-xs font-medium text-sky-700 ring-1 ring-sky-200">{item.title}</span>)}</div>
            )}
          </div>
        )}
      </form>
    </Card>
  );
}
