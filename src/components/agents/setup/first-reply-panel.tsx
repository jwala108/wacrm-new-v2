'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ChevronRight, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';

import { clockText, dayName, MONDAY_FIRST } from '@/components/drip/campaign-rules';
import { Chip, Hint, Pick } from '@/components/drip/parts';
import { BlankFields, TemplatePick, TemplateWarning } from '@/components/drip/template-message';
import { useFollowUpSetup, type FollowUpSetup } from '@/components/drip/use-follow-up-setup';
import { TemplatePreview } from '@/components/templates/template-preview';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import { useFeature } from '@/hooks/use-view';
import { emptyBlanks, findTemplate, templateProblem, variableValue } from '@/lib/drip/message';
import { minutesOf, planFirstReply } from '@/lib/first-reply/plan';
import {
  FIRST_REPLY_KINDS,
  MAX_BODY,
  MAX_BUTTON,
  MAX_HINT,
  MAX_WAIT_MINUTES,
  withName,
  type FirstReply,
} from '@/lib/first-reply/types';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

import { Box, PanelFrame } from './shared';

type Draft = Omit<FirstReply, 'id' | 'account_id' | 'problem'> & { id: string | null };

const DAY = 1440;

/** 240 is "4 hours", 45 is "45 minutes". */
const inUnits = (minutes: number) =>
  minutes >= 60 && minutes % 60 === 0
    ? { count: minutes / 60, unit: 'hours' as const }
    : { count: minutes, unit: 'minutes' as const };

/** One message by itself when a customer goes quiet, a campaign per lead stage. */
export function FirstReplyPanel({ onBack, onConnect }: { onBack: () => void; onConnect: () => void }) {
  const t = useTranslations('Agents.setup.firstReply');
  const tSetup = useTranslations('Agents.setup');
  const locale = useLocale();
  const { accountId, canEditSettings: canEdit } = useAuth();
  const { setup, failed: setupFailed, reload: reloadSetup } = useFollowUpSetup();
  const [rows, setRows] = useState<FirstReply[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accountId) return;
    const { data, error } = await createClient().from('first_replies').select('*').eq('account_id', accountId);
    setFailed(Boolean(error));
    if (!error) setRows(data as FirstReply[]);
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (!setup || !rows) {
    return (
      <PanelFrame title={t('title')} description={t('description')} onBack={onBack} canEdit>
        {failed || setupFailed ? (
          <div className="text-muted-foreground flex flex-col items-center gap-3 py-16 text-sm">
            {tSetup('loadFailed')}
            <Button
              variant="outline"
              onClick={() => {
                void load();
                void reloadSetup();
              }}
            >
              {tSetup('tryAgain')}
            </Button>
          </div>
        ) : (
          <div className="text-muted-foreground flex items-center justify-center py-16 text-sm">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {tSetup('loading')}
          </div>
        )}
      </PanelFrame>
    );
  }

  const free = setup.stages.filter((s) => !rows.some((r) => r.stage_id === s.id));
  if (draft) {
    return (
      <Editor
        key={draft.id ?? 'new'}
        start={draft}
        setup={setup}
        stages={setup.stages.filter((s) => s.id === draft.stage_id || free.includes(s))}
        canEdit={canEdit}
        onConnect={onConnect}
        onClose={(changed) => {
          setDraft(null);
          if (changed) void load();
        }}
      />
    );
  }

  const flip = async (row: FirstReply, on: boolean) => {
    setBusy(row.id);
    const { data, error } = await createClient().from('first_replies').update({ is_on: on }).eq('id', row.id).select('id');
    if (error || !data.length) toast.error(row.kind === 'template' && on ? t('needTemplate') : tSetup('saveFailed'));
    await load();
    setBusy(null);
  };

  const add = () =>
    setDraft({
      id: null,
      stage_id: free[0].id,
      is_on: false,
      wait_minutes: 240,
      send_days: setup.hours.send_days,
      send_from: setup.hours.from,
      send_to: setup.hours.to,
      timezone: setup.hours.timezone,
      kind: 'text',
      body: '',
      buttons: [],
      hint: '',
      template: null,
    });

  return (
    <PanelFrame title={t('title')} description={t('description')} onBack={onBack} canEdit={canEdit}>
      <Box>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-foreground text-base font-semibold">{t('campaigns')}</h3>
          {canEdit && (
            <Button size="lg" onClick={add} disabled={free.length === 0}>
              <Plus /> {t('add')}
            </Button>
          )}
        </div>
        {rows.length === 0 ? (
          <p className="text-muted-foreground py-6 text-center">{t('none')}</p>
        ) : (
          <ul className="divide-border border-border divide-y rounded-lg border">
            {setup.stages.map((stage) => {
              const row = rows.find((r) => r.stage_id === stage.id);
              if (!row) return null;
              return (
                <li key={row.id} className="flex items-center gap-3 p-3.5">
                  <button
                    type="button"
                    onClick={() => setDraft(row)}
                    className="focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-3 rounded text-left focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="text-foreground block font-semibold">{stage.name}</span>
                      <span className="text-muted-foreground block">
                        {t('summary', {
                          ...inUnits(row.wait_minutes),
                          from: clockText(row.send_from, locale),
                          to: clockText(row.send_to, locale),
                        })}
                      </span>
                      {row.is_on && row.problem && (
                        <span className="block text-amber-700 dark:text-amber-300">{t('problem', { reason: row.problem })}</span>
                      )}
                    </span>
                    <ChevronRight className="text-muted-foreground h-4 w-4 shrink-0" />
                  </button>
                  <Switch
                    checked={row.is_on}
                    disabled={!canEdit || busy === row.id}
                    aria-label={t('switchLabel', { stage: stage.name })}
                    onCheckedChange={(on) => void flip(row, on)}
                  />
                </li>
              );
            })}
          </ul>
        )}
        {rows.length > 0 && free.length === 0 && <p className="text-muted-foreground mt-3">{t('allUsed')}</p>}
      </Box>
    </PanelFrame>
  );
}

function Editor({
  start,
  setup,
  stages,
  canEdit,
  onConnect,
  onClose,
}: {
  start: Draft;
  setup: FollowUpSetup;
  stages: FollowUpSetup['stages'];
  canEdit: boolean;
  onConnect: () => void;
  onClose: (changed: boolean) => void;
}) {
  const t = useTranslations('Agents.setup.firstReply');
  const tSetup = useTranslations('Agents.setup');
  const locale = useLocale();
  const { accountId } = useAuth();
  const canUseAi = useFeature('ai_replies');
  const [draft, setDraft] = useState(start);
  const [wait, setWait] = useState(() => {
    const { count, unit } = inUnits(start.wait_minutes);
    return { count: String(count), unit: unit as 'hours' | 'minutes' };
  });
  const [buttons, setButtons] = useState([0, 1, 2].map((i) => start.buttons[i] ?? ''));
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aiReady, setAiReady] = useState(true);
  const change = (part: Partial<Draft>) => setDraft((d) => ({ ...d, ...part }));

  useEffect(() => {
    if (!accountId || !canUseAi) return;
    void createClient()
      .from('ai_configs')
      .select('is_active')
      .eq('account_id', accountId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!error) setAiReady(Boolean(data?.is_active));
      });
  }, [accountId, canUseAi]);

  const stage = setup.stages.find((s) => s.id === draft.stage_id)?.name ?? '';
  const minutes = Number(wait.count) * (wait.unit === 'hours' ? 60 : 1);
  const from = draft.send_from.slice(0, 5);
  const to = draft.send_to.slice(0, 5);
  const words = buttons.map((b) => b.trim()).filter(Boolean);
  const template = findTemplate(setup.templates, draft.template);

  const timing = !(Number.isInteger(minutes) && minutes > 0)
    ? t('wrong.wait')
    : minutes > MAX_WAIT_MINUTES
      ? t('wrong.tooLong')
      : !from || !to || from >= to
        ? t('wrong.hours')
        : draft.send_days.length === 0
          ? t('wrong.days')
          : null;
  const message =
    draft.kind === 'text'
      ? !draft.body.trim()
        ? t('wrong.empty')
        : new Set(words.map((b) => b.toLowerCase())).size < words.length
          ? t('wrong.buttons')
          : null
      : draft.kind === 'template' && (!template || !draft.template || templateProblem(template) || emptyBlanks(template, draft.template).length > 0)
        ? t('wrong.template')
        : draft.kind === 'ai' && !aiReady
          ? t('wrong.ai')
          : null;

  const saved = { ...draft, wait_minutes: minutes, buttons: words };
  const dirty = JSON.stringify(saved) !== JSON.stringify(start);

  // Monday at noon and at five: one that fits the day, one that often does not.
  const goes = (clock: number) => {
    const at = planFirstReply({ wait: minutes, days: draft.send_days, from: minutesOf(from), to: minutesOf(to) }, DAY + clock);
    if (at === null) return { when: 'never', at: '' };
    const time = `${String(Math.floor((at % DAY) / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`;
    return { when: at < 2 * DAY ? 'same' : 'next', at: clockText(time, locale) };
  };
  const [noon, five] = timing ? [null, null] : [goes(720), goes(1020)];

  const save = async () => {
    const wrong = timing ?? message;
    if (wrong) {
      toast.error(wrong);
      return;
    }
    setSaving(true);
    const row = {
      stage_id: draft.stage_id,
      is_on: draft.is_on,
      wait_minutes: minutes,
      send_days: draft.send_days,
      send_from: from,
      send_to: to,
      timezone: draft.timezone,
      kind: draft.kind,
      body: draft.body.trim(),
      buttons: words,
      hint: draft.hint.trim(),
      template: draft.template,
    };
    const table = createClient().from('first_replies');
    const { data, error } = await (draft.id
      ? table.update(row).eq('id', draft.id).select('id')
      : table.insert({ ...row, account_id: accountId }).select('id'));
    setSaving(false);
    if (error || !data.length) {
      console.error('[first reply] not saved:', error?.message);
      toast.error(tSetup('saveFailed'));
      return;
    }
    toast.success(draft.is_on ? t('savedOn') : t('savedOff'));
    onClose(true);
  };

  const remove = async () => {
    if (!window.confirm(t('removeAsk', { stage }))) return;
    setSaving(true);
    const { error } = await createClient().from('first_replies').delete().eq('id', draft.id!);
    setSaving(false);
    if (error) toast.error(tSetup('saveFailed'));
    else onClose(true);
  };

  const close = () => {
    if (!dirty || !canEdit || window.confirm(tSetup('unsaved'))) onClose(false);
  };

  const example = { name: t('sampleName'), phone: '', email: undefined, company: undefined };
  const preview =
    draft.kind === 'template'
      ? template && draft.template
        ? {
            ...template,
            // Null in the database when there are none.
            buttons: template.buttons ?? undefined,
            body_text: Object.entries(draft.template.variables).reduce(
              (text, [key, variable]) => text.replaceAll(`{{${key}}}`, () => variableValue(variable, { contact: example }) || '…'),
              template.body_text,
            ),
          }
        : { body_text: '' }
      : draft.kind === 'ai'
        ? { body_text: t('aiExample') }
        : {
            body_text: withName(draft.body, example.name),
            buttons: words.map((text) => ({ type: 'QUICK_REPLY' as const, text })),
          };

  return (
    <PanelFrame
      title={stage}
      description={t('description')}
      backLabel={t('title')}
      onBack={close}
      canEdit={canEdit}
      aside={
        <>
          <Badge
            variant="outline"
            className={cn(draft.is_on && 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400')}
          >
            {draft.is_on ? t('on') : t('off')}
          </Badge>
          <Switch
            checked={draft.is_on}
            disabled={!canEdit}
            aria-label={t('switchLabel', { stage })}
            onCheckedChange={(on) => change({ is_on: on })}
          />
        </>
      }
    >
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Box className="space-y-6">
          <div className="space-y-1.5">
            <Label htmlFor="first-stage">{t('stage')}</Label>
            <Pick
              id="first-stage"
              className="w-full"
              value={draft.stage_id}
              disabled={!canEdit}
              onChange={(e) => change({ stage_id: e.target.value })}
            >
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Pick>
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-medium">{t('sendIt')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="number"
                min={1}
                className="w-20"
                aria-label={t('waitLabel')}
                value={wait.count}
                disabled={!canEdit}
                onChange={(e) => setWait({ ...wait, count: e.target.value })}
              />
              <Pick
                aria-label={t('unitLabel')}
                value={wait.unit}
                disabled={!canEdit}
                onChange={(e) => setWait({ ...wait, unit: e.target.value as typeof wait.unit })}
              >
                <option value="minutes">{t('minutes')}</option>
                <option value="hours">{t('hours')}</option>
              </Pick>
              <span>{t('afterLast')}</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-medium">{t('between')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="time"
                className="w-32"
                aria-label={t('from')}
                value={from}
                disabled={!canEdit}
                onChange={(e) => change({ send_from: e.target.value })}
              />
              <span>{t('and')}</span>
              <Input
                type="time"
                className="w-32"
                aria-label={t('to')}
                value={to}
                disabled={!canEdit}
                onChange={(e) => change({ send_to: e.target.value })}
              />
            </div>
            <p
              role="status"
              className={cn(
                'mt-3 rounded-lg px-3 py-2.5 font-medium',
                timing
                  ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
              )}
            >
              {timing ??
                t('example', {
                  noon: clockText('12:00', locale),
                  five: clockText('17:00', locale),
                  first: noon!.when,
                  firstAt: noon!.at,
                  second: five!.when,
                  secondAt: five!.at,
                })}
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">{t('message')}</p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('message')}>
                {FIRST_REPLY_KINDS.filter((kind) => kind !== 'ai' || canUseAi || draft.kind === 'ai').map((kind) => (
                  <Chip key={kind} pressed={draft.kind === kind} disabled={!canEdit} onClick={() => change({ kind })}>
                    {t(`kind.${kind}`)}
                  </Chip>
                ))}
              </div>
            </div>
            {draft.kind === 'text' && (
              <>
                <Textarea
                  aria-label={t('message')}
                  rows={4}
                  maxLength={MAX_BODY}
                  placeholder={t('placeholder')}
                  value={draft.body}
                  disabled={!canEdit}
                  onChange={(e) => change({ body: e.target.value })}
                />
                <p className="text-muted-foreground text-xs">{t('nameHint', { name: '{name}' })}</p>
              </>
            )}
            {draft.kind === 'ai' && (
              <>
                <Textarea
                  aria-label={t('hintLabel')}
                  rows={3}
                  maxLength={MAX_HINT}
                  placeholder={t('hintPlaceholder')}
                  value={draft.hint}
                  disabled={!canEdit}
                  onChange={(e) => change({ hint: e.target.value })}
                />
                <p className="text-muted-foreground text-xs">{t('aiHint')}</p>
                {!aiReady && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Hint>{t('wrong.ai')}</Hint>
                    <Button variant="outline" onClick={onConnect}>
                      {t('connect')}
                    </Button>
                  </div>
                )}
              </>
            )}
            {draft.kind === 'template' && (
              <>
                <TemplatePick
                  aria-label={t('kind.template')}
                  className="w-full"
                  templates={setup.templates}
                  message={draft.template}
                  disabled={!canEdit}
                  onChange={(next) => change({ template: next })}
                />
                {template && draft.template && (
                  <BlankFields
                    template={template}
                    message={draft.template}
                    customFields={setup.customFields}
                    disabled={!canEdit}
                    onChange={(next) => change({ template: next })}
                  />
                )}
                <TemplateWarning templates={setup.templates} message={draft.template} />
                <p className="text-muted-foreground text-xs">{t('templateHint')}</p>
              </>
            )}
          </div>

          <div>
            <Button variant="link" className="px-0" aria-expanded={more} onClick={() => setMore(!more)}>
              {more ? t('less') : t('more')}
            </Button>
            {more && (
              <div className="mt-3 space-y-6">
                <div className="space-y-1.5">
                  <p className="text-sm font-medium">{t('days')}</p>
                  <div className="flex flex-wrap gap-2">
                    {MONDAY_FIRST.map((day) => {
                      const picked = draft.send_days.includes(day);
                      return (
                        <Chip
                          key={day}
                          pressed={picked}
                          disabled={!canEdit}
                          onClick={() =>
                            change({
                              send_days: picked ? draft.send_days.filter((d) => d !== day) : [...draft.send_days, day].sort(),
                            })
                          }
                        >
                          {dayName(day, locale)}
                        </Chip>
                      );
                    })}
                  </div>
                </div>
                {draft.kind === 'text' && (
                  <div className="space-y-1.5">
                    <p className="text-sm font-medium">{t('buttons')}</p>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {buttons.map((text, i) => (
                        <Input
                          key={i}
                          aria-label={t('button', { number: i + 1 })}
                          placeholder={t('button', { number: i + 1 })}
                          maxLength={MAX_BUTTON}
                          value={text}
                          disabled={!canEdit}
                          onChange={(e) => setButtons(buttons.map((b, k) => (k === i ? e.target.value : b)))}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </Box>

        <Box className="space-y-3">
          <h3 className="text-foreground text-base font-semibold">{t('preview')}</h3>
          <TemplatePreview template={preview as Parameters<typeof TemplatePreview>[0]['template']} />
          <p className="text-muted-foreground text-xs">{draft.kind === 'ai' ? t('aiPreview') : t('rule')}</p>
        </Box>
      </div>

      {canEdit && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {draft.id && (
            <Button variant="ghost" size="lg" className="text-destructive mr-auto" disabled={saving} onClick={() => void remove()}>
              {t('remove')}
            </Button>
          )}
          <Button variant="outline" size="lg" disabled={saving} onClick={close}>
            {t('cancel')}
          </Button>
          <Button size="lg" disabled={saving || (!dirty && draft.id !== null)} onClick={() => void save()}>
            {saving && <Loader2 className="animate-spin" />} {t('save')}
          </Button>
        </div>
      )}
    </PanelFrame>
  );
}
