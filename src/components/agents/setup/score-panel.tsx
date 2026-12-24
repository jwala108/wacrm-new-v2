'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { ReasonList, useRuleName } from '@/components/leads/lead-score';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  COUNTED_RULES,
  DEFAULT_RULES,
  DEFAULT_SETTINGS,
  MAX_RULES,
  MAX_RULE_TEXT,
  RULE_GROUPS,
  heatOf,
  readSettings,
  type ScoreReason,
  type ScoreRule,
  type ScoreSettings,
} from '@/lib/ai/lead-score';

import { Box, BoxHead, PanelFrame, api, errorText, type PanelProps } from './shared';

interface TestedLead {
  conversation_id: string;
  name: string;
  /** Null: the model gave no usable answer. */
  score: { points: number | null; reasons: ScoreReason[] } | null;
}

const newId = () => `own${crypto.randomUUID().slice(0, 8)}`;

/** The rules behind the lead score: the usual ones until the account changes them. */
export function ScorePanel({ data, canEdit, onBack, reload }: PanelProps) {
  const t = useTranslations('Agents.setup');
  const tHeat = useTranslations('LeadScore.heat');
  const nameOf = useRuleName();
  const [draft, setDraft] = useState<ScoreSettings>(data.score);
  const [words, setWords] = useState('');
  const [proposed, setProposed] = useState<Omit<ScoreRule, 'id' | 'group'>[] | null>(null);
  const [tested, setTested] = useState<TestedLead[] | null>(null);
  const [busy, setBusy] = useState<'save' | 'draft' | 'test' | null>(null);

  const rules = draft.rules ?? DEFAULT_RULES;
  const services = data.sections.filter((s) => s.kind === 'service' && s.is_active);
  const dirty = JSON.stringify(draft) !== JSON.stringify(data.score);
  const valid = readSettings(draft) !== null;
  const usual =
    JSON.stringify({ ...draft, enabled: true, goals: {} }) === JSON.stringify(DEFAULT_SETTINGS);

  const change = (part: Partial<ScoreSettings>) => setDraft((d) => ({ ...d, ...part }));
  const changeRule = (id: string, part: Partial<ScoreRule>) =>
    change({ rules: rules.map((r) => (r.id === id ? { ...r, ...part } : r)) });
  const add = (...more: Omit<ScoreRule, 'id' | 'group'>[]) =>
    change({
      rules: [...rules, ...more.map((r) => ({ ...r, id: newId(), group: 'own' as const }))].slice(0, MAX_RULES),
    });

  async function run(what: 'save' | 'draft' | 'test', work: () => Promise<void>, failed: string) {
    setBusy(what);
    try {
      await work();
    } catch (err) {
      toast.error(errorText(err, failed));
    } finally {
      setBusy(null);
    }
  }

  const save = () =>
    run(
      'save',
      async () => {
        await api('/api/ai/lead-score', 'PUT', draft);
        await reload();
        toast.success(t('saved'));
      },
      t('saveFailed'),
    );
  const turnIntoRules = () =>
    run(
      'draft',
      async () => {
        const { rules: found } = await api<{ rules: Omit<ScoreRule, 'id' | 'group'>[] }>(
          '/api/ai/lead-score/draft',
          'POST',
          { text: words },
        );
        setProposed(found.map((r) => ({ ...r, text: r.text })));
      },
      t('score.draftFailed'),
    );
  const test = () =>
    run(
      'test',
      async () => {
        const { leads } = await api<{ leads: TestedLead[] }>('/api/ai/lead-score/test', 'POST', draft);
        setTested(leads);
      },
      t('score.testFailed'),
    );

  const spin = (what: typeof busy) => busy === what && <Loader2 className="animate-spin" />;
  const number = (value: number, onChange: (v: number) => void, label: string, min: number, max: number) => (
    <Input
      type="number"
      min={min}
      max={max}
      value={Number.isNaN(value) ? '' : value}
      onChange={(e) => onChange(e.target.value === '' ? NaN : Math.round(Number(e.target.value)))}
      aria-label={label}
      disabled={!canEdit}
      className="w-20 shrink-0 text-right tabular-nums"
    />
  );

  return (
    <PanelFrame
      title={t('score.title')}
      description={t('score.description')}
      onBack={() => {
        if (!dirty || window.confirm(t('unsaved'))) onBack();
      }}
      canEdit={canEdit}
    >
      <Box className="flex items-center justify-between gap-3">
        <div>
          <p className="text-foreground font-semibold">{t('score.switch')}</p>
          <p className="text-muted-foreground mt-0.5">{t('score.switchHint')}</p>
        </div>
        <Switch
          checked={draft.enabled}
          onCheckedChange={(enabled) => change({ enabled })}
          disabled={!canEdit}
          aria-label={t('score.switch')}
        />
      </Box>

      {services.length > 0 && (
        <Box>
          <BoxHead title={t('score.goals')} hint={t('score.goalsHint')} />
          <div className="space-y-3">
            {services.map((s) => (
              <div key={s.id} className="grid items-center gap-1.5 sm:grid-cols-[10rem_1fr]">
                <Label htmlFor={`goal-${s.id}`} className="truncate">
                  {s.title}
                </Label>
                <Input
                  id={`goal-${s.id}`}
                  value={draft.goals[s.id] ?? ''}
                  maxLength={MAX_RULE_TEXT}
                  placeholder={t('score.goalUsual')}
                  disabled={!canEdit}
                  onChange={(e) => change({ goals: { ...draft.goals, [s.id]: e.target.value } })}
                />
              </div>
            ))}
          </div>
        </Box>
      )}

      <Box>
        <BoxHead title={t('score.rules')} hint={t('score.rulesHint')} />
        <div className="space-y-5">
          {RULE_GROUPS.map((group) => {
            const list = rules.filter((r) => r.group === group);
            if (list.length === 0 && group !== 'minus') return null;
            return (
              <section key={group}>
                <h4 className="text-muted-foreground mb-2 text-xs font-medium">{t(`score.groups.${group}`)}</h4>
                <ul className="space-y-2">
                  {list.map((r) => (
                    <li key={r.id} className="flex items-center gap-2">
                      {COUNTED_RULES.includes(r.id) ? (
                        <span className="min-w-0 flex-1 px-2.5">{nameOf(r)}</span>
                      ) : (
                        <Input
                          value={r.text ?? nameOf(r)}
                          maxLength={MAX_RULE_TEXT}
                          onChange={(e) => changeRule(r.id, { text: e.target.value })}
                          aria-label={t('score.ruleText')}
                          disabled={!canEdit}
                          className="min-w-0 flex-1"
                        />
                      )}
                      {r.zero ? (
                        <span className="text-muted-foreground w-20 shrink-0 text-right">{t('score.zero')}</span>
                      ) : (
                        number(
                          r.points,
                          (points) => changeRule(r.id, { points }),
                          t('score.pointsFor', { name: nameOf(r) }),
                          -100,
                          100,
                        )
                      )}
                      {canEdit && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t('score.removeRule', { name: nameOf(r) })}
                          onClick={() => change({ rules: rules.filter((x) => x.id !== r.id) })}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </li>
                  ))}
                  {group === 'minus' &&
                    draft.quiet.map((q, i) => (
                      <li key={i} className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 px-2.5">{t('score.quiet', { days: q.days })}</span>
                        {number(
                          -q.points,
                          (points) =>
                            change({
                              quiet: draft.quiet.map((x, j) => (j === i ? { ...x, points: Math.abs(points) } : x)),
                            }),
                          t('score.pointsFor', { name: t('score.quiet', { days: q.days }) }),
                          -100,
                          0,
                        )}
                        {canEdit && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t('score.removeRule', { name: t('score.quiet', { days: q.days }) })}
                            onClick={() => change({ quiet: draft.quiet.filter((_, j) => j !== i) })}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        )}
                      </li>
                    ))}
                </ul>
              </section>
            );
          })}
        </div>
        {canEdit && (
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => add({ text: '', points: 10 })} disabled={rules.length >= MAX_RULES}>
              <Plus /> {t('score.addRule')}
            </Button>
            <Button
              variant="ghost"
              disabled={usual}
              onClick={() => change({ ...DEFAULT_SETTINGS, enabled: draft.enabled, goals: draft.goals })}
            >
              {t('score.usual')}
            </Button>
          </div>
        )}
      </Box>

      {canEdit && (
        <Box>
          <BoxHead title={t('score.words')} hint={t('score.wordsHint')} />
          <Textarea
            value={words}
            rows={3}
            maxLength={2000}
            aria-label={t('score.words')}
            placeholder={t('score.wordsExample')}
            onChange={(e) => setWords(e.target.value)}
          />
          <Button className="mt-3" variant="outline" disabled={!words.trim() || busy !== null} onClick={turnIntoRules}>
            {spin('draft')} {t('score.toRules')}
          </Button>
          {proposed && (
            <div className="border-primary/60 mt-4 rounded-lg border p-3">
              <ReasonList
                reasons={proposed.map((r, i) => ({ id: String(i), text: r.text, points: r.points, quote: null }))}
              />
              <div className="mt-3 flex gap-2">
                <Button
                  onClick={() => {
                    add(...proposed);
                    setProposed(null);
                    setWords('');
                  }}
                >
                  {t('score.addThese')}
                </Button>
                <Button variant="outline" onClick={() => setProposed(null)}>
                  {t('cancel')}
                </Button>
              </div>
            </div>
          )}
        </Box>
      )}

      <Box>
        <BoxHead title={t('score.limits')} hint={t('score.limitsHint')} />
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          {(['hot', 'warm'] as const).map((k) => (
            <span key={k} className="flex items-center gap-2">
              {t('score.from', { heat: tHeat(k) })}
              {number(draft[k], (v) => change({ [k]: v }), t('score.from', { heat: tHeat(k) }), 1, 100)}
            </span>
          ))}
        </div>
      </Box>

      {canEdit && (
        <Box>
          <BoxHead title={t('score.test')} hint={t('score.testHint')} />
          <Button variant="outline" disabled={!valid || busy !== null} onClick={test}>
            {spin('test')} {t('score.testButton')}
          </Button>
          {tested?.length === 0 && <p className="text-muted-foreground mt-3">{t('score.noChats')}</p>}
          {tested && tested.length > 0 && (
            <ul className="mt-4 space-y-2">
              {tested.map((lead) => {
                const points = lead.score?.points ?? null;
                return (
                  <li key={lead.conversation_id}>
                    <details className="border-border rounded-lg border p-3">
                      <summary className="cursor-pointer">
                        <span className="font-medium">{lead.name}</span>{' '}
                        <span className="text-muted-foreground">
                          {!lead.score
                            ? t('score.noAnswer')
                            : points === null
                              ? t('score.nothingYet')
                              : `${points}/100, ${tHeat(heatOf(points, draft))}`}
                        </span>
                      </summary>
                      <div className="mt-3">
                        <ReasonList reasons={lead.score?.reasons ?? []} />
                      </div>
                    </details>
                  </li>
                );
              })}
            </ul>
          )}
        </Box>
      )}

      {canEdit && (
        <div className="flex items-center justify-end gap-3">
          <p className="text-muted-foreground text-sm">{valid ? t('score.fromNext') : t('score.invalid')}</p>
          <Button size="lg" disabled={!dirty || !valid || busy !== null} onClick={save}>
            {spin('save')} {t('saveChanges')}
          </Button>
        </div>
      )}
    </PanelFrame>
  );
}
