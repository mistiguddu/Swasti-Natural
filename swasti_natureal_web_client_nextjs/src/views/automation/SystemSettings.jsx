'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from '@/router';
import { AlertCircle, CheckCircle2, CloudOff, Loader2, MessageCircleQuestion, Power, SlidersHorizontal } from 'lucide-react';
import { api } from '../../api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Card } from '../../components/ui/Card.jsx';
import { FormSection, SelectInput, Toggle, fieldErrors } from '../../components/ui/Form.jsx';
import { digits, t } from '../../i18n/index.js';
import { CHANNELS, CHANNEL_KEYS, ChannelIcon, ConnectionPill } from './shared.jsx';
import { acquireAdminSocket, releaseAdminSocket } from '../../lib/realtimeSocket.js';
import ChannelSettings from './ChannelSettings.jsx';
import QnaPanel from './QnaPanel.jsx';

const DAY_LABELS = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const TIMEZONES = ['Asia/Dhaka', 'Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'UTC'];

function ChannelOverview({ channels, stats }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {CHANNEL_KEYS.map((key) => {
        const counts = stats?.channels?.[key] ?? { sent: 0, failed: 0 };
        return (
          <Link key={key} to={`/automation/system?tab=${key}`} className="group rounded-2xl bg-surface p-4 shadow-sm ring-1 ring-slate-200/70 transition hover:ring-teal-300">
            <div className="flex items-center justify-between gap-2">
              <ChannelIcon channel={key} />
              <ConnectionPill channel={key} data={channels[key]} />
            </div>
            <p className="mt-3 font-semibold text-slate-900 group-hover:text-teal-700">{CHANNELS[key].label}</p>
            <p className="mt-0.5 text-xs text-slate-500">
              {digits(counts.sent)} {t('replies sent')}{counts.failed ? <span className="text-rose-600"> · {digits(counts.failed)} {t('failed')}</span> : null} · {t('30 days')}
            </p>
          </Link>
        );
      })}
    </div>
  );
}

const HOURS_STATUS = {
  saving: { icon: Loader2, text: 'Saving…', tone: 'text-slate-500', spin: true },
  saved: { icon: CheckCircle2, text: 'All changes saved', tone: 'text-emerald-600' },
  error: { icon: AlertCircle, text: 'Not saved', tone: 'text-rose-600' },
  offline: { icon: CloudOff, text: 'Offline — reconnecting…', tone: 'text-amber-600' },
};

function HoursStatus({ status }) {
  const item = HOURS_STATUS[status];
  if (!item) return null;
  const Icon = item.icon;
  return <span role="status" className={`inline-flex items-center gap-1.5 text-xs font-medium ${item.tone}`}><Icon size={14} className={item.spin ? 'animate-spin' : ''} />{t(item.text)}</span>;
}

/**
 * Business hours save on every change over socket.io (debounced), and changes made in another
 * open dashboard arrive live. Returns [status, sendHours].
 */
function useLiveHours(onRemoteSystem, onSavedSystem, onFailed) {
  const toast = useToast();
  const [status, setStatus] = useState('saved');
  const socketRef = useRef(null);
  const timer = useRef(null);
  const pending = useRef(null);
  const handlers = useRef({ onRemoteSystem, onSavedSystem, onFailed });
  handlers.current = { onRemoteSystem, onSavedSystem, onFailed };

  const flush = useCallback(() => {
    const socket = socketRef.current;
    const payload = pending.current;
    if (!payload) return;
    if (!socket?.connected) { setStatus('offline'); return; }
    pending.current = null;
    setStatus('saving');
    socket.timeout(10000).emit('automation:hours:update', payload, (timeoutError, reply) => {
      if (pending.current) return; // a newer change is queued; its reply decides the status
      if (timeoutError || !reply?.ok) {
        setStatus('error');
        toast.error(reply?.error ?? 'Could not save business hours. Check your connection.');
        handlers.current.onFailed();
        return;
      }
      setStatus('saved');
      handlers.current.onSavedSystem(reply.system);
    });
  }, [toast]);

  useEffect(() => {
    let active = true;
    let socket;
    const onRemote = ({ system }) => handlers.current.onRemoteSystem(system);
    const onConnect = () => { setStatus((current) => (current === 'offline' ? 'saving' : current)); flush(); };
    const onDisconnect = () => setStatus('offline');
    const onError = (error) => { if (/Unauthorized|Forbidden/.test(error?.message ?? '')) setStatus('error'); else setStatus('offline'); };
    acquireAdminSocket().then((value) => {
      socket = value;
      if (!active) return;
      socketRef.current = socket;
      socket.on('automation:system', onRemote);
      socket.on('connect', onConnect);
      socket.on('disconnect', onDisconnect);
      socket.on('connect_error', onError);
      if (socket.connected) flush();
    });
    return () => {
      active = false;
      clearTimeout(timer.current);
      if (socket) {
        socket.off('automation:system', onRemote);
        socket.off('connect', onConnect);
        socket.off('disconnect', onDisconnect);
        socket.off('connect_error', onError);
      }
      releaseAdminSocket();
    };
  }, [flush]);

  /** Queues the latest hours; sends after a short pause so typing a time doesn't send every keystroke. */
  const sendHours = useCallback((payload, delay = 600) => {
    pending.current = payload;
    setStatus('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, delay);
  }, [flush]);

  return [status, sendHours];
}

const TABS = [
  { key: 'general', label: 'General', icon: SlidersHorizontal },
  ...CHANNEL_KEYS.map((key) => ({ key, label: CHANNELS[key].label, channel: key })),
  { key: 'qa', label: 'Smart Q&A', icon: MessageCircleQuestion },
];

export default function SystemSettings({ config, onSaved, onChannelSaved }) {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((item) => item.key === params.get('tab')) ? params.get('tab') : 'general';
  const toast = useToast();
  const [form, setForm] = useState(config.system);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [stats, setStats] = useState(null);
  useEffect(() => { setForm(config.system); }, [config.system]);
  useEffect(() => { api.get('/automation/stats').then(setStats).catch(() => {}); }, []);

  const set = (field) => (value) => setForm((current) => ({ ...current, [field]: value?.target ? value.target.value : value }));
  const lastSaved = useRef({ timezone: config.system.timezone, businessHours: config.system.businessHours });
  const [hoursStatus, sendHours] = useLiveHours(
    (system) => { // another dashboard changed settings
      lastSaved.current = { timezone: system.timezone, businessHours: system.businessHours };
      setForm((current) => ({ ...current, enabled: system.enabled, timezone: system.timezone, businessHours: system.businessHours }));
    },
    (system) => { lastSaved.current = { timezone: system.timezone, businessHours: system.businessHours }; },
    () => setForm((current) => ({ ...current, ...lastSaved.current })), // undo a change the server refused
  );
  /** Applies a change to the hours and saves it live. */
  const changeHours = (update, delay) => setForm((current) => {
    const next = update(current);
    sendHours({ timezone: next.timezone, businessHours: next.businessHours.map(({ day, open, start, end }) => ({ day, open, start, end })) }, delay);
    return next;
  });
  const setDay = (index, field) => (value) => {
    const next = value?.target ? value.target.value : value;
    if ((field === 'start' || field === 'end') && !/^\d{2}:\d{2}$/.test(next)) return; // half-typed time
    changeHours((current) => ({
      ...current, businessHours: current.businessHours.map((slot, i) => (i === index ? { ...slot, [field]: next } : slot)),
    }), field === 'open' ? 150 : 700);
  };

  async function save(event, overrides = {}) {
    event?.preventDefault();
    setSaving(true);
    setErrors({});
    try {
      const saved = await api.put('/automation/system', { ...form, ...overrides });
      toast.success('Automation settings saved');
      onSaved(saved);
    } catch (error) {
      setErrors(fieldErrors(error));
      toast.error(error.message);
      if (overrides.enabled !== undefined) setForm((current) => ({ ...current, enabled: !overrides.enabled }));
    } finally {
      setSaving(false);
    }
  }

  const copyToAll = (index) => changeHours((current) => ({
    ...current, businessHours: current.businessHours.map((slot) => ({ ...slot, start: current.businessHours[index].start, end: current.businessHours[index].end })),
  }), 150);

  const tabBar = (
    <nav aria-label={t('Automation sections')} className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
      {TABS.map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={() => setParams({ tab: item.key }, { replace: true })}
          aria-current={tab === item.key ? 'page' : undefined}
          className={`inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition ${tab === item.key ? 'bg-surface text-teal-700 shadow-sm ring-1 ring-slate-200' : 'text-slate-600 hover:bg-surface/70'}`}
        >
          {item.channel ? <ChannelIcon channel={item.channel} size="h-5 w-5" iconSize={11} /> : <item.icon size={15} />}
          {t(item.label)}
        </button>
      ))}
    </nav>
  );

  if (tab !== 'general') {
    return (
      <div className="space-y-6">
        {tabBar}
        {CHANNELS[tab] && <ChannelSettings key={tab} channel={tab} data={config.channels[tab]} onSaved={onChannelSaved} />}
        {tab === 'qa' && <QnaPanel />}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {tabBar}
      <Card className={`flex flex-wrap items-center gap-4 p-5 ${form.enabled ? 'ring-teal-300' : ''}`}>
        <span className={`grid h-12 w-12 place-items-center rounded-xl ring-1 ${form.enabled ? 'bg-teal-600 text-white ring-teal-600' : 'bg-slate-100 text-slate-500 ring-slate-200'}`}><Power size={22} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-bold text-slate-900">{t(form.enabled ? 'Automation is running' : 'Automation is paused')}</h2>
          <p className="text-sm text-slate-500">{t('Master switch for every channel. Each channel also has its own switch.')}</p>
        </div>
        <Toggle checked={form.enabled} disabled={saving} onChange={(on) => { set('enabled')(on); save(null, { enabled: on }); }} label={form.enabled ? 'On' : 'Off'} />
      </Card>

      <ChannelOverview channels={config.channels} stats={stats} />

      <FormSection title="Business hours" description="Away messages use these hours. Changes save automatically.">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <SelectInput label="Time zone" className="w-full max-w-xs" value={form.timezone} onChange={(event) => { const timezone = event.target.value; changeHours((current) => ({ ...current, timezone }), 150); }} error={errors.timezone} options={[...new Set([form.timezone, ...TIMEZONES])]} />
            <HoursStatus status={hoursStatus} />
          </div>
          <div className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
            {form.businessHours.map((slot, index) => (
              <div key={slot.day} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <span className="w-28 text-sm font-medium text-slate-700">{t(DAY_LABELS[slot.day])}</span>
                <Toggle size="sm" checked={slot.open} onChange={setDay(index, 'open')} label={slot.open ? 'Open' : 'Closed'} />
                {slot.open && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input type="time" aria-label={t('Opens')} value={slot.start} onChange={setDay(index, 'start')} className="h-9 rounded-lg border border-slate-200 bg-surface px-2 text-sm" />
                    <span className="text-slate-400">–</span>
                    <input type="time" aria-label={t('Closes')} value={slot.end} onChange={setDay(index, 'end')} className="h-9 rounded-lg border border-slate-200 bg-surface px-2 text-sm" />
                    <button type="button" onClick={() => copyToAll(index)} className="cursor-pointer text-xs font-semibold text-teal-700 hover:underline">{t('Copy to all days')}</button>
                  </div>
                )}
              </div>
            ))}
          </div>
          {errors.businessHours && <p className="mt-2 text-xs text-rose-600">{errors.businessHours}</p>}
      </FormSection>
    </div>
  );
}
