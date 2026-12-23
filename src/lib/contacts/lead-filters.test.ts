import { describe, expect, it } from 'vitest';
import type { LeadStage } from '@/types';
import {
  EMPTY_LEAD_FILTERS,
  builtInViews,
  filterRpcArgs,
  filtersFromJson,
  filtersToJson,
  hasAnyLeadFilter,
  needsLeadRpc,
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
  it('knows which filters need the 073 RPC', () => {
    expect(needsLeadRpc(EMPTY_LEAD_FILTERS)).toBe(false);
    expect(needsLeadRpc({ ...EMPTY_LEAD_FILTERS, tagIds: ['t'] })).toBe(false);
    expect(hasAnyLeadFilter({ ...EMPTY_LEAD_FILTERS, tagIds: ['t'] })).toBe(true);
    expect(needsLeadRpc({ ...EMPTY_LEAD_FILTERS, fromAd: false })).toBe(true);
    expect(needsLeadRpc({ ...EMPTY_LEAD_FILTERS, metaStatus: 'failed' })).toBe(true);
    expect(needsLeadRpc({ ...EMPTY_LEAD_FILTERS, stageKind: 'open' })).toBe(true);
  });

  it('builds quick views from the account stages', () => {
    const views = builtInViews([
      stage('new', { is_default: true }),
      stage('won', { meta_event: 'Purchase' }),
    ]);
    expect(views.map((v) => v.builtIn)).toEqual(['my_leads', 'ad_leads', 'follow_up', 'meta_failed', 'customers']);
    expect(views[2].filters).toMatchObject({ fromAd: true, leadStageIds: ['new'] });
    expect(views[4].filters.leadStageIds).toEqual(['won']);
  });

  it('skips views the stages cannot support', () => {
    expect(builtInViews([stage('x')]).map((v) => v.builtIn)).toEqual(['my_leads', 'ad_leads', 'meta_failed']);
  });

  it('round-trips through JSON and drops junk', () => {
    const f = { ...EMPTY_LEAD_FILTERS, leadStageIds: ['s'], fromAd: true, metaStatus: 'not_sent' as const, stageKind: 'closed' as const, owner: 'me', optedOut: false };
    expect(filtersFromJson(filtersToJson(f))).toEqual(f);
    expect(filtersFromJson({ meta_status: 'bogus', from_ad: 'yes', tag_ids: [1], stage_kind: 'nope', owner: 'x,y' })).toEqual(EMPTY_LEAD_FILTERS);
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
});
