'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { FlaskConical, Loader2, RotateCw } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { stageChoice } from '@/lib/capi/ad-events';
import type { ValueMode } from '@/lib/capi/dispatch';
import type { LeadStage } from '@/types';

const SELECT_CLASS =
  'h-9 rounded-lg border border-border bg-muted px-2 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-60';

export interface MetaConfig {
  dataset_id: string | null;
  is_enabled: boolean;
  test_event_code: string | null;
  value_mode: ValueMode | null;
  fixed_value: number | null;
  confirm_before_send: boolean;
  skip_backward_moves: boolean;
}

/** Where the events for Meta go, how they are sent, and a test of one. */
export function MetaForm({ config, stages, onSaved }: {
  config: MetaConfig | null;
  stages: LeadStage[];
  onSaved: (config: MetaConfig) => void;
}) {
  const t = useTranslations('LeadStages.settings');
  const [datasetId, setDatasetId] = useState(config?.dataset_id ?? '');
  const [enabled, setEnabled] = useState(Boolean(config?.is_enabled));
  const [testCode, setTestCode] = useState(config?.test_event_code ?? '');
  const [valueMode, setValueMode] = useState<ValueMode>(config?.value_mode ?? 'auto');
  const [fixedValue, setFixedValue] = useState(config?.fixed_value != null ? String(config.fixed_value) : '');
  const [confirmBeforeSend, setConfirmBeforeSend] = useState(Boolean(config?.confirm_before_send));
  const [skipBackward, setSkipBackward] = useState(config?.skip_backward_moves !== false);
  const [saving, setSaving] = useState(false);
  const [fetching, setFetching] = useState(false);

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
      const body = {
        dataset_id: datasetId.trim(),
        is_enabled: enabled,
        test_event_code: testCode.trim(),
        value_mode: valueMode,
        fixed_value: fixedValue.trim() === '' ? null : fixedValue.trim(),
        confirm_before_send: confirmBeforeSend,
        skip_backward_moves: skipBackward,
      };
      const res = await fetch('/api/capi/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? t('saveFailed'));
      onSaved({ ...body, fixed_value: body.fixed_value === null ? null : Number(body.fixed_value) });
      toast.success(t('saved'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div>
        <h3 className="font-semibold">{t('metaTitle')}</h3>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t('metaDesc')}</p>
      </div>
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
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor="usual-value" className="font-normal">
            {t(valueMode === 'fixed' ? 'fixedValue' : 'usualValue')}
          </Label>
          <Input
            id="usual-value"
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            value={fixedValue}
            onChange={(e) => setFixedValue(e.target.value)}
            className="h-9 max-w-40"
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {t(valueMode === 'fixed' ? 'valueModeHint' : 'usualValueHint')}
        </p>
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

      <Button onClick={save} disabled={saving}>
        {saving ? <Loader2 className="size-4 animate-spin" /> : null}
        {saving ? t('saving') : t('save')}
      </Button>
      <TestEvent stages={stages} />
    </section>
  );
}

function TestEvent({ stages }: { stages: LeadStage[] }) {
  const t = useTranslations('LeadStages.settings');
  const [picked, setPicked] = useState('');
  const [busy, setBusy] = useState(false);
  const tKind = useTranslations('AdEvents.kinds');
  const choices = (['ctwa', 'form', 'web'] as const).flatMap((kind) =>
    stages.flatMap((stage) => {
      const event = stageChoice(stage, kind);
      return event ? [{ key: `${stage.id}:${kind}`, stage, kind, event }] : [];
    }));
  const choice = choices.find((c) => c.key === picked) ?? choices[0];
  if (!choice) return null;

  async function send() {
    setBusy(true);
    const res = await fetch('/api/capi/test-event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage_id: choice.stage.id, kind: choice.kind }),
    }).catch(() => null);
    const json = ((await res?.json().catch(() => null)) ?? {}) as { ok?: boolean; error?: string };
    setBusy(false);
    if (res?.ok && json.ok) toast.success(t('testSent', { event: choice.event }));
    else toast.error(json.error ?? t('testFailed'));
  }

  return (
    <div className="space-y-2 border-t border-border pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={t('testEvent')} value={choice.key} onChange={(e) => setPicked(e.target.value)} className={`${SELECT_CLASS} max-w-full`}>
          {choices.map((c) => <option key={c.key} value={c.key}>{`${tKind(c.kind)}, ${c.stage.name}: ${c.event}`}</option>)}
        </select>
        <Button variant="outline" disabled={busy} onClick={() => void send()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />}
          {t('testEvent')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t('testEventHint')}</p>
    </div>
  );
}
