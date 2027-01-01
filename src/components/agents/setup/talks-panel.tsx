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

type Tab = 'draft' | 'live';

/** How the agent sells: a draft to try out, and the text customers get. Both can be edited. */
export function TalksPanel({
  data,
  canEdit,
  onBack,
  reload,
  onTest,
  onExam,
}: PanelProps & { onTest?: () => void }) {
  const t = useTranslations('Agents.setup');
  const { draft, system_prompt } = data.config;
  const waits = Boolean(draft && 'prompt' in draft);
  // While the agent answers customers, people start in the draft.
  const draftFirst = Boolean(data.config.has_draft) || isAgentOn(data.config);
  const [tab, setTab] = useState<Tab>(draftFirst ? 'draft' : 'live');
  const [edits, setEdits] = useState<Partial<Record<Tab, { base: string; text: string }>>>({});
  const [saving, setSaving] = useState(false);

  const live = effectiveInstructions(system_prompt);
  const stored = { draft: waits ? effectiveInstructions(draft!.prompt) : live, live };
  // An edit counts only on the text it was made on: saved, thrown away or changed elsewhere, it is over.
  const base = {
    draft: JSON.stringify(waits ? (draft!.prompt ?? null) : 'none'),
    live: JSON.stringify(system_prompt ?? null),
  };
  const textOf = (at: Tab) => {
    const edit = edits[at];
    return edit && edit.base === base[at] ? edit.text : stored[at];
  };
  const changedAt = (at: Tab) => textOf(at).trim() !== stored[at].trim();
  const edit = (at: Tab, text: string) => setEdits((all) => ({ ...all, [at]: { base: base[at], text } }));

  const text = textOf(tab);
  const changed = changedAt(tab);
  const isReadyMade = text.trim() === READY_MADE_INSTRUCTIONS.trim();

  const save = async (at: Tab) => {
    setSaving(true);
    try {
      await api('/api/ai/config', 'PATCH', {
        system_prompt: storedOrNull(textOf(at), READY_MADE_INSTRUCTIONS),
        target: at,
      });
      await reload();
      setEdits((all) => ({ ...all, [at]: undefined }));
      toast.success(t(at === 'draft' ? 'draft.savedDraft' : isAgentOn(data.config) ? 'draft.isLive' : 'saved'));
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
        if (!(changedAt('draft') || changedAt('live')) || window.confirm(t('unsaved'))) onBack();
      }}
    >
      <DraftBar data={data} canEdit={canEdit} reload={reload} unsaved={changedAt('draft')} onExam={onExam && (async () => {
        // The exam asks the saved draft.
        if (!changedAt('draft') || (await save('draft'))) onExam();
      })} />
      <Box className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-[1_1_18rem]">
            <Label htmlFor="agent-instructions">{t('talks.label')}</Label>
            <p id="agent-instructions-hint" className="text-muted-foreground mt-1">
              {t(tab === 'draft' ? 'draft.draftHint' : 'draft.liveHint')}
            </p>
          </div>
          <Segments
            label={t('draft.which')}
            value={tab}
            options={[{ value: 'draft', label: t('draft.draft') }, { value: 'live', label: t('draft.live') }]}
            className="w-56"
            disabled={saving}
            onPick={setTab}
          />
        </div>
        <Textarea
          id="agent-instructions"
          aria-describedby="agent-instructions-hint"
          value={text}
          rows={20}
          readOnly={saving}
          disabled={!canEdit}
          onChange={(e) => edit(tab, e.target.value)}
          className="max-h-[60vh] leading-relaxed"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="outline"
            size="lg"
            disabled={!canEdit || saving || isReadyMade}
            onClick={() => edit(tab, READY_MADE_INSTRUCTIONS)}
          >
            {t('talks.reset')}
          </Button>
          <div className="flex items-center gap-2">
            {changed && (
              <span className="text-muted-foreground">{t('notSaved')}</span>
            )}
            {/* Test chat answers with the draft when there is one. */}
            {onTest && (tab === 'draft' || !draftFirst) && <Button
              variant="outline"
              size="lg"
              disabled={saving || !data.config.configured}
              onClick={async () => {
                if (!changed || (await save(tab))) onTest();
              }}
            >
              {changed ? t('talks.saveAndTest') : t('testIt')}
            </Button>}
            <Button
              size="lg"
              onClick={() => void save(tab)}
              disabled={!canEdit || saving || !changed}
            >
              {saving && <Loader2 className="animate-spin" />}{' '}
              {t(tab === 'draft' ? 'draft.save' : 'draft.saveLive')}
            </Button>
          </div>
        </div>
      </Box>
    </PanelFrame>
  );
}
