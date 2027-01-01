'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Bookmark, ListFilter, X } from 'lucide-react';

import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { memberName, type Member } from '@/hooks/use-members';
import { CustomFieldInput } from '@/components/contacts/custom-field-input';
import { LeadSourceIcon } from '@/components/contacts/lead-source-icon';
import { PhoneCountrySelect } from '@/components/contacts/phone-country-select';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ADDED_PRESETS, addedDates, type AddedPreset } from '@/lib/contacts/added-range';
import {
  EMPTY_LEAD_FILTERS,
  META_STATUS_FILTERS,
  builtInViews,
  filtersFromJson,
  filtersToJson,
  hasAnyLeadFilter,
  sameFilters,
  OWNER_ME,
  OWNER_NONE,
  STAGE_KIND_FILTERS,
  type BuiltInViewId,
  type LeadFilters,
  type MetaStatusFilter,
  type QuickView,
  type StageKindFilter,
} from '@/lib/contacts/lead-filters';
import { LEAD_SOURCES } from '@/lib/contacts/lead-source';
import { cn } from '@/lib/utils';
import type { CustomField, LeadStage, Tag } from '@/types';

const SELECT_CLASS =
  'h-8 w-full rounded-lg border border-border bg-muted px-2 text-sm text-foreground outline-none focus:border-primary';

interface SavedViewRow {
  id: string;
  name: string;
  filters: unknown;
  created_by: string | null;
}

interface Named { id: string; name: string }
/** What there is to choose from: lead forms, their campaigns, custom fields. */
interface FormFilters { forms: Named[]; campaigns: Named[]; fields: CustomField[] }

export function useFormFilters(): FormFilters {
  const [found, setFound] = useState<FormFilters>({ forms: [], campaigns: [], fields: [] });
  useEffect(() => {
    void (async () => {
      const db = createClient();
      const [{ data }, { data: fields }] = await Promise.all([
        db.rpc('form_filters'),
        db.from('custom_fields').select('*').order('field_name'),
      ]);
      setFound({ forms: data?.forms ?? [], campaigns: data?.campaigns ?? [], fields: (fields as CustomField[] | null) ?? [] });
    })();
  }, []);
  return found;
}

interface FilterProps {
  from: FormFilters;
  filters: LeadFilters;
  stages: LeadStage[];
  tags: Tag[];
  members: Member[];
  onChange: (next: LeadFilters) => void;
}

const PLATFORMS = { fb: 'Facebook', ig: 'Instagram' };

const toggled = <T,>(list: readonly T[], item: T): T[] =>
  list.includes(item) ? list.filter((x) => x !== item) : [...list, item];

/** One entry for each filter that is on: what it says, and the filters without it. */
function useActiveFilters({ filters, stages, tags, members, from: known }: Omit<FilterProps, 'onChange'>) {
  const t = useTranslations('Contacts.leadFilters');
  const tSource = useTranslations('Contacts.sources');
  const f = filters;
  const { from, to } = addedDates(f.added);
  const found: { key: string; label: string; without: LeadFilters }[] = [
    ...f.sources.map((s) => ({ key: s, label: tSource(s), without: { ...f, sources: toggled(f.sources, s) } })),
    ...f.leadStageIds.map((id) => ({
      key: id,
      label: stages.find((s) => s.id === id)?.name ?? '',
      without: { ...f, leadStageIds: toggled(f.leadStageIds, id) },
    })),
    ...f.tagIds.map((id) => ({
      key: id,
      label: tags.find((x) => x.id === id)?.name ?? '',
      without: { ...f, tagIds: toggled(f.tagIds, id) },
    })),
  ];
  const add = (key: keyof LeadFilters, label: string) =>
    found.push({ key, label, without: { ...f, [key]: null } });
  if (f.added) {
    add(
      'added',
      from || to ? `${t('added')}: ${from || '…'} – ${to || '…'}` : t(`addedPresets.${f.added as AddedPreset}`),
    );
  }
  if (f.waiting !== null) add('waiting', t(f.waiting ? 'views.waiting' : 'notWaiting'));
  if (f.owner) {
    add(
      'owner',
      `${t('owner')}: ${
        f.owner === OWNER_ME
          ? t('ownerMe')
          : f.owner === OWNER_NONE
            ? t('ownerNone')
            : memberName(members.find((m) => m.user_id === f.owner))
      }`,
    );
  }
  if (f.metaStatus) add('metaStatus', `${t('meta')}: ${t(`metaStatus.${f.metaStatus}`)}`);
  if (f.fromAd !== null) add('fromAd', t(f.fromAd ? 'sourceAd' : 'sourceOrganic'));
  if (f.stageKind) add('stageKind', `${t('stageKind')}: ${t(`stageKinds.${f.stageKind}`)}`);
  if (f.optedOut !== null) add('optedOut', t(f.optedOut ? 'offersOut' : 'offersIn'));
  if (f.countryCode) add('countryCode', `+${f.countryCode}`);
  if (f.formId) add('formId', `${t('form')}: ${known.forms.find((x) => x.id === f.formId)?.name ?? ''}`);
  if (f.campaignId) add('campaignId', `${t('campaign')}: ${known.campaigns.find((x) => x.id === f.campaignId)?.name ?? ''}`);
  if (f.platform) add('platform', PLATFORMS[f.platform]);
  if (f.field) add('field', `${known.fields.find((x) => x.id === f.field?.id)?.field_name ?? ''}: ${f.field.value}`);
  return found;
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

/** Every filter of the contacts page behind one button. */
export function FilterButton(props: FilterProps) {
  const { filters, stages, tags, members, onChange, from: known } = props;
  const t = useTranslations('Contacts.leadFilters');
  const tSource = useTranslations('Contacts.sources');
  const count = useActiveFilters(props).length;
  const { from, to } = addedDates(filters.added);
  // Stays open while neither date is filled in yet.
  const [ownDates, setOwnDates] = useState(false);
  const showDates = ownDates || Boolean(from || to);
  const setDates = (a: string, b: string) => onChange({ ...filters, added: a || b ? `${a}..${b}` : null });

  return (
    <Popover>
      <PopoverTrigger
        render={<Button variant="outline" className="shrink-0 border-border text-muted-foreground hover:bg-muted" />}
      >
        <ListFilter className="size-4" />
        {t('button')}
        {count > 0 && (
          <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">{count}</span>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[70vh] w-80 gap-4 overflow-y-auto p-3.5">
        <Group title={t('source')}>
          <div className="flex flex-wrap gap-1.5">
            {LEAD_SOURCES.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={filters.sources.includes(s)}
                onClick={() => onChange({ ...filters, sources: toggled(filters.sources, s) })}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs',
                  filters.sources.includes(s)
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border hover:bg-muted',
                )}
              >
                <span aria-hidden className="inline-flex">
                  <LeadSourceIcon source={s} className="size-3.5" />
                </span>
                {tSource(s)}
              </button>
            ))}
          </div>
        </Group>

        <Group title={t('added')}>
          <select
            aria-label={t('added')}
            className={SELECT_CLASS}
            value={showDates ? 'dates' : (filters.added ?? '')}
            onChange={(e) => {
              const dates = e.target.value === 'dates';
              setOwnDates(dates);
              onChange({ ...filters, added: dates ? null : e.target.value || null });
            }}
          >
            <option value="">{t('addedAny')}</option>
            {ADDED_PRESETS.map((p) => (
              <option key={p} value={p}>
                {t(`addedPresets.${p}`)}
              </option>
            ))}
            <option value="dates">{t('addedDates')}</option>
          </select>
          {showDates && (
            <div className="flex gap-2">
              <Input type="date" aria-label={t('from')} value={from} max={to} onChange={(e) => setDates(e.target.value, to)} />
              <Input type="date" aria-label={t('to')} value={to} min={from} onChange={(e) => setDates(from, e.target.value)} />
            </div>
          )}
        </Group>

        <Group title={t('stage')}>
          <div className="max-h-44 overflow-y-auto">
            {stages.map((s) => (
              <label key={s.id} className="flex cursor-pointer items-center gap-2.5 py-1">
                <Checkbox
                  checked={filters.leadStageIds.includes(s.id)}
                  onCheckedChange={() => onChange({ ...filters, leadStageIds: toggled(filters.leadStageIds, s.id) })}
                  aria-label={s.name}
                />
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                <span className="truncate">{s.name}</span>
              </label>
            ))}
          </div>
          <select
            aria-label={t('stageKind')}
            className={SELECT_CLASS}
            value={filters.stageKind ?? ''}
            onChange={(e) => onChange({ ...filters, stageKind: (e.target.value || null) as StageKindFilter | null })}
          >
            <option value="">{t('stageKindAny')}</option>
            {STAGE_KIND_FILTERS.map((k) => (
              <option key={k} value={k}>
                {t(`stageKinds.${k}`)}
              </option>
            ))}
          </select>
        </Group>

        {tags.length > 0 && (
          <Group title={t('tags')}>
            <div className="max-h-44 overflow-y-auto">
              {tags.map((tag) => (
                <label key={tag.id} className="flex cursor-pointer items-center gap-2.5 py-1">
                  <Checkbox
                    checked={filters.tagIds.includes(tag.id)}
                    onCheckedChange={() => onChange({ ...filters, tagIds: toggled(filters.tagIds, tag.id) })}
                    aria-label={tag.name}
                  />
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                  <span className="truncate">{tag.name}</span>
                </label>
              ))}
            </div>
          </Group>
        )}

        <Group title={t('owner')}>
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
        </Group>

        <Group title={t('meta')}>
          <select
            aria-label={t('meta')}
            className={SELECT_CLASS}
            value={filters.metaStatus ?? ''}
            onChange={(e) => onChange({ ...filters, metaStatus: (e.target.value || null) as MetaStatusFilter | null })}
          >
            <option value="">{t('metaAny')}</option>
            {META_STATUS_FILTERS.map((m) => (
              <option key={m} value={m}>
                {t(`metaStatus.${m}`)}
              </option>
            ))}
          </select>
        </Group>

        {known.forms.length > 0 && (
          <Group title={t('form')}>
            {([['formId', 'form', known.forms], ['campaignId', 'campaign', known.campaigns], ['platform', 'platform', Object.entries(PLATFORMS).map(([id, name]) => ({ id, name }))]] as const).map(
              ([key, label, options]) =>
                options.length > 0 && (
                  <select
                    key={key}
                    aria-label={t(label)}
                    className={SELECT_CLASS}
                    value={filters[key] ?? ''}
                    onChange={(e) => onChange({ ...filters, [key]: e.target.value || null })}
                  >
                    <option value="">{t(`${label}Any`)}</option>
                    {options.map((o) => (
                      <option key={o.id} value={o.id}>{o.name}</option>
                    ))}
                  </select>
                ),
            )}
          </Group>
        )}

        {known.fields.length > 0 && <FieldFilter fields={known.fields} field={filters.field} onChange={(field) => onChange({ ...filters, field })} />}

        <Group title={t('offers')}>
          <select
            aria-label={t('offers')}
            className={SELECT_CLASS}
            value={filters.optedOut === null ? '' : filters.optedOut ? 'out' : 'in'}
            onChange={(e) =>
              onChange({ ...filters, optedOut: e.target.value === '' ? null : e.target.value === 'out' })
            }
          >
            <option value="">{t('offersAny')}</option>
            <option value="out">{t('offersOut')}</option>
            <option value="in">{t('offersIn')}</option>
          </select>
        </Group>

        <Group title={t('country')}>
          <PhoneCountrySelect
            value={filters.countryCode}
            onChange={(countryCode) => onChange({ ...filters, countryCode })}
            className="w-full"
          />
        </Group>
      </PopoverContent>
    </Popover>
  );
}

/** A custom field and what must stand in it. Counts once there is something to look for. */
function FieldFilter({ fields, field, onChange }: { fields: CustomField[]; field: LeadFilters['field']; onChange: (field: LeadFilters['field']) => void }) {
  const t = useTranslations('Contacts.leadFilters');
  const [picked, setPicked] = useState(field?.id ?? '');
  const [value, setValue] = useState(field?.value ?? '');
  const chosen = fields.find((f) => f.id === picked);
  useEffect(() => {
    // Not a search for each letter.
    const next = picked && value.trim() ? { id: picked, value: value.trim() } : null;
    if (next?.id === field?.id && next?.value === field?.value) return;
    const timer = setTimeout(() => onChange(next), 400);
    return () => clearTimeout(timer);
  }, [picked, value, field, onChange]);
  return (
    <Group title={t('field')}>
      <select
        aria-label={t('field')}
        className={SELECT_CLASS}
        value={picked}
        onChange={(e) => {
          setPicked(e.target.value);
          setValue('');
        }}
      >
        <option value="">{t('fieldAny')}</option>
        {fields.map((f) => (
          <option key={f.id} value={f.id}>{f.field_name}</option>
        ))}
      </select>
      {chosen && <CustomFieldInput key={chosen.id} field={chosen} value={value} onChange={setValue} placeholder={t('fieldValue')} />}
    </Group>
  );
}

/** The filters that are on, each with a way out. */
export function FilterChips(props: FilterProps) {
  const t = useTranslations('Contacts.leadFilters');
  const active = useActiveFilters(props);
  // A view with its own tab already says what it shows.
  if (builtInViews(props.stages).some((v) => sameFilters(v.filters, props.filters))) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {active.map((a) => (
        <span
          key={a.key}
          className="inline-flex items-center gap-1 rounded-full bg-primary/10 py-0.5 pr-1 pl-2.5 text-xs font-medium text-primary"
        >
          {a.label}
          <button
            type="button"
            aria-label={t('remove', { name: a.label })}
            onClick={() => props.onChange(a.without)}
            className="rounded-full p-0.5 hover:bg-primary/15"
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <button
        type="button"
        onClick={() => props.onChange(EMPTY_LEAD_FILTERS)}
        className="px-1 text-xs text-muted-foreground hover:text-foreground"
      >
        {t('clear')}
      </button>
    </div>
  );
}

/** Built-in and saved views as tabs, plus "Save view". */
/** How many leads are in the views that ask for work. */
export type ViewCounts = Partial<Record<BuiltInViewId, number>>;

export function QuickViews({
  filters,
  stages,
  canSave,
  counts,
  onApply,
}: {
  filters: LeadFilters;
  stages: LeadStage[];
  canSave: boolean;
  counts: ViewCounts;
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

  const known = views.some((v) => sameFilters(v.filters, filters));

  return (
    <div className="flex min-w-0 items-center gap-1 overflow-x-auto max-lg:slide-row max-lg:-mx-4 max-lg:gap-2 max-lg:px-4" data-testid="quick-views">
      {views.map((v) => {
        const active = sameFilters(v.filters, filters);
        const canDelete = v.row && canSave && (canEditSettings || v.row.created_by === user?.id);
        return (
          <span
            key={v.id}
            className={cn(
              'inline-flex h-8 shrink-0 items-center rounded-lg text-sm whitespace-nowrap max-lg:h-9 max-lg:rounded-full max-lg:text-[15px]',
              active ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <button
              type="button"
              aria-pressed={active}
              onClick={() => onApply(v.filters)}
              className="h-full rounded-lg px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {v.builtIn ? t(`views.${v.builtIn}`) : v.name}
              {v.builtIn && counts[v.builtIn] ? (
                <b className="ml-1.5 font-semibold text-orange-400 tabular-nums">{counts[v.builtIn]}</b>
              ) : null}
            </button>
            {canDelete ? (
              <button
                type="button"
                aria-label={t('deleteView', { name: v.name })}
                onClick={() => removeView(v.row!)}
                className="mr-1.5 -ml-1.5 rounded p-1 hover:opacity-70"
              >
                <X className="size-3" />
              </button>
            ) : null}
          </span>
        );
      })}
      {canSave && !known ? (
        <button
          type="button"
          onClick={saveView}
          className="inline-flex shrink-0 items-center gap-1 px-2 text-xs whitespace-nowrap text-primary hover:underline"
        >
          <Bookmark className="size-3" />
          {t('saveView')}
        </button>
      ) : null}
    </div>
  );
}
