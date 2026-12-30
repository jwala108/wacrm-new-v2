import type { AccountRole } from '@/lib/auth/roles';

import type { RawBrand } from '@/lib/brand/brand';

import type { Labels } from './names';
import { ALL_PARTS, FEATURES, PARENT, partInfo, type Feature, type FeatureState, type Part } from './registry';

/** What my_view() answers (migration 182). `hidden` is by scope: agency, a role, or a user id. */
export interface RawView {
  labels: Labels;
  /** Its own brand, else its agency's. */
  brand?: RawBrand | null;
  features: Partial<Record<string, FeatureState>>;
  hidden: Partial<Record<string, string[]>>;
}

export const EMPTY_VIEW: RawView = { labels: {}, features: {}, hidden: {} };

export interface Viewer {
  role: AccountRole | null;
  userId: string | null;
  /** The agency, with this client open: it sees what it hides. */
  visiting: boolean;
}

export type Closed = 'off' | 'agency' | 'owner';

export function featureState(raw: RawView, feature: Feature): FeatureState {
  const parent = PARENT[feature];
  if (parent && raw.features[parent] === 'off') return 'off';
  return raw.features[feature] ?? 'on';
}

/** Why each part that this person does not see is not there. */
export function closedParts(raw: RawView, viewer: Viewer): Map<Part, Closed> {
  const closed = new Map<Part, Closed>();
  // A member's own set replaces the one of their role. The owner sees all.
  const own = viewer.visiting || viewer.role === 'owner' || !viewer.role
    ? []
    : raw.hidden[viewer.userId ?? ''] ?? raw.hidden[viewer.role] ?? [];
  for (const part of ALL_PARTS) {
    const needs = partInfo(part).needs?.map((f) => featureState(raw, f));
    if (needs?.every((s) => s === 'off')) closed.set(part, 'off');
    else if (!viewer.visiting && (needs?.every((s) => s !== 'on') || raw.hidden.agency?.includes(part))) closed.set(part, 'agency');
    else if (own.includes(part)) closed.set(part, 'owner');
  }
  return closed;
}

/** The features this person can use on screen. */
export function usableFeatures(raw: RawView, viewer: Viewer): Set<Feature> {
  return new Set(FEATURES.filter((f) => {
    const state = featureState(raw, f);
    return state === 'on' || (state === 'hidden' && viewer.visiting);
  }));
}

/** The part a page belongs to, most specific first, so that its address is shut as well. */
const PAGES: [string, Part][] = [
  ['/inbox', 'menu.inbox'],
  ['/contacts', 'menu.contacts'],
  ['/tasks', 'menu.tasks'],
  ['/store', 'menu.store'],
  ['/ads/reports', 'ads.reports'],
  ['/ads/audiences', 'ads.audiences'],
  ['/ads/rules', 'ads.rules'],
  ['/ads/landing-pages', 'ads.landing'],
  ['/ads', 'ads.now'],
  ['/broadcasts/templates', 'campaigns.templates'],
  ['/broadcasts', 'campaigns.broadcasts'],
  ['/drip-campaigns', 'campaigns.drip'],
  ['/automations', 'ai.automations'],
  ['/flows', 'ai.flows'],
  ['/agents/calling', 'ai.calling'],
  ['/agents', 'menu.ai'],
];
const MENU_OF: Record<string, Part> = { ads: 'menu.ads', campaigns: 'menu.campaigns', ai: 'menu.ai' };

/** Why this page is shut for the person, or null when it is open. */
export function pageClosed(closed: Map<Part, Closed>, path: string): Closed | null {
  const page = PAGES.find(([start]) => path === start || path.startsWith(`${start}/`));
  if (!page) return null;
  const menu = MENU_OF[page[1].split('.')[0]];
  return closed.get(page[1]) ?? (menu && closed.get(menu)) ?? null;
}

/** The parts inside a page of Settings; it is shut when all of them are. */
const SETTINGS: Record<string, Part[]> = {
  members: ['settings.members'],
  stages: ['settings.stages', 'settings.tags', 'settings.fields'],
  billing: ['settings.billing'],
  whatsapp: ['settings.whatsapp'],
  'meta-pages': ['settings.pages'],
  'ad-events': ['settings.events'],
  api: ['settings.api'],
};

export function settingsClosed(closed: Map<Part, Closed>, section: string): Closed | null {
  const parts = SETTINGS[section] ?? [];
  return parts.length && parts.every((p) => closed.has(p)) ? closed.get(parts[0])! : null;
}

/** The same for a link inside the app. */
export function hrefClosed(closed: Map<Part, Closed>, href: string): boolean {
  const { pathname, searchParams } = new URL(href, 'http://app');
  return Boolean(pathname === '/settings' ? settingsClosed(closed, searchParams.get('tab') ?? '') : pageClosed(closed, pathname));
}
