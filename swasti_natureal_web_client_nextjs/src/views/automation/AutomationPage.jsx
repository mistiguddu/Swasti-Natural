'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from '@/router';
import { api } from '../../api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { PageHeader } from '../../components/ui/Card.jsx';
import { ErrorState } from '../../components/ui/EmptyState.jsx';
import { FormSkeleton } from '../../components/ui/Skeleton.jsx';
import NotFoundPage from '../NotFoundPage.jsx';
import { CHANNELS } from './shared.jsx';
import SystemSettings from './SystemSettings.jsx';
import InboxPage from './InboxPage.jsx';

/** Automation System: every setting for every channel (automation.manage). */
function SystemPage() {
  const [state, setState] = useState({ loading: true, error: null, config: null });

  const load = useCallback(() => {
    setState((current) => ({ ...current, loading: true, error: null }));
    api.get('/automation')
      .then((config) => setState({ loading: false, error: null, config }))
      .catch((error) => setState({ loading: false, error, config: null }));
  }, []);
  useEffect(load, [load]);

  const onChannelSaved = (key, data) => setState((current) => ({ ...current, config: { ...current.config, channels: { ...current.config.channels, [key]: data } } }));

  return (
    <>
      <PageHeader breadcrumb={[{ label: 'Automation' }, { label: 'Automation System' }]} title="Automation System" description="Connections, webhooks, auto-reply messages, business hours, rules and handoff for every channel." />
      {state.loading && !state.config ? <FormSkeleton sections={3} /> : state.error ? <ErrorState error={state.error} onRetry={load} /> : (
        <SystemSettings config={state.config} onSaved={(config) => setState((current) => ({ ...current, config }))} onChannelSaved={onChannelSaved} />
      )}
    </>
  );
}

/** /automation/messenger|whatsapp|instagram|gmail → customer inbox (inbox.manage); /automation/system → settings. */
export default function AutomationPage() {
  const { channel } = useParams();
  const { can } = useAuth();
  if (channel === 'system') return can('automation.manage') ? <SystemPage /> : <NotFoundPage forbidden />;
  if (!CHANNELS[channel]) return <NotFoundPage />;
  return can('inbox.manage') ? <InboxPage key={channel} channel={channel} /> : <NotFoundPage forbidden />;
}
