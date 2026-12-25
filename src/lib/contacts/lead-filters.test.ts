import { describe, expect, it } from 'vitest';
import type { LeadStage } from '@/types';
import {
  EMPTY_LEAD_FILTERS,
  builtInViews,
  filterRpcArgs,
  filtersFromJson,
  filtersToJson,
  hasAnyLeadFilter,
  nextSort,
  sameFilters,
} from './lead-filters';

const stage = (id: string, extra: Partial<LeadStage> = {}): LeadStage => ({
  id,
  account_id: 'a',
  name: id,
  color: '#000000',
  position: 0,
  meta_event: null,
  meta_event_enabled: true,
  kind: 'open',
  is_default: false,
  created_at: '',
  ...extra,
});

describe('lead filters', () => {
  it('knows when any filter is on', () => {
    expect(hasAnyLeadFilter(EMPTY_LEAD_FILTERS)).toBe(false);
    expect(hasAnyLeadFilter({ ...EMPTY_LEAD_FILTERS, tagIds: ['t'] })).toBe(true);
    expect(hasAnyLeadFilter({ ...EMPTY_LEAD_FILTERS, fromAd: false })).toBe(true);
    expect(hasAnyLeadFilter({ ...EMPTY_LEAD_FILTERS, waiting: false })).toBe(true);
  });

  it('builds quick views from the account stages', () => {
    const views = builtInViews([
      stage('new', { is_default: true }),
      stage('won', { meta_event: 'Purchase' }),
    ]);
    expect(views.map((v) => v.builtIn)).toEqual(['all', 'waiting', 'my_leads', 'ad_leads', 'check_source', 'meta_failed', 'customers', 'opted_out']);
    expect(views[3].filters.sources).toEqual(['meta', 'google']);
    expect(views[6].filters.leadStageIds).toEqual(['won']);
    expect(views[7].filters.optedOut).toBe(true);
  });

  it('skips views the stages cannot support', () => {
    expect(builtInViews([stage('x')]).map((v) => v.builtIn)).toEqual(['all', 'waiting', 'my_leads', 'ad_leads', 'check_source', 'meta_failed', 'opted_out']);
  });

  it('round-trips through JSON and drops junk', () => {
    const f = { ...EMPTY_LEAD_FILTERS, leadStageIds: ['s'], sources: ['meta' as const, 'google' as const], added: '2026-12-01..', waiting: true, fromAd: true, metaStatus: 'not_sent' as const, stageKind: 'closed' as const, owner: 'me', optedOut: false };
    expect(filtersFromJson(filtersToJson(f))).toEqual(f);
    expect(filtersFromJson({ meta_status: 'bogus', sources: ['nope'], added: 'soon', waiting: 1, from_ad: 'yes', tag_ids: [1], stage_kind: 'nope', owner: 'x,y' })).toEqual(EMPTY_LEAD_FILTERS);
    expect(filtersFromJson(null)).toEqual(EMPTY_LEAD_FILTERS);
  });

  it('turns "me" and "nobody" into ids for the RPC', () => {
    const owner = (value: string | null) =>
      filterRpcArgs({ ...EMPTY_LEAD_FILTERS, owner: value }, '', 'user-1').p_owner_id;
    expect(owner('me')).toBe('user-1');
    expect(owner('none')).toBe('00000000-0000-0000-0000-000000000000');
    expect(owner('user-2')).toBe('user-2');
    expect(owner(null)).toBeNull();
  });

  it('compares filters ignoring order', () => {
    expect(
      sameFilters({ ...EMPTY_LEAD_FILTERS, tagIds: ['a', 'b'] }, { ...EMPTY_LEAD_FILTERS, tagIds: ['b', 'a'] }),
    ).toBe(true);
    expect(sameFilters(EMPTY_LEAD_FILTERS, { ...EMPTY_LEAD_FILTERS, fromAd: true })).toBe(false);
  });

  it('sorts times newest first, the rest from the start, and turns round on the second click', () => {
    const first = nextSort({ by: 'added', desc: true }, 'task');
    expect(first).toEqual({ by: 'task', desc: false });
    expect(nextSort(first, 'task')).toEqual({ by: 'task', desc: true });
    expect(nextSort(first, 'last')).toEqual({ by: 'last', desc: true });
  });
});

describe('filters by lead form', () => {
  it('asks the database for the form and a custom field, taking % and _ as they are', () => {
    const f = { ...EMPTY_LEAD_FILTERS, formId: '7001', platform: 'ig' as const, field: { id: 'x', value: '50%_a' } }
    expect(filterRpcArgs(f, '', 'me').p_form).toEqual({ form_id: '7001', platform: 'ig', field_id: 'x', value: '50\\%\\_a' })
    expect(filterRpcArgs(EMPTY_LEAD_FILTERS, '', 'me').p_form).toBeNull()
  })

  it('keeps them in a saved view', () => {
    const f = { ...EMPTY_LEAD_FILTERS, formId: '7001', campaignId: '8001', field: { id: '11111111-1111-1111-1111-111111111111', value: 'Pune' } }
    expect(filtersFromJson(filtersToJson(f))).toEqual(f)
    expect(filtersFromJson({ form_id: "x' OR", platform: 'tv', field: { id: 'no' } })).toEqual(EMPTY_LEAD_FILTERS)
  })
})
