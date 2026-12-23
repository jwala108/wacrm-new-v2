import type { LeadStage } from '@/types';
import { contactSearchPattern } from './search-filter';
import { phoneCountryLikePattern } from './phone-country';

// ============================================================
// Lead filters for the contacts list (migration 073) and the quick
// views built on them. A view is just a saved LeadFilters value.
// ============================================================

export const META_STATUS_FILTERS = ['sent', 'failed', 'pending', 'not_sent'] as const;
export type MetaStatusFilter = (typeof META_STATUS_FILTERS)[number];

export const STAGE_KIND_FILTERS = ['open', 'closed'] as const;
export type StageKindFilter = (typeof STAGE_KIND_FILTERS)[number];

export interface LeadFilters {
  tagIds: string[];
  leadStageIds: string[];
  /** true = only ad leads, false = only organic, null = both. */
  fromAd: boolean | null;
  metaStatus: MetaStatusFilter | null;
  countryCode: string | null;
  /** Only leads in an open or closed stage (migration 076). */
  stageKind: StageKindFilter | null;
  /** A member's id, or one of the two words below. */
  owner: string | null;
  /** true = opted out of offers, false = not. */
  optedOut: boolean | null;
}

/** Whoever is looking, so that a saved view fits everyone. */
export const OWNER_ME = 'me';
export const OWNER_NONE = 'none';
/** What the 086 RPC takes for "no owner". */
const NO_OWNER_ID = '00000000-0000-0000-0000-000000000000';

export const EMPTY_LEAD_FILTERS: LeadFilters = {
  tagIds: [],
  leadStageIds: [],
  fromAd: null,
  metaStatus: null,
  countryCode: null,
  stageKind: null,
  owner: null,
  optedOut: null,
};

/** Filters only the 073/076 RPC can answer (the 062 one knows tags/country). */
export function needsLeadRpc(f: LeadFilters): boolean {
  return (
    f.leadStageIds.length > 0 ||
    f.fromAd !== null ||
    f.metaStatus !== null ||
    f.stageKind !== null ||
    f.owner !== null ||
    f.optedOut !== null
  );
}

/** Arguments of the `filter_contacts` RPC, paging left out. */
export function filterRpcArgs(f: LeadFilters, search: string, userId: string) {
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
  };
}

export function hasAnyLeadFilter(f: LeadFilters): boolean {
  return f.tagIds.length > 0 || f.countryCode !== null || needsLeadRpc(f);
}

export type BuiltInViewId = 'my_leads' | 'ad_leads' | 'follow_up' | 'meta_failed' | 'customers';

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
    { id: 'builtin:my_leads', builtIn: 'my_leads', name: '', filters: { ...EMPTY_LEAD_FILTERS, owner: OWNER_ME } },
    { id: 'builtin:ad_leads', builtIn: 'ad_leads', name: '', filters: { ...EMPTY_LEAD_FILTERS, fromAd: true } },
  ];
  const defaultStage = stages.find((s) => s.is_default);
  if (defaultStage) {
    views.push({
      id: 'builtin:follow_up',
      builtIn: 'follow_up',
      name: '',
      filters: { ...EMPTY_LEAD_FILTERS, fromAd: true, leadStageIds: [defaultStage.id] },
    });
  }
  views.push({
    id: 'builtin:meta_failed',
    builtIn: 'meta_failed',
    name: '',
    filters: { ...EMPTY_LEAD_FILTERS, metaStatus: 'failed' },
  });
  const purchase = stages.filter((s) => s.meta_event === 'Purchase').map((s) => s.id);
  if (purchase.length > 0) {
    views.push({
      id: 'builtin:customers',
      builtIn: 'customers',
      name: '',
      filters: { ...EMPTY_LEAD_FILTERS, leadStageIds: purchase },
    });
  }
  return views;
}

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Stored JSON (contact_views.filters) → LeadFilters, dropping anything unknown. */
export function filtersFromJson(raw: unknown): LeadFilters {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    tagIds: isStringArray(o.tag_ids) ? o.tag_ids : [],
    leadStageIds: isStringArray(o.lead_stage_ids) ? o.lead_stage_ids : [],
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
  };
}

export function filtersToJson(f: LeadFilters): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (f.tagIds.length) out.tag_ids = f.tagIds;
  if (f.leadStageIds.length) out.lead_stage_ids = f.leadStageIds;
  if (f.fromAd !== null) out.from_ad = f.fromAd;
  if (f.metaStatus) out.meta_status = f.metaStatus;
  if (f.countryCode) out.country_code = f.countryCode;
  if (f.stageKind) out.stage_kind = f.stageKind;
  if (f.owner) out.owner = f.owner;
  if (f.optedOut !== null) out.opted_out = f.optedOut;
  return out;
}

/** Same filters, ignoring order. Used to highlight the active view. */
export function sameFilters(a: LeadFilters, b: LeadFilters): boolean {
  const set = (x: string[]) => [...x].sort().join(',');
  return (
    set(a.tagIds) === set(b.tagIds) &&
    set(a.leadStageIds) === set(b.leadStageIds) &&
    a.fromAd === b.fromAd &&
    a.metaStatus === b.metaStatus &&
    a.countryCode === b.countryCode &&
    a.stageKind === b.stageKind &&
    a.owner === b.owner &&
    a.optedOut === b.optedOut
  );
}
