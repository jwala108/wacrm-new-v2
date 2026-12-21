import type { CapiEventStatus } from '@/types';

import { isWithinClickWindow } from './events';

// ============================================================
// One plain-language hint about the account's recent Conversions API
// events, shown in Settings so a broken setup is noticed without
// opening Events Manager. Pure: give it the latest log rows.
// ============================================================

export type EventHealthHint =
  | 'token' //       Meta says the access token is invalid/expired (190)
  | 'permission' //  token lacks whatsapp_business_manage_events / dataset not linked
  | 'window' //      events went stale before they could be sent
  | 'failing' //     most recent events failed for another reason
  | 'late_click' //  sent, but marked 7+ days after the ad click: no ad credit
  | 'organic' //     nearly nothing came from an ad, so nothing is sent
  | 'test_mode' //   events are going to Test events, not counting for ads
  | null;

export interface HealthRow {
  status: CapiEventStatus;
  error_message: string | null;
  event_time?: string | null;
  click_at?: string | null;
}

export function eventHealthHint(
  rows: HealthRow[],
  opts: { testEventCode?: string | null } = {},
): EventHealthHint {
  const recent = rows.slice(0, 20);
  const failed = recent.filter((r) => r.status === 'failed');
  const sent = recent.filter((r) => r.status === 'sent');

  if (failed.length > 0 && failed.length >= sent.length) {
    const messages = failed.map((r) => r.error_message ?? '');
    if (messages.some((m) => m.startsWith('[190]'))) return 'token';
    if (messages.some((m) => m.startsWith('[10]') || m.startsWith('[200]'))) return 'permission';
    if (messages.some((m) => m.includes('older than 7 days'))) return 'window';
    return 'failing';
  }

  if (sent.length > 0 && opts.testEventCode) return 'test_mode';

  // Meta accepts these, but credits no ad: the lead was marked too late.
  const late = sent.filter(
    (r) => r.event_time && !isWithinClickWindow(r.click_at, new Date(r.event_time))
  ).length;
  if (late >= 3 && late * 2 >= sent.length) return 'late_click';

  const skipped = recent.filter((r) => r.status === 'skipped_no_clid').length;
  if (recent.length >= 5 && skipped / recent.length >= 0.8) return 'organic';

  return null;
}
