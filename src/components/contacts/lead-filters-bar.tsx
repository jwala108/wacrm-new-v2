'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Bookmark, Megaphone, X } from 'lucide-react';

import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { memberName, type Member } from '@/hooks/use-members';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  META_STATUS_FILTERS,
  builtInViews,
  filtersFromJson,
  filtersToJson,
  hasAnyLeadFilter,
  sameFilters,
  OWNER_ME,
  OWNER_NONE,
  STAGE_KIND_FILTERS,
  type LeadFilters,
  type MetaStatusFilter,
  type QuickView,
  type StageKindFilter,
} from '@/lib/contacts/lead-filters';
import type { LeadStage } from '@/types';

const SELECT_CLASS =
  'h-8 w-full rounded-lg border border-border bg-muted px-2 text-sm text-foreground outline-none focus:border-primary';

interface SavedViewRow {
  id: string;
  name: string;
  filters: unknown;
  created_by: string | null;
}

/** "Lead" filter popover for the contacts page (stage, source, Meta status). */
export function LeadFilterPopover({
  filters,
  stages,
  members,
  onChange,
}: {
  filters: LeadFilters;
  stages: LeadStage[];
  members: Member[];
  onChange: (next: LeadFilters) => void;
}) {
  const t = useTranslations('Contacts.leadFilters');
  const active =
    filters.leadStageIds.length +
    (filters.fromAd !== null ? 1 : 0) +
    (filters.metaStatus ? 1 : 0) +
    (filters.stageKind ? 1 : 0) +
    (filters.owner ? 1 : 0) +
    (filters.optedOut !== null ? 1 : 0);

  const toggleStage = (id: string) =>
    onChange({
      ...filters,
      leadStageIds: filters.leadStageIds.includes(id)
        ? filters.leadStageIds.filter((s) => s !== id)
        : [...filters.leadStageIds, id],
    });

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button variant="outline" className="border-border text-muted-foreground hover:bg-muted shrink-0" />
        }
      >
        <Megaphone className="size-4" />
        {t('button')}
        {active > 0 && (
          <span className="ml-1 inline-flex items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">
            {active}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-[70vh] w-72 space-y-3 overflow-y-auto p-3">
        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{t('stage')}</p>
          <div className="max-h-48 overflow-y-auto">
            {stages.map((s) => (
              <label key={s.id} className="flex cursor-pointer items-center gap-2.5 py-1">
                <Checkbox
                  checked={filters.leadStageIds.includes(s.id)}
                  onCheckedChange={() => toggleStage(s.id)}
                  aria-label={s.name}
                />
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                <span className="truncate text-sm text-popover-foreground">{s.name}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{t('stageKind')}</p>
          <select
            aria-label={t('stageKind')}
            className={SELECT_CLASS}
            value={filters.stageKind ?? ''}
            onChange={(e) =>
              onChange({ ...filters, stageKind: (e.target.value || null) as StageKindFilter | null })
            }
          >
            <option value="">{t('stageKindAny')}</option>
            {STAGE_KIND_FILTERS.map((k) => (
              <option key={k} value={k}>
                {t(`stageKinds.${k}`)}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{t('owner')}</p>
          <select
            aria-label={t('owner')}
            className={SELECT_CLASS}
            value={filters.owner ?? ''}
            onChange={(e) => onChange({ ...filters, owner: e.target.value || null })}
          >
            <option value="">{t('ownerAny')}</option>
            <option value={OWNER_ME}>{t('ownerMe')}</option>
            <option value={OWNER_NONE}>{t('ownerNone')}</option>
            {members.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {memberName(m)}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{t('offers')}</p>
          <select
            aria-label={t('offers')}
            className={SELECT_CLASS}
            value={filters.optedOut === null ? '' : filters.optedOut ? 'out' : 'in'}
            onChange={(e) =>
              onChange({
                ...filters,
                optedOut: e.target.value === '' ? null : e.target.value === 'out',
              })
            }
          >
            <option value="">{t('offersAny')}</option>
            <option value="out">{t('offersOut')}</option>
            <option value="in">{t('offersIn')}</option>
          </select>
        </div>

        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{t('source')}</p>
          <select
            aria-label={t('source')}
            className={SELECT_CLASS}
            value={filters.fromAd === null ? '' : filters.fromAd ? 'ad' : 'organic'}
            onChange={(e) =>
              onChange({
                ...filters,
                fromAd: e.target.value === '' ? null : e.target.value === 'ad',
              })
            }
          >
            <option value="">{t('sourceAll')}</option>
            <option value="ad">{t('sourceAd')}</option>
            <option value="organic">{t('sourceOrganic')}</option>
          </select>
        </div>

        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{t('meta')}</p>
          <select
            aria-label={t('meta')}
            className={SELECT_CLASS}
            value={filters.metaStatus ?? ''}
            onChange={(e) =>
              onChange({ ...filters, metaStatus: (e.target.value || null) as MetaStatusFilter | null })
            }
          >
            <option value="">{t('metaAny')}</option>
            {META_STATUS_FILTERS.map((m) => (
              <option key={m} value={m}>
                {t(`metaStatus.${m}`)}
              </option>
            ))}
          </select>
        </div>

        {active > 0 ? (
          <button
            type="button"
            className="text-xs text-muted-foreground hover:text-foreground"
            onClick={() =>
              onChange({
                ...filters,
                leadStageIds: [],
                fromAd: null,
                metaStatus: null,
                stageKind: null,
                owner: null,
                optedOut: null,
              })
            }
          >
            {t('clear')}
          </button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/** Built-in and saved quick views, plus "Save view". */
export function QuickViews({
  filters,
  stages,
  canSave,
  onApply,
}: {
  filters: LeadFilters;
  stages: LeadStage[];
  canSave: boolean;
  onApply: (next: LeadFilters) => void;
}) {
  const t = useTranslations('Contacts.leadFilters');
  const { accountId, user, canEditSettings } = useAuth();
  const [saved, setSaved] = useState<SavedViewRow[]>([]);

  const load = useCallback(async () => {
    const { data } = await createClient()
      .from('contact_views')
      .select('id, name, filters, created_by')
      .order('created_at');
    setSaved((data as SavedViewRow[] | null) ?? []);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const views: (QuickView & { row?: SavedViewRow })[] = useMemo(
    () => [
      ...builtInViews(stages),
      ...saved.map((row) => ({
        id: row.id,
        builtIn: null,
        name: row.name,
        filters: filtersFromJson(row.filters),
        row,
      })),
    ],
    [stages, saved],
  );

  async function saveView() {
    if (!accountId || !hasAnyLeadFilter(filters)) {
      toast.error(t('saveNothing'));
      return;
    }
    const name = window.prompt(t('savePrompt'))?.trim();
    if (!name) return;
    const { error } = await createClient()
      .from('contact_views')
      .insert({ account_id: accountId, name: name.slice(0, 60), filters: filtersToJson(filters) });
    if (error) {
      toast.error(t('saveFailed'));
      return;
    }
    toast.success(t('saved'));
    load();
  }

  async function removeView(row: SavedViewRow) {
    if (!window.confirm(t('deleteConfirm', { name: row.name }))) return;
    const { error, count } = await createClient()
      .from('contact_views')
      .delete({ count: 'exact' })
      .eq('id', row.id);
    if (error || count === 0) {
      toast.error(t('deleteFailed'));
      return;
    }
    load();
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="quick-views">
      <span className="text-xs text-muted-foreground">{t('quickViews')}</span>
      {views.map((v) => {
        const active = sameFilters(v.filters, filters);
        const canDelete = v.row && canSave && (canEditSettings || v.row.created_by === user?.id);
        return (
          <span
            key={v.id}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${
              active
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border text-muted-foreground hover:bg-muted'
            }`}
          >
            <button type="button" onClick={() => onApply(v.filters)} style={{ cursor: 'pointer' }}>
              {v.builtIn ? t(`views.${v.builtIn}`) : v.name}
            </button>
            {canDelete ? (
              <button
                type="button"
                aria-label={t('deleteView', { name: v.name })}
                onClick={() => removeView(v.row!)}
                className="hover:opacity-70"
              >
                <X className="size-3" />
              </button>
            ) : null}
          </span>
        );
      })}
      {canSave && hasAnyLeadFilter(filters) ? (
        <button
          type="button"
          onClick={saveView}
          className="inline-flex items-center gap-1 px-1 text-xs text-primary hover:underline"
        >
          <Bookmark className="size-3" />
          {t('saveView')}
        </button>
      ) : null}
    </div>
  );
}
