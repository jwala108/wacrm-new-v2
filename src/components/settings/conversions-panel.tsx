'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLocale } from 'next-intl';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  ArrowDown,
  ArrowUp,
  AlertTriangle,
  ExternalLink,
  FlaskConical,
  Loader2,
  Plus,
  RotateCw,
  Star,
  Trash2,
} from 'lucide-react';

import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { META_EVENTS } from '@/lib/capi/events';
import { eventHealthHint } from '@/lib/capi/health';
import { isStalePending } from '@/lib/capi/dispatch-rules';
import { isWithinClickWindow } from '@/lib/capi/events';
import { formatEventValue } from '@/lib/capi/status-label';
import {
  LEAD_STAGE_TEMPLATE_IDS,
  type LeadStageTemplateId,
} from '@/lib/capi/templates';
import type { ValueMode } from '@/lib/capi/dispatch';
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
import type { CapiEventLog, LeadStage, LeadStageKind, MetaEventName } from '@/types';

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
      <AdReportCard />
      <RecentEventsCard />
    </section>
  );
}

// ------------------------------------------------------------
// Stages
// ------------------------------------------------------------
interface StageDraft {
  meta_event: MetaEventName | null;
  meta_event_enabled: boolean;
  kind: LeadStageKind;
}

function draftFrom(stage: LeadStage): StageDraft {
  return {
    meta_event: stage.meta_event ?? null,
    meta_event_enabled: stage.meta_event_enabled !== false,
    kind: stage.kind ?? 'open',
  };
}

function StagesCard() {
  const t = useTranslations('LeadStages.settings');
  const { accountId, canEditSettings, isOwner } = useAuth();
  const [stages, setStages] = useState<LeadStage[]>([]);
  const [drafts, setDrafts] = useState<Record<string, StageDraft>>({});
  const [lastByStage, setLastByStage] = useState<Record<string, CapiEventLog>>({});
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [newEvent, setNewEvent] = useState<MetaEventName | ''>('');
  const [newKind, setNewKind] = useState<LeadStageKind>('open');
  const [busy, setBusy] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [template, setTemplate] = useState<LeadStageTemplateId>('general');

  const load = useCallback(async () => {
    const supabase = createClient();
    const [stagesRes, eventsRes] = await Promise.all([
      supabase.from('lead_stages').select('*').order('position'),
      supabase
        .from('capi_events_log')
        .select('*')
        .not('stage_id', 'is', null)
        .order('created_at', { ascending: false })
        .limit(200),
    ]);
    const rows = (stagesRes.data as LeadStage[] | null) ?? [];
    setStages(rows);
    setDrafts(Object.fromEntries(rows.map((s) => [s.id, draftFrom(s)])));
    const latest: Record<string, CapiEventLog> = {};
    for (const ev of (eventsRes.data as CapiEventLog[] | null) ?? []) {
      if (ev.stage_id && !latest[ev.stage_id]) latest[ev.stage_id] = ev;
    }
    setLastByStage(latest);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function applyTemplate() {
    if (!window.confirm(t('templateConfirm', { name: t(`templates.${template}`) }))) return;
    setBusy(true);
    try {
      const res = await fetch('/api/capi/stage-template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ template }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? t('templateFailed'));
      toast.success(t('templateApplied'));
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('templateFailed'));
    } finally {
      setBusy(false);
    }
  }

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
            meta_event_enabled: true,
            kind: newKind,
          }),
      t('addFailed')
    );
    if (ok) {
      setNewName('');
      setNewEvent('');
      setNewKind('open');
    }
  }

  const update = (id: string, patch: Partial<LeadStage>) =>
    run(
      () => createClient().from('lead_stages').update(patch).eq('id', id),
      t('saveFailed')
    );

  function setDraft(id: string, patch: Partial<StageDraft>) {
    setDrafts((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? draftFrom(stages.find((s) => s.id === id)!)), ...patch },
    }));
  }

  const dirtyStages = stages.filter((s) => {
    const d = drafts[s.id];
    if (!d) return false;
    const base = draftFrom(s);
    return (
      d.meta_event !== base.meta_event ||
      d.meta_event_enabled !== base.meta_event_enabled ||
      d.kind !== base.kind
    );
  });

  async function saveConfig() {
    if (dirtyStages.length === 0) return;
    setBusy(true);
    const supabase = createClient();
    const results = await Promise.all(
      dirtyStages.map((s) =>
        supabase
          .from('lead_stages')
          .update({
            meta_event: drafts[s.id].meta_event,
            meta_event_enabled: drafts[s.id].meta_event_enabled,
            kind: drafts[s.id].kind,
          })
          .eq('id', s.id)
      )
    );
    setBusy(false);
    const failed = results.find((r) => r.error);
    if (failed?.error) {
      toast.error(t('saveFailed'));
      return;
    }
    toast.success(t('configSaved'));
    await load();
  }

  async function testEvent(stage: LeadStage) {
    setTestingId(stage.id);
    try {
      const res = await fetch('/api/capi/test-event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage_id: stage.id }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        events_received?: number;
      };
      if (res.ok && json.ok) {
        toast.success(t('testSent', { event: stage.meta_event ?? '' }));
      } else {
        toast.error(json.error ?? t('testFailed'));
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('testFailed'));
    } finally {
      setTestingId(null);
    }
  }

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
            {stages.map((stage, i) => {
              const base = draftFrom(stage);
              const draft = drafts[stage.id] ?? base;
              const dirty =
                draft.meta_event !== base.meta_event ||
                draft.meta_event_enabled !== base.meta_event_enabled ||
                draft.kind !== base.kind;
              const last = lastByStage[stage.id];
              return (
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
                    aria-label={t('kind')}
                    value={draft.kind}
                    disabled={!canEditSettings || busy || stage.is_default}
                    onChange={(e) =>
                      setDraft(stage.id, { kind: e.target.value as LeadStageKind })
                    }
                    className={SELECT_CLASS}
                  >
                    <option value="open">{t('kindOpen')}</option>
                    <option value="closed">{t('kindClosed')}</option>
                  </select>
                  <select
                    aria-label={t('event')}
                    value={draft.meta_event ?? ''}
                    disabled={!canEditSettings || busy}
                    onChange={(e) =>
                      setDraft(stage.id, {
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
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Switch
                      checked={Boolean(draft.meta_event) && draft.meta_event_enabled}
                      disabled={!canEditSettings || busy || !draft.meta_event}
                      onCheckedChange={(v) =>
                        setDraft(stage.id, { meta_event_enabled: v })
                      }
                      aria-label={t('eventEnabled')}
                    />
                    {t('eventEnabled')}
                  </label>
                  {stage.is_default ? (
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">
                      {t('defaultBadge')}
                    </span>
                  ) : null}
                  {canEditSettings ? (
                    <div className="ml-auto flex items-center gap-1">
                      {draft.meta_event ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={t('testEvent')}
                          title={t('testEventHint')}
                          disabled={busy || dirty || testingId === stage.id}
                          onClick={() => testEvent(stage)}
                        >
                          {testingId === stage.id ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <FlaskConical className="size-4" />
                          )}
                        </Button>
                      ) : null}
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
                        disabled={
                          busy ||
                          stage.is_default ||
                          (drafts[stage.id]?.kind ?? stage.kind) === 'closed'
                        }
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
                  {last ? (
                    <p
                      className={`w-full text-xs ${
                        last.status === 'sent'
                          ? 'text-emerald-600'
                          : last.status === 'failed'
                            ? 'text-destructive'
                            : 'text-muted-foreground'
                      }`}
                      data-testid="stage-delivery-status"
                    >
                      {t('lastDelivery', {
                        event: last.event_name,
                        status: t(`status.${last.status}`),
                      })}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {canEditSettings ? (
          <>
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <Input
                aria-label={t('newStageName')}
                placeholder={t('newStagePlaceholder')}
                value={newName}
                maxLength={60}
                onChange={(e) => setNewName(e.target.value)}
                className="h-8 w-40"
              />
              <select
                aria-label={t('kind')}
                value={newKind}
                onChange={(e) => setNewKind(e.target.value as LeadStageKind)}
                className={SELECT_CLASS}
              >
                <option value="open">{t('kindOpen')}</option>
                <option value="closed">{t('kindClosed')}</option>
              </select>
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
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={saveConfig}
                disabled={busy || dirtyStages.length === 0}
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {t('saveConfig')}
              </Button>
              {dirtyStages.length > 0 ? (
                <span className="text-xs text-amber-600">{t('unsavedHint')}</span>
              ) : null}
            </div>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">{t('adminOnly')}</p>
        )}
        <p className="text-xs text-muted-foreground">{t('junkHint')}</p>
        {isOwner ? (
          <details className="border-t border-border pt-3">
            <summary className="w-fit cursor-pointer text-xs text-muted-foreground">
              {t('templateLabel')}
            </summary>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select
                aria-label={t('templateLabel')}
                value={template}
                disabled={busy}
                onChange={(e) => setTemplate(e.target.value as LeadStageTemplateId)}
                className={SELECT_CLASS}
              >
                {LEAD_STAGE_TEMPLATE_IDS.map((id) => (
                  <option key={id} value={id}>
                    {t(`templates.${id}`)}
                  </option>
                ))}
              </select>
              <Button variant="outline" size="sm" onClick={applyTemplate} disabled={busy}>
                {t('templateApply')}
              </Button>
            </div>
          </details>
        ) : null}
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
  const [valueMode, setValueMode] = useState<ValueMode>('auto');
  const [fixedValue, setFixedValue] = useState('');
  const [confirmBeforeSend, setConfirmBeforeSend] = useState(false);
  const [skipBackward, setSkipBackward] = useState(true);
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
          setValueMode(c.value_mode ?? 'auto');
          setFixedValue(c.fixed_value != null ? String(c.fixed_value) : '');
          setConfirmBeforeSend(Boolean(c.confirm_before_send));
          setSkipBackward(c.skip_backward_moves !== false);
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
          value_mode: valueMode,
          fixed_value: fixedValue.trim() === '' ? null : fixedValue.trim(),
          confirm_before_send: confirmBeforeSend,
          skip_backward_moves: skipBackward,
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

            <div className="grid gap-2">
              <Label className="text-muted-foreground">{t('valueMode')}</Label>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={t('valueMode')}
                  value={valueMode}
                  onChange={(e) => setValueMode(e.target.value as ValueMode)}
                  className={SELECT_CLASS}
                >
                  {(['auto', 'lead_value', 'deal', 'fixed'] as const).map((m) => (
                    <option key={m} value={m}>
                      {t(`valueModes.${m}`)}
                    </option>
                  ))}
                </select>
                {valueMode === 'fixed' ? (
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    inputMode="decimal"
                    aria-label={t('fixedValue')}
                    placeholder={t('fixedValue')}
                    value={fixedValue}
                    onChange={(e) => setFixedValue(e.target.value)}
                    className="h-9 max-w-40"
                  />
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">{t('valueModeHint')}</p>
            </div>

            <div className="flex items-center gap-3">
              <Switch
                checked={confirmBeforeSend}
                onCheckedChange={setConfirmBeforeSend}
                aria-label={t('confirmBeforeSend')}
              />
              <div>
                <p className="text-sm text-foreground">{t('confirmBeforeSend')}</p>
                <p className="text-xs text-muted-foreground">{t('confirmBeforeSendHint')}</p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <Switch
                checked={skipBackward}
                onCheckedChange={setSkipBackward}
                aria-label={t('skipBackward')}
              />
              <div>
                <p className="text-sm text-foreground">{t('skipBackward')}</p>
                <p className="text-xs text-muted-foreground">{t('skipBackwardHint')}</p>
              </div>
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
      .limit(20);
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
      <CardContent className="space-y-3">
        {rows && eventHealthHint(rows) ? (
          <p
            className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground"
            data-testid="capi-health-hint"
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
            {t(`health.${eventHealthHint(rows)}`)}
          </p>
        ) : null}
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
                {r.status === 'sent' &&
                !isWithinClickWindow(r.click_at, new Date(r.event_time)) ? (
                  <p className="w-full text-xs text-amber-600">{t('lateNote')}</p>
                ) : null}
                {r.status === 'failed' || isStalePending(r) ? (
                  <>
                    <p className="w-full break-words text-xs text-muted-foreground">
                      {r.status === 'failed' ? r.error_message : null}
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

// ------------------------------------------------------------
// Results by ad (migration 074)
// ------------------------------------------------------------
interface AdReportRow {
  ad_id: string;
  headline: string | null;
  source_url: string | null;
  leads: number;
  stage_counts: Record<string, number> | null;
  events_sent: number;
  events_failed: number;
  purchases: number;
  purchase_value: number;
  currency: string | null;
}

const REPORT_RANGES = ['7', '30', '90', 'all'] as const;
type ReportRange = (typeof REPORT_RANGES)[number];

function AdReportCard() {
  const t = useTranslations('LeadStages.settings');
  const locale = useLocale();
  const [range, setRange] = useState<ReportRange>('30');
  const [rows, setRows] = useState<AdReportRow[] | null>(null);
  const [stages, setStages] = useState<LeadStage[]>([]);

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    const since =
      range === 'all' ? null : new Date(Date.now() - Number(range) * 86_400_000).toISOString();
    Promise.all([
      supabase.rpc('ctwa_ad_report', { p_since: since, p_until: null }),
      supabase.from('lead_stages').select('*').order('position'),
    ]).then(([report, stageRes]) => {
      if (cancelled) return;
      setRows((report.data as AdReportRow[] | null) ?? []);
      setStages((stageRes.data as LeadStage[] | null) ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, [range]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-foreground">{t('reportTitle')}</CardTitle>
        <CardDescription className="text-muted-foreground">{t('reportDesc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <select
          aria-label={t('reportRange')}
          value={range}
          onChange={(e) => {
            setRows(null);
            setRange(e.target.value as ReportRange);
          }}
          className={SELECT_CLASS}
        >
          {REPORT_RANGES.map((r) => (
            <option key={r} value={r}>
              {t(`ranges.${r}`)}
            </option>
          ))}
        </select>

        {rows === null ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('reportEmpty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="ad-report">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">{t('reportAd')}</th>
                  <th className="py-2 pr-3 text-right font-medium">{t('reportLeads')}</th>
                  {stages.map((s) => (
                    <th key={s.id} className="py-2 pr-3 text-right font-medium">
                      <span className="inline-flex items-center gap-1">
                        <span className="size-2 rounded-full" style={{ backgroundColor: s.color }} />
                        {s.name}
                      </span>
                    </th>
                  ))}
                  <th className="py-2 pr-3 text-right font-medium">{t('reportSent')}</th>
                  <th className="py-2 pr-3 text-right font-medium">{t('reportFailed')}</th>
                  <th className="py-2 text-right font-medium">{t('reportPurchases')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const amount = formatEventValue(r.purchase_value, r.currency, locale);
                  return (
                    <tr key={r.ad_id} className="border-b border-border/60 last:border-0">
                      <td className="max-w-56 py-2 pr-3">
                        <p className="truncate font-medium text-foreground">
                          {r.headline || (r.ad_id === '(unknown)' ? t('reportUnknownAd') : r.ad_id)}
                        </p>
                        {r.ad_id !== '(unknown)' ? (
                          <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                            {r.ad_id}
                            {r.source_url ? (
                              <a
                                href={r.source_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={t('reportOpenAd')}
                                className="hover:text-foreground"
                              >
                                <ExternalLink className="size-3" />
                              </a>
                            ) : null}
                          </p>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{r.leads}</td>
                      {stages.map((s) => (
                        <td key={s.id} className="py-2 pr-3 text-right tabular-nums text-muted-foreground">
                          {r.stage_counts?.[s.id] ?? 0}
                        </td>
                      ))}
                      <td className="py-2 pr-3 text-right tabular-nums">{r.events_sent}</td>
                      <td
                        className={`py-2 pr-3 text-right tabular-nums ${r.events_failed ? 'text-destructive' : 'text-muted-foreground'}`}
                      >
                        {r.events_failed}
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {r.purchases}
                        {amount ? <span className="ml-1 text-xs text-muted-foreground">· {amount}</span> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
