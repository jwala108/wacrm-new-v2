'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ChevronRight, Loader2, Pencil, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useShows } from '@/hooks/use-view';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAuth } from '@/hooks/use-auth';
import { canMoveStage, moveStage } from '@/lib/capi/stage-edits';
import { LEAD_STAGE_TEMPLATE_IDS, type LeadStageTemplateId } from '@/lib/capi/templates';
import { createClient } from '@/lib/supabase/client';
import type { LeadStage } from '@/types';
import { CustomFieldsSettings } from './custom-fields-settings';
import { SettingsPanelHead } from './settings-panel-head';
import { STAGE_VIEWS, type StageView } from './settings-sections';
import { SettingsTabs } from './settings-tabs';
import { StageForm } from './stage-form';
import { TagManager } from './tag-manager';

const POPOVER = 'w-72 border border-border p-3';

/** Settings > Stage and Tag. What Meta and Google hear about a stage is in Ad events. */
export function useStageViews(): StageView[] {
  const { canEditSettings } = useAuth();
  const shows = useShows();
  return STAGE_VIEWS.filter((v) => (canEditSettings || v !== 'fields') && shows(`settings.${v}`));
}

export function StagesAndTagsPanel({ view, onPick }: { view: StageView; onPick: (view: StageView) => void }) {
  const t = useTranslations('Settings');
  const { canEditSettings } = useAuth();
  const views = useStageViews();
  return (
    <section className="max-w-3xl animate-in fade-in-50 duration-200">
      <SettingsPanelHead title={t('sections.stages')} className="mb-1" />
      <SettingsTabs
        label={t('sections.stages')}
        value={view}
        onPick={onPick}
        tabs={views.map((value) => ({ value, label: t(`views.${value}`) }))}
      />
      {view === 'stages' ? <Stages canEdit={canEditSettings} /> : null}
      {view === 'tags' ? <TagManager /> : null}
      {view === 'fields' ? <CustomFieldsSettings /> : null}
    </section>
  );
}

function Stages({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations('Settings.stages');
  const { isOwner } = useAuth();
  const [stages, setStages] = useState<LeadStage[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await createClient().from('lead_stages').select('*').order('position');
    if (error) toast.error(t('loadFailed'));
    setStages((now) => (data as LeadStage[] | null) ?? now ?? []);
  }, [t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (!stages) return <Loader2 className="size-5 animate-spin text-muted-foreground" />;

  async function move(at: number, step: -1 | 1) {
    setBusy(true);
    const { error } = await moveStage(createClient(), stages!, at, step);
    await load();
    setBusy(false);
    if (error) toast.error(t('moveFailed'));
  }
  const toggle = (key: string) => (next: boolean) => setOpen(next ? key : null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-[1_1_18rem] text-sm text-muted-foreground">{t(canEdit ? 'text' : 'readOnly')}</p>
        {canEdit ? (
          <Popover open={open === 'new'} onOpenChange={toggle('new')}>
            <PopoverTrigger render={<Button className="h-10" />}>
              <Plus className="size-4" />
              {t('add')}
            </PopoverTrigger>
            <PopoverContent align="end" className={POPOVER}>
              <StageForm stage={null} stages={stages} onChanged={load} onClose={() => setOpen(null)} />
            </PopoverContent>
          </Popover>
        ) : null}
      </div>

      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {stages.map((stage, at) => (
          <li key={stage.id} className="flex items-center gap-1 px-4 py-2">
            <span aria-hidden className="mr-2 size-3 shrink-0 rounded-full" style={{ backgroundColor: stage.color }} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold wrap-break-word">
                {stage.name}
                {stage.is_default ? <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{t('newLeads')}</span> : null}
              </p>
              <p className="text-xs text-muted-foreground">{t(stage.kind === 'closed' ? 'closed' : 'open')}</p>
            </div>
            {canEdit ? (
              <>
                {([['up', -1, ArrowUp], ['down', 1, ArrowDown]] as const).map(([word, step, Icon]) => (
                  <Button
                    key={word}
                    variant="ghost"
                    size="icon"
                    className="size-10"
                    aria-label={t(word, { name: stage.name })}
                    disabled={busy || !canMoveStage(stages, at, step)}
                    onClick={() => void move(at, step)}
                  >
                    <Icon className="size-4" />
                  </Button>
                ))}
                <Popover open={open === stage.id} onOpenChange={toggle(stage.id)}>
                  <PopoverTrigger render={<Button variant="ghost" size="icon" className="size-10" aria-label={t('edit', { name: stage.name })} />}>
                    <Pencil className="size-4" />
                  </PopoverTrigger>
                  <PopoverContent align="end" className={POPOVER}>
                    <StageForm stage={stage} stages={stages} onChanged={load} onClose={() => setOpen(null)} />
                  </PopoverContent>
                </Popover>
              </>
            ) : null}
          </li>
        ))}
      </ul>

      <div className="divide-y divide-border rounded-xl border border-border bg-card">
        {canEdit ? <Elsewhere href="/settings?tab=ad-events&view=stages" title={t('events')} text={t('eventsText')} /> : null}
        <Elsewhere href="/agents?tab=setup&section=stages" title={t('qualifier')} text={t('qualifierText')} />
      </div>

      {isOwner ? <ReadySet busy={busy} setBusy={setBusy} reload={load} /> : null}
    </div>
  );
}

function Elsewhere({ href, title, text }: { href: string; title: string; text: string }) {
  return (
    <Link href={href} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-muted/40">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs text-muted-foreground">{text}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}

/** Owner only: replaces all stages with a ready-made set. */
function ReadySet({ busy, setBusy, reload }: { busy: boolean; setBusy: (busy: boolean) => void; reload: () => Promise<void> }) {
  const t = useTranslations('LeadStages.settings');
  const [template, setTemplate] = useState<LeadStageTemplateId>('general');

  async function apply() {
    if (!window.confirm(t('templateConfirm', { name: t(`templates.${template}`) }))) return;
    setBusy(true);
    const res = await fetch('/api/capi/stage-template', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ template }),
    }).catch(() => null);
    await reload();
    setBusy(false);
    if (res?.ok) toast.success(t('templateApplied'));
    else toast.error(t('templateFailed'));
  }

  return (
    <details className="rounded-xl border border-border bg-card px-4 py-3">
      <summary className="cursor-pointer text-sm font-semibold">{t('templateLabel')}</summary>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <select
          aria-label={t('templateLabel')}
          value={template}
          disabled={busy}
          onChange={(e) => setTemplate(e.target.value as LeadStageTemplateId)}
          className="h-10 rounded-lg border border-border bg-muted px-2.5 text-sm"
        >
          {LEAD_STAGE_TEMPLATE_IDS.map((id) => <option key={id} value={id}>{t(`templates.${id}`)}</option>)}
        </select>
        <Button variant="outline" className="h-10" onClick={() => void apply()} disabled={busy}>{t('templateApply')}</Button>
      </div>
    </details>
  );
}
