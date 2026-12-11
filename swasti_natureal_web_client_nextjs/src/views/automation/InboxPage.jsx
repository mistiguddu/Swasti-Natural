'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from '@/router';
import {
  AlertTriangle, ArrowLeft, Ban, Bot, Check, CheckCheck, Clock, Copy, Eye, Inbox, Lock, LockOpen, Mail, Paperclip, Pause, Phone, Play, RefreshCw, Send, Settings2, ShieldCheck, UserRound,
} from 'lucide-react';
import { api, SESSION_KEY } from '../../api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Card, CardHeader, PageHeader } from '../../components/ui/Card.jsx';
import DataTable from '../../components/ui/DataTable.jsx';
import Pagination from '../../components/ui/Pagination.jsx';
import { SearchInput } from '../../components/ui/Controls.jsx';
import { ConfirmationModal } from '../../components/ui/Modal.jsx';
import { Button, IconButton } from '../../components/ui/Button.jsx';
import { EmptyState, ErrorState } from '../../components/ui/EmptyState.jsx';
import { ListSkeleton } from '../../components/ui/Skeleton.jsx';
import { openEventStream, playChime } from '../../lib/eventStream.js';
import { dateTime, relativeTime } from '../../lib/format.js';
import { digits, t } from '../../i18n/index.js';
import { CHANNELS, ChannelIcon } from './shared.jsx';

const DAY = 24 * 3600 * 1000;
const VIEWS = [
  { key: 'active', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'unread', label: 'Unread' },
  { key: 'closed', label: 'Closed' },
  { key: 'blocked', label: 'Blocked' },
];
const ID_LABELS = { messenger: 'Messenger ID (PSID)', instagram: 'Instagram ID (IGSID)', whatsapp: 'WhatsApp number', gmail: 'Email address' };

const displayName = (conversation) => conversation.customer?.name || conversation.customer?.username || conversation.customer?.email || conversation.customer?.phone || conversation.externalUserId;
const initials = (name) => String(name).replace(/[^\p{L}\p{N} ]/gu, '').split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';
const botPaused = (conversation) => conversation.botPausedUntil && new Date(conversation.botPausedUntil) > new Date();

function Avatar({ conversation, size = 'h-10 w-10', text = 'text-sm' }) {
  const [broken, setBroken] = useState(false);
  const src = conversation.customer?.avatar;
  if (src && !broken) return <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className={`${size} shrink-0 rounded-full object-cover ring-1 ring-slate-200`} />;
  return <span className={`grid ${size} shrink-0 place-items-center rounded-full bg-teal-50 font-bold text-teal-700 ring-1 ring-teal-100 ${text}`}>{initials(displayName(conversation))}</span>;
}

/** Meta allows normal replies for 24h after the customer's last message (team members: 7 days on Messenger/Instagram). */
function windowState(conversation) {
  if (conversation.channel === 'gmail' || !conversation.lastInboundAt) return null;
  const age = Date.now() - new Date(conversation.lastInboundAt).getTime();
  if (age <= DAY) return null;
  if (conversation.channel === 'whatsapp') return { blocked: true, text: 'More than 24 hours since the customer’s last message. WhatsApp only allows approved template messages until the customer writes again.' };
  if (age <= 7 * DAY) return { blocked: false, text: 'More than 24 hours since the last customer message. Your reply is sent with Meta’s “human agent” tag (allowed up to 7 days).' };
  return { blocked: true, text: 'More than 7 days since the customer’s last message. Meta does not allow a reply until the customer writes again.' };
}

function StatusIcon({ message }) {
  if (message.status === 'failed') return <AlertTriangle size={12} className="text-rose-500" />;
  if (message.status === 'read') return <CheckCheck size={13} className="text-sky-500" />;
  if (message.status === 'delivered') return <CheckCheck size={13} className="opacity-70" />;
  if (message.status === 'sent') return <Check size={13} className="opacity-70" />;
  return null;
}

function MessageBubble({ message, channel }) {
  const outgoing = message.direction === 'out';
  const tone = !outgoing ? 'bg-surface text-slate-800 ring-1 ring-slate-200'
    : message.sender === 'agent' ? 'bg-teal-600 text-white'
      : message.sender === 'bot' ? 'bg-teal-50 text-slate-800 ring-1 ring-teal-200'
        : 'bg-slate-100 text-slate-800 ring-1 ring-slate-200';
  const who = !outgoing ? null : message.sender === 'agent' ? (message.agent?.name || t('Team')) : message.sender === 'bot' ? t('Auto-reply (bot)') : t(channel === 'gmail' ? 'Sent from Gmail' : 'Sent from Meta app');
  return (
    <div className={`flex ${outgoing ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[85%] sm:max-w-[70%] ${outgoing ? 'items-end' : 'items-start'} flex flex-col gap-1`}>
        {who && <span className="flex items-center gap-1 px-1 text-[11px] font-medium text-slate-400">{message.sender === 'bot' && <Bot size={12} />}{who}</span>}
        <div className={`rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${tone} ${outgoing ? 'rounded-br-md' : 'rounded-bl-md'} ${message.status === 'failed' ? 'opacity-70' : ''}`}>
          {message.subject && <p className={`mb-1 text-xs font-semibold ${message.sender === 'agent' ? 'text-teal-50' : 'text-slate-500'}`}>{message.subject}</p>}
          {message.text && <p className="break-words whitespace-pre-wrap">{message.text}</p>}
          {message.attachments?.map((item, index) => (
            <p key={index} className="mt-1 flex items-center gap-1.5 text-xs opacity-80">
              <Paperclip size={12} />
              {item.url ? <a href={item.url} target="_blank" rel="noopener noreferrer nofollow" className="underline">{item.name || t(item.type)}</a> : <span>{item.name || t(item.type)}</span>}
            </p>
          ))}
        </div>
        <span className="flex items-center gap-1 px-1 text-[10px] text-slate-400" title={dateTime(message.createdAt)}>
          {new Date(message.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          {outgoing && <StatusIcon message={message} />}
        </span>
        {message.status === 'failed' && <span className="max-w-full px-1 text-[11px] text-rose-600">{t('Not delivered')}: {message.error}</span>}
      </div>
    </div>
  );
}

function CustomerPanel({ conversation, onCopy }) {
  const rows = [
    [UserRound, 'Name', conversation.customer?.name],
    [UserRound, 'Username', conversation.customer?.username ? `@${conversation.customer.username.replace(/^@/, '')}` : ''],
    [Phone, 'Phone', conversation.customer?.phone],
    [Mail, 'Email', conversation.customer?.email],
  ].filter(([, , value]) => value);
  return (
    <aside className="space-y-5 p-5">
      <div className="flex flex-col items-center text-center">
        <Avatar conversation={conversation} size="h-16 w-16" text="text-lg" />
        <p className="mt-3 font-semibold text-slate-900">{displayName(conversation)}</p>
        <span className="mt-1 inline-flex items-center gap-1.5 text-xs text-slate-500"><ChannelIcon channel={conversation.channel} size="h-5 w-5" iconSize={11} /> {CHANNELS[conversation.channel].label}</span>
      </div>
      <dl className="space-y-3 text-sm">
        {rows.map(([Icon, label, value]) => (
          <div key={label}>
            <dt className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{t(label)}</dt>
            <dd className="mt-0.5 flex items-center gap-1.5 break-all text-slate-800"><Icon size={13} className="shrink-0 text-slate-400" />{value}</dd>
          </div>
        ))}
        <div>
          <dt className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{t(ID_LABELS[conversation.channel])}</dt>
          <dd className="mt-0.5 flex items-center gap-1 font-mono text-xs break-all text-slate-700">
            {conversation.externalUserId}
            <IconButton icon={Copy} label="Copy" size={13} className="h-6 w-6" onClick={() => onCopy(conversation.externalUserId)} />
          </dd>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><dt className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{t('First contact')}</dt><dd className="mt-0.5 text-slate-800">{dateTime(conversation.createdAt)}</dd></div>
          <div><dt className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{t('Messages')}</dt><dd className="mt-0.5 text-slate-800">{digits(conversation.messageCount)}</dd></div>
          <div><dt className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{t('Last message')}</dt><dd className="mt-0.5 text-slate-800">{relativeTime(conversation.lastInboundAt ?? conversation.lastMessageAt)}</dd></div>
          <div><dt className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{t('Status')}</dt><dd className="mt-0.5 text-slate-800">{t(conversation.status === 'open' ? 'Open' : 'Closed')}</dd></div>
        </div>
        {conversation.blocked && (
          <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 ring-1 ring-rose-200">
            <p className="font-semibold">{t('Blocked')}</p>
            <p>{dateTime(conversation.blockedAt)}{conversation.blockedBy ? ` · ${conversation.blockedBy}` : ''}</p>
          </div>
        )}
        <div>
          <dt className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{t('Auto-reply')}</dt>
          <dd className="mt-0.5 text-slate-800">{botPaused(conversation)
            ? (new Date(conversation.botPausedUntil).getFullYear() > 9000 ? t('Paused for this customer') : `${t('Paused until')} ${dateTime(conversation.botPausedUntil)}`)
            : t('Active')}</dd>
        </div>
      </dl>
    </aside>
  );
}

/** Live updates from the API for one channel. */
function useInboxStream(channel, onEvent) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  useEffect(() => openEventStream('/api/v1/inbox/stream', {
    headers: () => ({ Authorization: `Bearer ${sessionStorage.getItem(SESSION_KEY) ?? ''}` }),
    onEvent: (event) => { if (event.channel === channel) handler.current(event); },
  }), [channel]);
}

function useBlockAction(onDone) {
  const toast = useToast();
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async (conversation, blocked) => {
    setBusy(true);
    try {
      const updated = await api.patch(`/inbox/conversations/${conversation.id}`, { blocked });
      toast.success(blocked ? 'Customer blocked' : 'Customer unblocked');
      setTarget(null);
      onDone(updated);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };
  /** Blocking asks first; unblocking happens at once. */
  const request = (conversation) => (conversation.blocked ? run(conversation, false) : setTarget(conversation));
  const modal = (
    <ConfirmationModal
      open={Boolean(target)}
      onClose={() => setTarget(null)}
      onConfirm={() => run(target, true)}
      busy={busy}
      title="Block this customer?"
      message={target ? `${displayName(target)} will get no automatic replies and you can’t reply until you unblock them. Their messages are still saved.` : ''}
      confirmLabel="Block"
    />
  );
  return { request, modal };
}

/* ───────────── List (paginated table) ───────────── */

function ConversationTable({ channel, onOpen }) {
  const meta = CHANNELS[channel];
  const isEmail = channel === 'gmail';
  const [query, setQuery] = useState({ view: 'active', search: '', page: 1, limit: 20, sortBy: 'lastMessageAt', sortOrder: 'desc' });
  const [state, setState] = useState({ loading: true, error: null, items: [], pagination: null, counts: {} });

  const load = useCallback(() => {
    setState((current) => ({ ...current, loading: true, error: null }));
    const { view, ...rest } = query;
    return api.get('/inbox/conversations', { channel, ...rest, view: view === 'active' ? undefined : view, search: rest.search || undefined })
      .then((data) => setState({ loading: false, error: null, ...data }))
      .catch((error) => setState((current) => ({ ...current, loading: false, error })));
  }, [channel, query]);
  useEffect(() => { load(); }, [load]);

  // New messages: refresh the current page quietly (at most every 2 s).
  const pending = useRef(null);
  useInboxStream(channel, (event) => {
    if (event.type === 'message' && event.message?.direction === 'in' && !event.conversation?.blocked) playChime();
    clearTimeout(pending.current);
    pending.current = setTimeout(load, 2000);
  });
  useEffect(() => () => clearTimeout(pending.current), []);

  const update = (changes) => setQuery((current) => ({ ...current, page: 1, ...changes }));
  const replaceRow = (row) => (query.view === 'active' || query.view === 'all' ? setState((current) => ({ ...current, items: current.items.map((item) => (item.id === row.id ? row : item)) })) : load());
  const block = useBlockAction((row) => { replaceRow(row); load(); });

  const columns = [
    { key: 'index', header: '#', className: 'w-10 text-xs text-slate-400', render: (row, index) => digits(index + 1) },
    {
      key: 'customer', header: 'Customer', render: (row) => (
        <span className="flex min-w-48 items-center gap-3">
          <Avatar conversation={row} size="h-9 w-9" />
          <span className="min-w-0">
            <span className={`block truncate ${row.unread ? 'font-bold text-slate-900' : 'font-medium text-slate-800'}`}>{displayName(row)}</span>
            <span className="block truncate text-xs text-slate-500">
              {isEmail ? (row.customer?.email || row.externalUserId) : (row.customer?.phone || (row.customer?.username ? `@${row.customer.username}` : row.externalUserId))}
            </span>
          </span>
        </span>
      ),
    },
    {
      key: 'last', header: isEmail ? 'Last email' : 'Last message', render: (row) => (
        <span className="block max-w-72 min-w-40">
          {isEmail && row.email?.subject && <span className="block truncate text-xs font-semibold text-slate-700">{row.email.subject}</span>}
          <span className="block truncate text-xs text-slate-500">{row.lastMessage?.direction === 'out' ? `${t('You')}: ` : ''}{row.lastMessage?.text}</span>
        </span>
      ),
    },
    { key: 'messageCount', header: 'Messages', sortKey: 'messageCount', className: 'text-center', render: (row) => digits(row.messageCount) },
    {
      key: 'status', header: 'Status', render: (row) => (
        <span className="flex flex-wrap items-center gap-1">
          {row.blocked
            ? <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200">{t('Blocked')}</span>
            : <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${row.status === 'open' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-slate-100 text-slate-600 ring-slate-200'}`}>{t(row.status === 'open' ? 'Open' : 'Closed')}</span>}
          {row.unread > 0 && !row.blocked && <span className="rounded-full bg-teal-600 px-2 py-0.5 text-[11px] font-bold text-white">{digits(row.unread)} {t('new')}</span>}
          {botPaused(row) && !row.blocked && <span title={t('Auto-reply paused')} className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-amber-200">{t('Bot paused')}</span>}
        </span>
      ),
    },
    { key: 'lastMessageAt', header: 'Last activity', sortKey: 'lastMessageAt', className: 'whitespace-nowrap text-xs', render: (row) => <span title={dateTime(row.lastMessageAt)}>{relativeTime(row.lastMessageAt)}</span> },
    {
      key: 'actions', header: 'Actions', render: (row) => (
        <span className="flex items-center justify-end gap-1.5" onClick={(event) => event.stopPropagation()}>
          <Button size="sm" variant={row.blocked ? 'soft' : 'danger-ghost'} icon={row.blocked ? ShieldCheck : Ban} onClick={() => block.request(row)}>{row.blocked ? 'Unblock' : 'Block'}</Button>
          <Button size="sm" variant="secondary" icon={Eye} onClick={() => onOpen(row.id)}>Details</Button>
        </span>
      ),
    },
  ];

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
        <nav aria-label={t('Filter conversations')} className="flex flex-wrap gap-1">
          {VIEWS.map((item) => {
            const count = state.counts?.[item.key === 'active' ? 'all' : item.key];
            const shown = item.key === 'active' ? (state.counts?.all ?? 0) - (state.counts?.blocked ?? 0) : count;
            return (
              <button key={item.key} type="button" onClick={() => update({ view: item.key })} className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition ${query.view === item.key ? 'bg-teal-50 text-teal-800 ring-1 ring-teal-200' : 'text-slate-500 hover:bg-slate-50'}`}>
                {t(item.label)} <span className="opacity-60">{digits(shown ?? 0)}</span>
              </button>
            );
          })}
        </nav>
        <SearchInput value={query.search} onSearch={(search) => update({ search })} placeholder={isEmail ? 'Search name, email, text…' : 'Search name, number, text…'} className="w-full sm:w-72" />
      </div>
      <DataTable
        columns={columns}
        rows={state.items}
        loading={state.loading}
        error={state.error}
        onRetry={load}
        startIndex={((state.pagination?.page ?? 1) - 1) * (state.pagination?.limit ?? query.limit)}
        onRowClick={(row) => onOpen(row.id)}
        sort={{ sortBy: query.sortBy, sortOrder: query.sortOrder, onSort: (key) => update({ sortBy: key, sortOrder: query.sortBy === key && query.sortOrder === 'desc' ? 'asc' : 'desc' }) }}
        empty={<EmptyState icon={Inbox} title={query.search ? 'No matches' : 'No conversations yet'} message={query.search ? 'Nothing matches your search.' : `When customers message you on ${meta.label}, they appear here.`} className="py-12" />}
      />
      <Pagination pagination={state.pagination} onPageChange={(page) => setQuery((current) => ({ ...current, page }))} onLimitChange={(limit) => update({ limit })} />
      {block.modal}
    </Card>
  );
}

/* ───────────── Details: conversation + manual reply ───────────── */

function ConversationDetails({ id, channel, onBack }) {
  const toast = useToast();
  const isEmail = channel === 'gmail';
  const [thread, setThread] = useState({ loading: true, error: null, conversation: null, messages: [], hasMore: false });
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const bottom = useRef(null);

  const load = useCallback(() => {
    setThread((current) => ({ ...current, loading: !current.conversation, error: null }));
    api.get(`/inbox/conversations/${id}`)
      .then((data) => {
        setThread({ loading: false, error: null, ...data });
        if (data.conversation.unread) api.post(`/inbox/conversations/${id}/read`).catch(() => {});
      })
      .catch((error) => setThread((current) => ({ ...current, loading: false, error })));
  }, [id]);
  useEffect(load, [load]);
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }); }, [thread.messages.length]);

  useInboxStream(channel, (event) => {
    if (event.type === 'status') {
      if (event.conversationId === id) setThread((current) => ({ ...current, messages: current.messages.map((item) => (item.id === event.message.id ? event.message : item)) }));
      return;
    }
    if (event.conversation?.id !== id) return;
    setThread((current) => {
      const exists = event.message && current.messages.some((item) => item.id === event.message.id);
      const messages = !event.message ? current.messages : exists ? current.messages.map((item) => (item.id === event.message.id ? event.message : item)) : [...current.messages, event.message];
      return { ...current, conversation: event.conversation, messages };
    });
    if (event.message?.direction === 'in') api.post(`/inbox/conversations/${id}/read`).catch(() => {});
  });

  const conversation = thread.conversation;
  const windowInfo = useMemo(() => (conversation ? windowState(conversation) : null), [conversation]);
  const block = useBlockAction((updated) => setThread((current) => ({ ...current, conversation: updated })));

  async function send(event) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    try {
      const message = await api.post(`/inbox/conversations/${id}/messages`, { text });
      setDraft('');
      setThread((current) => ({ ...current, messages: current.messages.some((item) => item.id === message.id) ? current.messages : [...current.messages, message] }));
      toast.success('Reply sent');
    } catch (error) {
      toast.error(error.message);
      load();
    } finally {
      setSending(false);
    }
  }

  async function update(body, message) {
    try {
      const updated = await api.patch(`/inbox/conversations/${id}`, body);
      setThread((current) => ({ ...current, conversation: updated }));
      toast.success(message);
    } catch (error) {
      toast.error(error.message);
    }
  }

  async function loadOlder() {
    const oldest = thread.messages[0];
    const data = oldest && await api.get(`/inbox/conversations/${id}`, { before: oldest.createdAt }).catch((error) => { toast.error(error.message); return null; });
    if (data) setThread((current) => ({ ...current, messages: [...data.messages, ...current.messages], hasMore: data.hasMore }));
  }

  if (thread.loading) return <Card className="p-5"><ListSkeleton rows={6} /></Card>;
  if (thread.error) return <ErrorState error={thread.error} onRetry={load} />;
  const paused = botPaused(conversation);
  const replyBlocked = conversation.blocked || windowInfo?.blocked;
  const autoCount = thread.messages.filter((item) => item.sender === 'bot').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" icon={ArrowLeft} onClick={onBack}>Back to list</Button>
        <div className="flex flex-wrap items-center gap-2">
          {!conversation.blocked && (
            <Button size="sm" variant={paused ? 'soft' : 'secondary'} icon={paused ? Play : Pause} onClick={() => update({ botPaused: !paused }, paused ? 'Auto-reply resumed' : 'Auto-reply paused for this customer')}>
              {paused ? 'Resume bot' : 'Pause bot'}
            </Button>
          )}
          <Button size="sm" variant="secondary" icon={conversation.status === 'open' ? Lock : LockOpen} onClick={() => update({ status: conversation.status === 'open' ? 'closed' : 'open' }, conversation.status === 'open' ? 'Conversation closed' : 'Conversation reopened')}>
            {conversation.status === 'open' ? 'Close' : 'Reopen'}
          </Button>
          <Button size="sm" variant={conversation.blocked ? 'soft' : 'danger-ghost'} icon={conversation.blocked ? ShieldCheck : Ban} onClick={() => block.request(conversation)}>
            {conversation.blocked ? 'Unblock' : 'Block'}
          </Button>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <Card className="flex h-[calc(100dvh-16rem)] min-h-[480px] flex-col overflow-hidden">
          <CardHeader
            icon={CHANNELS[channel].icon}
            title={displayName(conversation)}
            description={`${digits(thread.messages.length)} ${t('messages')} · ${digits(autoCount)} ${t('automatic replies')}`}
            actions={<IconButton icon={RefreshCw} label="Refresh" onClick={load} />}
          />
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-50/60 px-4 py-4">
            {thread.hasMore && <div className="text-center"><Button size="sm" variant="ghost" icon={Clock} onClick={loadOlder}>Load earlier messages</Button></div>}
            {!thread.messages.length && <EmptyState icon={Inbox} title="No messages" />}
            {thread.messages.map((message) => <MessageBubble key={message.id} message={message} channel={channel} />)}
            <div ref={bottom} />
          </div>
          <form onSubmit={send} className="border-t border-slate-100 p-3">
            {conversation.blocked && <p className="mb-2 flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700"><Ban size={14} className="mt-0.5 shrink-0" />{t('This customer is blocked. Unblock them to reply.')}</p>}
            {!conversation.blocked && windowInfo && <p className={`mb-2 flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${windowInfo.blocked ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-800'}`}><AlertTriangle size={14} className="mt-0.5 shrink-0" />{t(windowInfo.text)}</p>}
            {isEmail && <p className="mb-2 truncate text-xs text-slate-500">{t('Reply in thread')}: <span className="font-medium text-slate-700">{conversation.email?.subject || t('(no subject)')}</span></p>}
            <label htmlFor="manual-reply" className="mb-1.5 block text-[13px] font-semibold text-slate-700">{t('Manual reply')}</label>
            <div className="flex items-end gap-2">
              <textarea
                id="manual-reply"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && (isEmail ? (event.ctrlKey || event.metaKey) : !event.shiftKey)) send(event); }}
                rows={isEmail ? 4 : 2}
                maxLength={4000}
                disabled={replyBlocked}
                placeholder={t(isEmail ? 'Write a reply… (Ctrl+Enter to send)' : 'Write a reply… (Enter to send, Shift+Enter for a new line)')}
                className="min-h-10 flex-1 resize-none rounded-xl border border-slate-200 bg-surface px-3.5 py-2.5 text-sm outline-none focus:border-teal-500 focus:ring-4 focus:ring-teal-500/15 disabled:bg-slate-50"
              />
              <Button type="submit" icon={Send} busy={sending} busyLabel="Sending…" disabled={!draft.trim() || replyBlocked}>Send</Button>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">{t('Your reply goes to the customer on')} {CHANNELS[channel].label}. {t('It pauses the auto-reply for this customer for the handoff time set in Automation System.')}</p>
          </form>
        </Card>
        <Card className="h-fit"><CustomerPanel conversation={conversation} onCopy={(value) => navigator.clipboard?.writeText(value).then(() => toast.success('Copied'), () => {})} /></Card>
      </div>
      {block.modal}
    </div>
  );
}

/* ───────────── Page ───────────── */

export default function InboxPage({ channel }) {
  const { can } = useAuth();
  const meta = CHANNELS[channel];
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('c') ?? '';
  const open = (id) => setParams(id ? { c: id } : {});

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: 'Automation' }, { label: meta.label, to: selectedId ? `/automation/${channel}` : undefined }, ...(selectedId ? [{ label: 'Details' }] : [])]}
        title={meta.label}
        description={channel === 'gmail' ? 'Customer emails, automatic replies and manual replies.' : 'Customer messages, automatic replies and manual replies.'}
        actions={can('automation.manage') && <Link to={`/automation/system?tab=${channel}`} className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"><Settings2 size={16} /> {t('Auto-reply settings')}</Link>}
      />
      {selectedId
        ? <ConversationDetails key={selectedId} id={selectedId} channel={channel} onBack={() => open('')} />
        : <ConversationTable channel={channel} onOpen={open} />}
    </>
  );
}
