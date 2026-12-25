import type { LeadStage } from '@/types';
import { contactSearchPattern } from './search-filter';
import { phoneCountryLikePattern } from './phone-country';
import { addedRange, isAdded } from './added-range';
import { LEAD_SOURCES, type LeadSource } from './lead-source';

// ============================================================
// Filters for the contacts list (migrations 073 and 094) and the quick
// views built on them. A view is just a saved LeadFilters value.
// ============================================================

export const META_STATUS_FILTERS = ['sent', 'failed', 'pending', 'not_sent', 'check_source'] as const;
export type MetaStatusFilter = (typeof META_STATUS_FILTERS)[number];

export const STAGE_KIND_FILTERS = ['open', 'closed'] as const;
export type StageKindFilter = (typeof STAGE_KIND_FILTERS)[number];

export interface LeadFilters {
  tagIds: string[];
  leadStageIds: string[];
  /** Where the lead came from; none = everywhere. */
  sources: LeadSource[];
  /** When the contact was added: see `isAdded`. */
  added: string | null;
  /** The customer waits for our answer. */
  waiting: boolean | null;
  /** Has a click on a Meta ad. Only in views saved before `sources`. */
  fromAd: boolean | null;
  metaStatus: MetaStatusFilter | null;
  countryCode: string | null;
  /** Only leads in an open or closed stage (migration 076). */
  stageKind: StageKindFilter | null;
  /** A member's id, or one of the two words below. */
  owner: string | null;
  /** true = opted out of offers, false = not. */
  optedOut: boolean | null;
  /** The lead form somebody filled in, and what brought them there (migration 133). */
  formId: string | null;
  campaignId: string | null;
  /** Meta's words: fb, ig. */
  platform: 'fb' | 'ig' | null;
  /** A custom field and what must stand in it. */
  field: { id: string; value: string } | null;
}

/** Whoever is looking, so that a saved view fits everyone. */
export const OWNER_ME = 'me';
export const OWNER_NONE = 'none';
/** What the 086 RPC takes for "no owner". */
const NO_OWNER_ID = '00000000-0000-0000-0000-000000000000';

export const EMPTY_LEAD_FILTERS: LeadFilters = {
  tagIds: [],
  leadStageIds: [],
  sources: [],
  added: null,
  waiting: null,
  fromAd: null,
  metaStatus: null,
  countryCode: null,
  stageKind: null,
  owner: null,
  optedOut: null,
  formId: null,
  campaignId: null,
  platform: null,
  field: null,
};

/**
 * Arguments of the `list_contacts` RPC, sorting and paging left out. The
 * server does not know the viewer's day, so there `added` is passed in.
 */
export function filterRpcArgs(
  f: LeadFilters,
  search: string,
  userId: string,
  added = addedRange(f.added),
) {
  return {
    p_tag_ids: f.tagIds.length > 0 ? f.tagIds : null,
    p_search: contactSearchPattern(search.trim()),
    p_phone_pattern: phoneCountryLikePattern(f.countryCode),
    p_lead_stage_ids: f.leadStageIds.length > 0 ? f.leadStageIds : null,
    p_from_ad: f.fromAd,
    p_meta_status: f.metaStatus,
    p_stage_kind: f.stageKind,
    p_owner_id:
      f.owner === OWNER_ME ? userId : f.owner === OWNER_NONE ? NO_OWNER_ID : f.owner,
    p_opted_out: f.optedOut,
    p_sources: f.sources.length > 0 ? f.sources : null,
    p_added_from: added.from,
    p_added_before: added.before,
    p_waiting: f.waiting,
    p_form: f.formId || f.campaignId || f.platform || f.field
      ? {
          form_id: f.formId ?? undefined,
          campaign_id: f.campaignId ?? undefined,
          platform: f.platform ?? undefined,
          field_id: f.field?.id,
          value: f.field?.value.replace(/[\\%_]/g, '\\$&'),
        }
      : null,
  };
}

export function hasAnyLeadFilter(f: LeadFilters): boolean {
  return !sameFilters(f, EMPTY_LEAD_FILTERS);
}

export type BuiltInViewId = 'all' | 'waiting' | 'my_leads' | 'ad_leads' | 'check_source' | 'meta_failed' | 'customers' | 'opted_out';

export interface QuickView {
  id: string;
  /** Translation key for built-ins; the saved name otherwise. */
  builtIn: BuiltInViewId | null;
  name: string;
  filters: LeadFilters;
}

/** Built-in views, derived from the account's own stages. */
export function builtInViews(stages: LeadStage[]): QuickView[] {
  const views: QuickView[] = [
    { id: 'builtin:all', builtIn: 'all', name: '', filters: EMPTY_LEAD_FILTERS },
    { id: 'builtin:waiting', builtIn: 'waiting', name: '', filters: { ...EMPTY_LEAD_FILTERS, waiting: true } },
    { id: 'builtin:my_leads', builtIn: 'my_leads', name: '', filters: { ...EMPTY_LEAD_FILTERS, owner: OWNER_ME } },
    { id: 'builtin:ad_leads', builtIn: 'ad_leads', name: '', filters: { ...EMPTY_LEAD_FILTERS, sources: ['meta', 'google'] } },
    { id: 'builtin:check_source', builtIn: 'check_source', name: '', filters: { ...EMPTY_LEAD_FILTERS, metaStatus: 'check_source' } },
    { id: 'builtin:meta_failed', builtIn: 'meta_failed', name: '', filters: { ...EMPTY_LEAD_FILTERS, metaStatus: 'failed' } },
  ];
  const purchase = stages.filter((s) => s.meta_event === 'Purchase').map((s) => s.id);
  if (purchase.length > 0) {
    views.push({
      id: 'builtin:customers',
      builtIn: 'customers',
      name: '',
      filters: { ...EMPTY_LEAD_FILTERS, leadStageIds: purchase },
    });
  }
  views.push({ id: 'builtin:opted_out', builtIn: 'opted_out', name: '', filters: { ...EMPTY_LEAD_FILTERS, optedOut: true } });
  return views;
}

/** Meta's ids are digits, a landing page's form is a UUID. */
const formRef = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : null);

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');

function readField(raw: unknown): LeadFilters['field'] {
  const { id, value } = (raw ?? {}) as { id?: unknown; value?: unknown };
  return typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id) && typeof value === 'string' && value ? { id, value } : null;
}

/** Stored JSON (contact_views.filters) → LeadFilters, dropping anything unknown. */
export function filtersFromJson(raw: unknown): LeadFilters {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    tagIds: isStringArray(o.tag_ids) ? o.tag_ids : [],
    leadStageIds: isStringArray(o.lead_stage_ids) ? o.lead_stage_ids : [],
    sources: isStringArray(o.sources)
      ? LEAD_SOURCES.filter((s) => (o.sources as string[]).includes(s))
      : [],
    added: isAdded(o.added) ? o.added : null,
    waiting: typeof o.waiting === 'boolean' ? o.waiting : null,
    fromAd: typeof o.from_ad === 'boolean' ? o.from_ad : null,
    metaStatus: (META_STATUS_FILTERS as readonly unknown[]).includes(o.meta_status)
      ? (o.meta_status as MetaStatusFilter)
      : null,
    countryCode: typeof o.country_code === 'string' ? o.country_code : null,
    stageKind: (STAGE_KIND_FILTERS as readonly unknown[]).includes(o.stage_kind)
      ? (o.stage_kind as StageKindFilter)
      : null,
    owner:
      typeof o.owner === 'string' && /^(me|none|[0-9a-f-]{36})$/.test(o.owner) ? o.owner : null,
    optedOut: typeof o.opted_out === 'boolean' ? o.opted_out : null,
    formId: formRef(o.form_id),
    campaignId: formRef(o.campaign_id),
    platform: o.platform === 'fb' || o.platform === 'ig' ? o.platform : null,
    field: readField(o.field),
  };
}

export function filtersToJson(f: LeadFilters): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (f.tagIds.length) out.tag_ids = f.tagIds;
  if (f.leadStageIds.length) out.lead_stage_ids = f.leadStageIds;
  if (f.sources.length) out.sources = f.sources;
  if (f.added) out.added = f.added;
  if (f.waiting !== null) out.waiting = f.waiting;
  if (f.fromAd !== null) out.from_ad = f.fromAd;
  if (f.metaStatus) out.meta_status = f.metaStatus;
  if (f.countryCode) out.country_code = f.countryCode;
  if (f.stageKind) out.stage_kind = f.stageKind;
  if (f.owner) out.owner = f.owner;
  if (f.optedOut !== null) out.opted_out = f.optedOut;
  if (f.formId) out.form_id = f.formId;
  if (f.campaignId) out.campaign_id = f.campaignId;
  if (f.platform) out.platform = f.platform;
  if (f.field) out.field = f.field;
  return out;
}

/** Same filters, ignoring order. Used to highlight the active view. */
export function sameFilters(a: LeadFilters, b: LeadFilters): boolean {
  const key = (f: LeadFilters) =>
    JSON.stringify(
      filtersToJson({
        ...f,
        tagIds: [...f.tagIds].sort(),
        leadStageIds: [...f.leadStageIds].sort(),
        sources: [...f.sources].sort(),
      }),
    );
  return key(a) === key(b);
}

export const SORTS = ['added', 'name', 'source', 'stage', 'score', 'last', 'task'] as const;
export type SortKey = (typeof SORTS)[number];
export interface Sort {
  by: SortKey;
  desc: boolean;
}

/** A click on a header: newest first for times gone by, otherwise from the start; again turns it round. */
export function nextSort(sort: Sort, by: SortKey): Sort {
  return { by, desc: sort.by === by ? !sort.desc : by === 'added' || by === 'last' || by === 'score' };
}
