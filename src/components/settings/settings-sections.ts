import {
  KeyRound,
  LayoutGrid,
  ListChecks,
  Megaphone,
  PlugZap,
  RadioTower,
  ReceiptIndianRupee,
  User,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';

export const SETTINGS_SECTIONS = [
  'overview',
  'account',
  'members',
  'stages',
  'billing',
  'whatsapp',
  'meta-pages',
  'ad-events',
  'api',
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** `connections` and `billing` are only in the menu of the owner and admins. */
export const SECTION_META: Record<
  SettingsSection,
  { icon: LucideIcon; group: 'top' | 'you' | 'business' | 'connections' }
> = {
  overview: { icon: LayoutGrid, group: 'top' },
  account: { icon: User, group: 'you' },
  members: { icon: UsersRound, group: 'business' },
  stages: { icon: ListChecks, group: 'business' },
  billing: { icon: ReceiptIndianRupee, group: 'business' },
  whatsapp: { icon: PlugZap, group: 'connections' },
  'meta-pages': { icon: Megaphone, group: 'connections' },
  'ad-events': { icon: RadioTower, group: 'connections' },
  api: { icon: KeyRound, group: 'connections' },
};

export const RAIL_GROUPS = ['top', 'you', 'business', 'connections'] as const;

export const ACCOUNT_VIEWS = ['profile', 'notifications', 'security', 'appearance', 'business', 'customise'] as const;
export type AccountView = (typeof ACCOUNT_VIEWS)[number];
export const STAGE_VIEWS = ['stages', 'tags', 'fields'] as const;
export type StageView = (typeof STAGE_VIEWS)[number];

export const AD_EVENT_VIEWS = ['events', 'stages', 'list', 'connect'] as const;
export const BILLING_VIEWS = ['overview', 'whatsapp', 'ai', 'calling'] as const;
export type BillingView = (typeof BILLING_VIEWS)[number];

export type AdEventView = (typeof AD_EVENT_VIEWS)[number];

/** Pages that are now a part of another one; their links are saved in many places. */
const MOVED: Record<string, { section: SettingsSection; view: string }> = {
  profile: { section: 'account', view: 'profile' },
  security: { section: 'account', view: 'security' },
  appearance: { section: 'account', view: 'appearance' },
  inbox: { section: 'account', view: 'business' },
  deals: { section: 'account', view: 'business' },
  fields: { section: 'stages', view: 'tags' },
  tags: { section: 'stages', view: 'tags' },
  'custom-fields': { section: 'stages', view: 'fields' },
  conversions: { section: 'stages', view: 'stages' },
};

/** Pages that left Settings. */
export const LEFT_SETTINGS: Record<string, string> = {
  templates: '/broadcasts/templates',
  'quick-replies': '/agents?tab=setup&section=quick-replies',
};

/** The page a `?tab=` stands for, and the part of it an old link meant. Unknown: the overview. */
export function resolveSection(raw: string | null): { section: SettingsSection; view: string | null } {
  if (raw && Object.hasOwn(MOVED, raw)) return MOVED[raw];
  const section = SETTINGS_SECTIONS.find((s) => s === raw);
  return { section: section ?? 'overview', view: null };
}

export function pickView<T extends string>(views: readonly T[], raw: string | null): T {
  return views.find((v) => v === raw) ?? views[0];
}
