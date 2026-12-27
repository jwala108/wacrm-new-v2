'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ChevronRight, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { STAGE_MODES, type StageMode } from '@/lib/ai/stage-rules';
import { cn } from '@/lib/utils';

import {
  Box,
  BoxHead,
  PanelFrame,
  api,
  errorText,
  type PanelProps,
  type StageRow,
  type SuggestionRow,
} from './shared';

/** Which lead stage the agent may mark, and when. The stages themselves
 *  come from Settings, "Lead stages & Meta", and are only read here. */
export function StagesPanel({
  data,
  canEdit,
  canDecide,
  onBack,
  reload,
}: PanelProps & { canDecide: boolean }) {
  const t = useTranslations('Agents.setup');
  const { stages, pending, recent } = data.stages;
  const [editing, setEditing] = useState<string | null>(null);
  const [showRecent, setShowRecent] = useState(false);
  // True while the open rule has changes that are not saved.
  const [dirty, setDirty] = useState(false);
  const mayLeave = () => !dirty || window.confirm(t('unsaved'));

  return (
    <PanelFrame
      title={t('stages.title')}
      description={t('stages.description')}
      onBack={() => {
        if (mayLeave()) onBack();
      }}
      canEdit={canEdit}
    >
      {pending.length > 0 && (
        <Box tone="attention">
          <BoxHead title={t('stages.toCheck')} hint={t('stages.toCheckHint')} />
          <ul className="space-y-2">
            {pending.map((row) => (
              <SuggestionItem
                key={row.id}
                row={row}
                stages={stages}
                canDecide={canDecide}
                reload={reload}
              />
            ))}
          </ul>
        </Box>
      )}

      <Box>
        <BoxHead title={t('stages.yours')} hint={t('stages.yoursHint')} />
        <ul className="divide-border border-border divide-y rounded-lg border">
          {stages.map((stage) => (
            <li key={stage.id} className="p-3">
              {editing === stage.id ? (
                <RuleForm
                  stage={stage}
                  onClose={() =>
                    setEditing((id) => (id === stage.id ? null : id))
                  }
                  onDirty={setDirty}
                  reload={reload}
                />
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 basis-60">
                    <StageName stage={stage} showMode />
                    <p className="text-muted-foreground mt-1 break-words whitespace-pre-wrap">
                      {stage.is_default
                        ? t('stages.startsHere')
                        : stage.mode === 'manual'
                          ? t('stages.onlyYou')
                          : stage.rule ||
                            (!stage.sent_text && t('stages.noRule'))}
                    </p>
                    {stage.mode === 'automatic' && stage.sent_text && (
                      <p className="text-muted-foreground mt-1 break-all whitespace-pre-wrap">
                        {t('stages.sentShown', { text: stage.sent_text })}
                      </p>
                    )}
                  </div>
                  {!stage.is_default && canEdit && (
                    <Button
                      variant="outline"
                      aria-label={t('stages.setRuleFor', { name: stage.name })}
                      onClick={() => {
                        if (!mayLeave()) return;
                        setDirty(false);
                        setEditing(stage.id);
                      }}
                    >
                      {t('stages.setRule')}
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground mt-3">
          {t.rich('stages.settingsNote', {
            link: (chunks) => (
              <Link
                href="/settings?tab=stages"
                className="text-primary font-medium hover:underline"
              >
                {chunks}
              </Link>
            ),
          })}
        </p>
      </Box>

      <Box>
        <button
          type="button"
          aria-expanded={showRecent}
          onClick={() => setShowRecent((v) => !v)}
          className="text-foreground focus-visible:ring-ring flex w-full items-center gap-2 rounded text-left font-semibold focus-visible:ring-2 focus-visible:outline-none"
        >
          <ChevronRight
            className={cn(
              'h-4 w-4 transition-transform',
              showRecent && 'rotate-90'
            )}
          />
          {t('stages.recent')}
        </button>
        {showRecent &&
          (recent.length === 0 ? (
            <p className="text-muted-foreground mt-3">{t('stages.noRecent')}</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {recent.map((row) => (
                <SuggestionItem
                  key={row.id}
                  row={row}
                  stages={stages}
                  canDecide={canDecide}
                  reload={reload}
                />
              ))}
            </ul>
          ))}
      </Box>
    </PanelFrame>
  );
}

function StageName({
  stage,
  showMode,
}: {
  stage: StageRow;
  showMode?: boolean;
}) {
  const t = useTranslations('Agents.setup');
  return (
    <p className="text-foreground flex flex-wrap items-center gap-2 font-semibold">
      <span
        aria-hidden
        className="h-3 w-3 shrink-0 rounded-full"
        style={{ backgroundColor: stage.color }}
      />
      <span className="break-words">{stage.name}</span>
      {showMode && !stage.is_default && (
        <Badge variant="secondary">{t(`stages.mode.${stage.mode}`)}</Badge>
      )}
      {stage.meta_event && (
        <Badge
          variant="outline"
          className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
        >
          {t('stages.tellsMeta', { event: stage.meta_event })}
        </Badge>
      )}
    </p>
  );
}

function RuleForm({
  stage,
  onClose,
  onDirty,
  reload,
}: {
  stage: StageRow;
  onClose: () => void;
  onDirty: (dirty: boolean) => void;
  reload: () => Promise<void>;
}) {
  const t = useTranslations('Agents.setup');
  const [mode, setMode] = useState<StageMode>(stage.mode);
  const [rule, setRule] = useState(stage.rule);
  const [sentText, setSentText] = useState(stage.sent_text);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    onDirty(
      mode !== stage.mode ||
        rule.trim() !== stage.rule.trim() ||
        sentText.trim() !== stage.sent_text.trim()
    );
    return () => onDirty(false);
  }, [mode, rule, sentText, stage.mode, stage.rule, stage.sent_text, onDirty]);
  const needsRule =
    mode !== 'manual' &&
    !rule.trim() &&
    !(mode === 'automatic' && sentText.trim());

  const save = async () => {
    setSaving(true);
    try {
      await api('/api/ai/lead-stages', 'PUT', {
        stage_id: stage.id,
        mode,
        rule,
        sent_text: sentText,
      });
      await reload();
      toast.success(t('saved'));
      onClose();
    } catch (err) {
      toast.error(errorText(err, t('saveFailed')));
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <StageName stage={stage} />
      <div className="space-y-1.5">
        <Label htmlFor={`mode-${stage.id}`}>{t('stages.whoMarks')}</Label>
        <Select
          value={mode}
          onValueChange={(v) => v && setMode(v as StageMode)}
        >
          <SelectTrigger id={`mode-${stage.id}`} className="w-full sm:w-72">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STAGE_MODES.map((m) => (
              <SelectItem key={m} value={m}>
                {t(`stages.mode.${m}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {mode === 'automatic' && (
        <div className="space-y-1.5">
          <Label htmlFor={`sent-${stage.id}`}>{t('stages.sent')}</Label>
          <Textarea
            id={`sent-${stage.id}`}
            value={sentText}
            rows={2}
            maxLength={1000}
            onChange={(e) => setSentText(e.target.value)}
            placeholder="https://"
            aria-describedby={`sent-hint-${stage.id}`}
          />
          <p id={`sent-hint-${stage.id}`} className="text-muted-foreground">
            {t('stages.sentHint')}
          </p>
        </div>
      )}
      {mode !== 'manual' && (
        <div className="space-y-1.5">
          <Label htmlFor={`rule-${stage.id}`}>{t('stages.when')}</Label>
          <Textarea
            id={`rule-${stage.id}`}
            value={rule}
            rows={4}
            className="min-h-24"
            maxLength={4000}
            onChange={(e) => setRule(e.target.value)}
            placeholder={t('stages.whenHint')}
          />
          {needsRule && (
            <p className="text-muted-foreground">{t('stages.needRule')}</p>
          )}
          {mode === 'automatic' && stage.meta_event && !needsRule && (
            <p className="text-amber-700 dark:text-amber-300">
              {t('stages.metaWarning')}
            </p>
          )}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="lg" onClick={onClose} disabled={saving}>
          {t('cancel')}
        </Button>
        <Button size="lg" onClick={save} disabled={saving || needsRule}>
          {saving && <Loader2 className="animate-spin" />} {t('saveChanges')}
        </Button>
      </div>
    </div>
  );
}

/** One lead the agent moved or wants to move. */
export function SuggestionItem({
  row,
  stages,
  canDecide,
  reload,
}: {
  row: SuggestionRow;
  stages: StageRow[];
  canDecide: boolean;
  reload: () => Promise<void>;
}) {
  const t = useTranslations('Agents.setup');
  const [busy, setBusy] = useState(false);
  const stage = stages.find((s) => s.id === row.stage_id);
  const before = stages.find((s) => s.id === row.previous_stage_id);
  if (!stage) return null;
  const who = row.contact?.name || row.contact?.phone || t('stages.unknown');

  const act = async (action: 'accept' | 'ignore' | 'undo') => {
    setBusy(true);
    try {
      await api(`/api/ai/lead-stages/suggestions/${row.id}`, 'POST', {
        action,
      });
    } catch (err) {
      toast.error(errorText(err, t('saveFailed')));
    }
    // Also after a refusal: the lead or the list changed under us.
    await reload();
    setBusy(false);
  };

  return (
    <li className="border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
      <div className="min-w-0 flex-1 basis-60">
        <p className="text-foreground flex flex-wrap items-center gap-2 font-medium">
          {row.conversation_id ? (
            <Link
              href={`/inbox?c=${row.conversation_id}`}
              className="break-words hover:underline"
            >
              {who}
            </Link>
          ) : (
            <span className="break-words">{who}</span>
          )}
          <span className="text-muted-foreground font-normal">
            {before
              ? t('stages.move', { from: before.name, to: stage.name })
              : stage.name}
          </span>
        </p>
        <p className="text-muted-foreground mt-0.5 break-words">
          {row.quotes.length > 0
            ? row.quotes.map((q) => `“${q}”`).join(', ')
            : t('stages.bySent')}
        </p>
        {row.status === 'pending' && stage.meta_event && (
          <p className="text-muted-foreground mt-0.5 text-xs">
            {t('stages.acceptTells', { event: stage.meta_event })}
          </p>
        )}
      </div>
      {row.status === 'pending' ? (
        canDecide && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="lg"
              disabled={busy}
              onClick={() => void act('ignore')}
            >
              {t('stages.ignore')}
            </Button>
            <Button
              size="lg"
              disabled={busy}
              onClick={() => void act('accept')}
            >
              {t('stages.accept')}
            </Button>
          </div>
        )
      ) : row.status === 'undone' ? (
        <span className="text-muted-foreground">{t('stages.undone')}</span>
      ) : (
        canDecide &&
        before && (
          <Button
            variant="outline"
            size="lg"
            disabled={busy}
            onClick={() => void act('undo')}
          >
            {t('undo')}
          </Button>
        )
      )}
    </li>
  );
}
