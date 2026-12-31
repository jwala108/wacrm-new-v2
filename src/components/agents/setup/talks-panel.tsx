'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Segments } from '@/components/ui/segments';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  READY_MADE_INSTRUCTIONS,
  effectiveInstructions,
  storedOrNull,
} from '@/lib/ai/instructions';

import { DraftBar } from './draft-bar';
import { Box, PanelFrame, api, errorText, isAgentOn, type PanelProps } from './shared';

/** One editable text for how the agent sells, filled in from the start. */
export function TalksPanel({
  data,
  canEdit,
  onBack,
  reload,
  onTest,
  onExam,
}: PanelProps & { onTest?: () => void }) {
  const t = useTranslations('Agents.setup');
  const live = effectiveInstructions(data.config.system_prompt);
  const { draft } = data.config;
  const waits = Boolean(draft && 'prompt' in draft);
  const stored = waits ? effectiveInstructions(draft!.prompt) : live;
  // While the agent answers customers, a save is a draft.
  const toDraft = data.config.has_draft || isAgentOn(data.config);
  const [seeLive, setSeeLive] = useState(false);
  const [text, setText] = useState(stored);
  const [saving, setSaving] = useState(false);
  const changed = text.trim() !== stored.trim();
  const isReadyMade = text.trim() === READY_MADE_INSTRUCTIONS.trim();

  const save = async () => {
    setSaving(true);
    try {
      await api('/api/ai/config', 'PATCH', {
        system_prompt: storedOrNull(text, READY_MADE_INSTRUCTIONS),
      });
      await reload();
      // An emptied box means the ready-made text.
      if (!text.trim()) setText(READY_MADE_INSTRUCTIONS);
      toast.success(t(toDraft ? 'draft.savedDraft' : 'saved'));
      return true;
    } catch (err) {
      toast.error(errorText(err, t('saveFailed')));
      return false;
    } finally {
      setSaving(false);
    }
  };

  return (
    <PanelFrame
      title={t('talks.title')}
      description={t('talks.description')}
      canEdit={canEdit}
      onBack={() => {
        if (!changed || window.confirm(t('unsaved'))) onBack();
      }}
    >
      <DraftBar data={data} canEdit={canEdit} reload={async () => {
        await reload();
        setSeeLive(false);
      }} onExam={onExam} />
      <Box className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Label htmlFor="agent-instructions">{t('talks.label')}</Label>
          {waits ? (
            <Segments
              label={t('draft.which')}
              value={seeLive ? 'live' : 'draft'}
              options={[{ value: 'draft', label: t('draft.draft') }, { value: 'live', label: t('draft.live') }]}
              className="w-48"
              onPick={(v) => setSeeLive(v === 'live')}
            />
          ) : null}
        </div>
        <Textarea
          id="agent-instructions"
          value={seeLive && waits ? live : text}
          rows={20}
          readOnly={seeLive && waits}
          disabled={!canEdit}
          onChange={(e) => setText(e.target.value)}
          className="max-h-[60vh] leading-relaxed"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="outline"
            size="lg"
            disabled={!canEdit || saving || isReadyMade}
            onClick={() => setText(READY_MADE_INSTRUCTIONS)}
          >
            {t('talks.reset')}
          </Button>
          <div className="flex items-center gap-2">
            {changed && (
              <span className="text-muted-foreground">{t('notSaved')}</span>
            )}
            {onTest && <Button
              variant="outline"
              size="lg"
              disabled={saving || !data.config.configured}
              onClick={async () => {
                if (!changed || (await save())) onTest?.();
              }}
            >
              {changed ? t('talks.saveAndTest') : t('testIt')}
            </Button>}
            <Button
              size="lg"
              onClick={save}
              disabled={!canEdit || saving || !changed}
            >
              {saving && <Loader2 className="animate-spin" />}{' '}
              {t(toDraft ? 'draft.save' : 'saveChanges')}
            </Button>
          </div>
        </div>
      </Box>
    </PanelFrame>
  );
}
