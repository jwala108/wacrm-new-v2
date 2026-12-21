'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  ArrowDown,
  ArrowUp,
  Loader2,
  Plus,
  RotateCw,
  Star,
  Trash2,
} from 'lucide-react';

import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { META_EVENTS } from '@/lib/capi/events';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { SettingsPanelHead } from './settings-panel-head';
import type { CapiEventLog, LeadStage, MetaEventName } from '@/types';

const SELECT_CLASS =
  'h-8 rounded-lg border border-border bg-muted px-2 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-60';

type EventRow = CapiEventLog & {
  contacts: { name: string | null; phone: string | null } | null;
};

/**
 * "Lead stages & Meta" settings: edit the stages contacts move through
 * and say which Meta Conversions API event each one sends, then connect
 * the dataset. Read-only for anyone below admin (RLS enforces it too).
 */
export function ConversionsPanel() {
  const t = useTranslations('LeadStages.settings');
  return (
    <section className="max-w-3xl animate-in fade-in-50 space-y-4 duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      <StagesCard />
      <MetaConfigCard />
      <RecentEventsCard />
    </section>
  );
}

// ------------------------------------------------------------
// Stages
// ------------------------------------------------------------
function StagesCard() {
  const t = useTranslations('LeadStages.settings');
  const { accountId, canEditSettings } = useAuth();
  const [stages, setStages] = useState<LeadStage[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [newEvent, setNewEvent] = useState<MetaEventName | ''>('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await createClient()
      .from('lead_stages')
      .select('*')
      .order('position');
    setStages((data as LeadStage[] | null) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function run(action: () => PromiseLike<{ error: unknown }>, fail: string) {
    setBusy(true);
    const { error } = await action();
    setBusy(false);
    if (error) {
      toast.error(fail);
      return false;
    }
    await load();
    return true;
  }

  async function addStage() {
    const name = newName.trim();
    if (!name || !accountId) return;
    const position = stages.reduce((m, s) => Math.max(m, s.position), -1) + 1;
    const ok = await run(
      () =>
        createClient()
          .from('lead_stages')
          .insert({
            account_id: accountId,
            name,
            position,
            meta_event: newEvent || null,
          }),
      t('addFailed')
    );
    if (ok) {
      setNewName('');
      setNewEvent('');
    }
  }

  const update = (id: string, patch: Partial<LeadStage>) =>
    run(
      () => createClient().from('lead_stages').update(patch).eq('id', id),
      t('saveFailed')
    );

  async function move(index: number, dir: -1 | 1) {
    const a = stages[index];
    const b = stages[index + dir];
    if (!a || !b) return;
    const supabase = createClient();
    await run(
      async () => {
        const r1 = await supabase
          .from('lead_stages')
          .update({ position: b.position })
          .eq('id', a.id);
        if (r1.error) return r1;
        return supabase
          .from('lead_stages')
          .update({ position: a.position })
          .eq('id', b.id);
      },
      t('saveFailed')
    );
  }

  async function makeDefault(stage: LeadStage) {
    const supabase = createClient();
    await run(
      async () => {
        // Partial unique index: clear the old default first.
        const clear = await supabase
          .from('lead_stages')
          .update({ is_default: false })
          .eq('is_default', true);
        if (clear.error) return clear;
        return supabase
          .from('lead_stages')
          .update({ is_default: true })
          .eq('id', stage.id);
      },
      t('saveFailed')
    );
  }

  async function remove(stage: LeadStage) {
    if (stage.is_default) return;
    if (!window.confirm(t('deleteConfirm', { name: stage.name }))) return;
    const fallback = stages.find((s) => s.is_default);
    const supabase = createClient();
    const ok = await run(
      async () => {
        // Don't strand contacts: move them to the default stage first.
        if (fallback) {
          const moved = await supabase
            .from('contacts')
            .update({ lead_stage_id: fallback.id })
            .eq('lead_stage_id', stage.id);
          if (moved.error) return moved;
        }
        return supabase.from('lead_stages').delete().eq('id', stage.id);
      },
      t('deleteFailed')
    );
    if (ok) toast.success(t('deleted'));
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-foreground">{t('stagesTitle')}</CardTitle>
        <CardDescription className="text-muted-foreground">
          {t('stagesDesc')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {loading ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : (
          <ul className="space-y-2">
            {stages.map((stage, i) => (
              <li
                key={stage.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-2"
              >
                <input
                  type="color"
                  aria-label={t('color')}
                  value={stage.color}
                  disabled={!canEditSettings || busy}
                  onChange={(e) => update(stage.id, { color: e.target.value })}
                  className="size-7 cursor-pointer rounded border border-border bg-transparent p-0.5 disabled:cursor-not-allowed"
                />
                <Input
                  aria-label={t('name')}
                  defaultValue={stage.name}
                  maxLength={60}
                  disabled={!canEditSettings || busy}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== stage.name) update(stage.id, { name: v });
                    else e.target.value = stage.name;
                  }}
                  className="h-8 w-40"
                />
                <select
                  aria-label={t('event')}
                  value={stage.meta_event ?? ''}
                  disabled={!canEditSettings || busy}
                  onChange={(e) =>
                    update(stage.id, {
                      meta_event: (e.target.value || null) as MetaEventName | null,
                    })
                  }
                  className={SELECT_CLASS}
                >
                  <option value="">{t('noEvent')}</option>
                  {META_EVENTS.map((ev) => (
                    <option key={ev} value={ev}>
                      {ev}
                    </option>
                  ))}
                </select>
                {stage.is_default ? (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">
                    {t('defaultBadge')}
                  </span>
                ) : null}
                {canEditSettings ? (
                  <div className="ml-auto flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('moveUp')}
                      disabled={busy || i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('moveDown')}
                      disabled={busy || i === stages.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('makeDefault')}
                      title={t('makeDefault')}
                      disabled={busy || stage.is_default}
                      onClick={() => makeDefault(stage)}
                    >
                      <Star className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('delete')}
                      disabled={busy || stage.is_default}
                      onClick={() => remove(stage)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {canEditSettings ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <Input
              aria-label={t('newStageName')}
              placeholder={t('newStagePlaceholder')}
              value={newName}
              maxLength={60}
              onChange={(e) => setNewName(e.target.value)}
              className="h-8 w-48"
            />
            <select
              aria-label={t('event')}
              value={newEvent}
              onChange={(e) => setNewEvent(e.target.value as MetaEventName | '')}
              className={SELECT_CLASS}
            >
              <option value="">{t('noEvent')}</option>
              {META_EVENTS.map((ev) => (
                <option key={ev} value={ev}>
                  {ev}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              onClick={addStage}
              disabled={busy || !newName.trim()}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="size-4" />
              {t('addStage')}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{t('adminOnly')}</p>
        )}
        <p className="text-xs text-muted-foreground">{t('junkHint')}</p>
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------
// Meta dataset settings
// ------------------------------------------------------------
function MetaConfigCard() {
  const t = useTranslations('LeadStages.settings');
  const { canEditSettings } = useAuth();
  const [datasetId, setDatasetId] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [testCode, setTestCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fetching, setFetching] = useState(false);

  useEffect(() => {
    if (!canEditSettings) {
      setLoading(false);
      return;
    }
    fetch('/api/capi/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => {
        if (c) {
          setDatasetId(c.dataset_id ?? '');
          setEnabled(Boolean(c.is_enabled));
          setTestCode(c.test_event_code ?? '');
        }
      })
      .finally(() => setLoading(false));
  }, [canEditSettings]);

  async function fetchDataset() {
    setFetching(true);
    try {
      const res = await fetch('/api/capi/dataset', { method: 'POST' });
      const json = (await res.json().catch(() => ({}))) as {
        dataset_id?: string;
        error?: string;
      };
      if (!res.ok || !json.dataset_id) {
        toast.error(json.error ?? t('fetchFailed'));
        return;
      }
      setDatasetId(json.dataset_id);
      toast.success(t('fetched'));
    } finally {
      setFetching(false);
    }
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch('/api/capi/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataset_id: datasetId,
          is_enabled: enabled,
          test_event_code: testCode,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? t('saveFailed'));
      toast.success(t('saved'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  if (!canEditSettings) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-foreground">{t('metaTitle')}</CardTitle>
        <CardDescription className="text-muted-foreground">
          {t('metaDesc')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : (
          <>
            <div className="grid gap-2">
              <Label className="text-muted-foreground">{t('datasetId')}</Label>
              <div className="flex gap-2">
                <Input
                  value={datasetId}
                  inputMode="numeric"
                  placeholder="1234567890123456"
                  onChange={(e) => setDatasetId(e.target.value)}
                  className="h-9 max-w-xs"
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={fetchDataset}
                  disabled={fetching}
                >
                  {fetching ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <RotateCw className="size-4" />
                  )}
                  {t('fetchFromMeta')}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t('datasetHint')}</p>
            </div>

            <div className="grid gap-2">
              <Label className="text-muted-foreground">{t('testCode')}</Label>
              <Input
                value={testCode}
                placeholder="TEST12345"
                onChange={(e) => setTestCode(e.target.value)}
                className="h-9 max-w-xs"
              />
              <p className="text-xs text-muted-foreground">{t('testCodeHint')}</p>
            </div>

            <div className="flex items-center gap-3">
              <Switch
                checked={enabled}
                onCheckedChange={setEnabled}
                aria-label={t('enable')}
              />
              <div>
                <p className="text-sm text-foreground">{t('enable')}</p>
                <p className="text-xs text-muted-foreground">{t('enableHint')}</p>
              </div>
            </div>

            <Button
              onClick={save}
              disabled={saving}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {saving ? t('saving') : t('save')}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------
// Recent events
// ------------------------------------------------------------
function RecentEventsCard() {
  const t = useTranslations('LeadStages.settings');
  const [rows, setRows] = useState<EventRow[] | null>(null);

  const load = useCallback(async () => {
    const { data } = await createClient()
      .from('capi_events_log')
      .select('*, contacts(name, phone)')
      .order('created_at', { ascending: false })
      .limit(15);
    setRows((data as unknown as EventRow[] | null) ?? []);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function retry(id: string) {
    const res = await fetch(`/api/capi/events/${id}/retry`, { method: 'POST' });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
    };
    if (res.ok && json.ok) toast.success(t('retryOk'));
    else toast.error(json.error ?? t('retryFailed'));
    load();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-foreground">{t('eventsTitle')}</CardTitle>
        <CardDescription className="text-muted-foreground">
          {t('eventsDesc')}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows === null ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('eventsEmpty')}</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="font-medium text-foreground">{r.event_name}</span>
                <span className="text-muted-foreground">
                  {r.contacts?.name || r.contacts?.phone || '—'}
                </span>
                <span
                  className={
                    r.status === 'sent'
                      ? 'text-emerald-600'
                      : r.status === 'failed'
                        ? 'text-destructive'
                        : 'text-muted-foreground'
                  }
                >
                  {t(`status.${r.status}`)}
                </span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {new Date(r.created_at).toLocaleString()}
                </span>
                {r.status === 'failed' ? (
                  <>
                    <p className="w-full break-words text-xs text-muted-foreground">
                      {r.error_message}
                    </p>
                    <Button size="sm" variant="outline" onClick={() => retry(r.id)}>
                      {t('retry')}
                    </Button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
