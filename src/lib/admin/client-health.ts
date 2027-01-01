// What is wrong with one account, worst first, from what agency_clients()
// (migration 204) already has in the database.

import { PARENT, type Feature, type FeatureState } from '@/lib/features/registry';
import type { StopReason } from '@/lib/whatsapp/health-watch';

export interface RawHealth {
  whatsapp: {
    status: string; alert: StopReason | null; since: string | null; detail: string | null; error: string | null; ownApp: boolean;
  } | null;
  ai: { on: boolean; replies: number } | null;
  pages: { name: string; instagram: string | null; leads: string | null; since: string | null; messages: string | null; comments: string | null }[];
  adAccount: string | null;
  googleAds: boolean;
  events: { on: boolean; failed: boolean | null; error: string | null; at: string | null } | null;
  store: { on: boolean; problem: string | null } | null;
}

export type ProblemKey =
  | 'blocked' | 'whatsappStopped' | 'pageLeads' | 'pageMessages' | 'pageComments' | 'events' | 'store'
  | 'whatsappOff' | 'aiOff' | 'neverSignedIn' | 'planLate';

export interface Problem {
  key: ProblemKey;
  /** stopped: it worked, or should, and does not. setup: never finished. */
  level: 'stopped' | 'setup';
  since?: string | null;
  /** Meta's or the store's own words. */
  detail?: string | null;
  /** For whatsappStopped. */
  reason?: StopReason;
  /** The Facebook Page. */
  page?: string;
  /** Where in the client's CRM it is put right. */
  fix?: string;
}

export interface HealthInput {
  blockedSince: string | null;
  lastLoginAt: string | null;
  features: Partial<Record<string, FeatureState>>;
  health: RawHealth;
}

/** What the agency or the platform switched off is not a problem. */
export function clientProblems({ blockedSince, lastLoginAt, features, health }: HealthInput): Problem[] {
  if (blockedSince) return [{ key: 'blocked', level: 'stopped', since: blockedSince }];
  const on = (...any: Feature[]) => any.some((f) => features[f] !== 'off' && features[PARENT[f] ?? f] !== 'off');
  const { whatsapp, ai, pages, events, store } = health;
  const connected = whatsapp?.status === 'connected';
  const out: Problem[] = [];

  if (connected && whatsapp.alert) {
    out.push({ key: 'whatsappStopped', level: 'stopped', reason: whatsapp.alert, since: whatsapp.since, detail: whatsapp.detail, fix: '/settings?tab=whatsapp' });
  }
  for (const p of pages) {
    const fix = '/settings?tab=meta-pages';
    if (p.leads && on('lead_forms')) out.push({ key: 'pageLeads', level: 'stopped', page: p.name, detail: p.leads, since: p.since, fix });
    if (p.messages && on('messenger', 'instagram')) out.push({ key: 'pageMessages', level: 'stopped', page: p.name, detail: p.messages, fix });
    if (p.comments && on('comments')) out.push({ key: 'pageComments', level: 'stopped', page: p.name, detail: p.comments, fix });
  }
  if (events?.on && events.failed && on('capi')) {
    out.push({ key: 'events', level: 'stopped', since: events.at, detail: events.error, fix: '/settings?tab=ad-events' });
  }
  if (store?.on && store.problem && on('store_payments')) {
    out.push({ key: 'store', level: 'stopped', detail: store.problem, fix: '/store' });
  }

  if (!connected) out.push({ key: 'whatsappOff', level: 'setup', detail: whatsapp?.error, fix: '/settings?tab=whatsapp' });
  if (!ai?.on && on('ai_replies')) out.push({ key: 'aiOff', level: 'setup', fix: '/agents' });
  if (!lastLoginAt) out.push({ key: 'neverSignedIn', level: 'setup' });
  return out;
}

export type ClientState = 'good' | 'setup' | 'stopped';

/** Problems come worst first. */
export const stateOf = (problems: Problem[]): ClientState => problems[0]?.level ?? 'good';
