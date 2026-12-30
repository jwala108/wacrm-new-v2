/**
 * What an agency can switch per client, and which parts of the screen can be
 * hidden. The menu, Settings, the dashboard, the lead panel and both editors
 * read this one list. The feature keys are also in feature_switches()
 * (migration 182), which stops a feature that is off.
 */
export const FEATURE_GROUPS = {
  ai: ['ai_replies', 'lead_qualifier', 'lead_score', 'ai_calling'],
  automatic: ['automations', 'flows'],
  sending: ['broadcasts', 'drip', 'date_messages'],
  ads: ['ads', 'ad_reports', 'audiences', 'ad_rules', 'landing_pages'],
  events: ['capi', 'google_ads'],
  store: ['store', 'store_payments', 'store_documents'],
  channels: ['lead_forms', 'messenger', 'instagram', 'comments'],
  team: ['lead_sharing', 'deals', 'export', 'api_keys', 'branding'],
} as const;

export type FeatureGroup = keyof typeof FEATURE_GROUPS;
export type Feature = (typeof FEATURE_GROUPS)[FeatureGroup][number];
export const FEATURES = Object.values(FEATURE_GROUPS).flat() as Feature[];
export type FeatureState = 'on' | 'hidden' | 'off';

/** Without the ads page there are no reports, audiences and rules either, and so on. */
export const PARENT: Partial<Record<Feature, Feature>> = { ad_reports: 'ads', audiences: 'ads', ad_rules: 'ads', store_payments: 'store', store_documents: 'store' };

interface PartInfo {
  /** Gone when none of these features can be seen. */
  needs?: readonly Feature[];
  /** An agency can hide it from the whole client. */
  agency?: true;
}

/**
 * Every part that can be hidden, by the place it is in. What must always be
 * seen is not here: name and number, lead stage, "Reply pending", the "no
 * offers" line, "What to do today", Dashboard, Settings, a person's own
 * profile, notifications and security, and templates beside the message box.
 */
export const PARTS = {
  menu: {
    inbox: {},
    contacts: {},
    tasks: { agency: true },
    store: { needs: ['store'], agency: true },
    ads: { needs: ['ads', 'landing_pages'], agency: true },
    campaigns: { agency: true },
    ai: { agency: true },
  },
  list: { quick: {}, more: {}, tags: {}, pin: {}, source: {}, handler: {}, call: {} },
  chat: { score: { needs: ['lead_score'] }, call: {}, assign: {}, block: {}, date: { needs: ['date_messages'] } },
  thread: { ad: {}, form: {}, notes: {}, old: {} },
  composer: { ai: {}, quick: {}, file: {}, voice: {}, interactive: {}, item: { needs: ['store'] } },
  lead: {
    score: { needs: ['lead_score'] },
    tags: {},
    source: {},
    followup: {},
    care: {},
    calls: { needs: ['ai_calling'] },
    orders: { needs: ['store'] },
    notes: {},
    origin: {},
    form: {},
    details: {},
    deals: { needs: ['deals'] },
    history: {},
  },
  column: {
    added: {}, phone: {}, email: {}, company: {}, tags: {}, source: {}, stage: {},
    score: { needs: ['lead_score'] }, last: {}, event: { needs: ['capi', 'google_ads'] }, owner: {}, task: {},
  },
  contacts: {
    board: {}, import: {}, export: { needs: ['export'] }, fields: {}, trash: {}, template: {}, transfer: {},
    event: { needs: ['capi', 'google_ads'] },
  },
  tasks: { needs: {}, unmessaged: {} },
  dash: {
    works: {},
    store: { needs: ['store'], agency: true },
    stages: { agency: true },
    needs: { agency: true },
    hot: { needs: ['lead_score'], agency: true },
    places: { agency: true },
    leads: { agency: true },
    replies: { agency: true },
    events: { needs: ['capi', 'google_ads'], agency: true },
    sources: { agency: true },
    score: { needs: ['lead_score'], agency: true },
    plan: { agency: true },
    ads: { needs: ['ad_reports'], agency: true },
  },
  ads: {
    now: { needs: ['ads'] },
    reports: { needs: ['ad_reports'] },
    audiences: { needs: ['audiences'] },
    rules: { needs: ['ad_rules'] },
    landing: { needs: ['landing_pages'] },
  },
  campaigns: { broadcasts: { needs: ['broadcasts'] }, drip: { needs: ['drip', 'date_messages'] }, templates: {} },
  ai: {
    knowledge: {}, talks: {}, stages: { needs: ['lead_qualifier'] }, score: { needs: ['lead_score'] }, handover: {}, first: {},
    connection: {}, quick: {}, automations: { needs: ['automations'] }, flows: { needs: ['flows'] }, calling: { needs: ['ai_calling'] }, exam: {}, lab: {}, test: {}, usage: {},
  },
  settings: {
    appearance: {},
    business: { agency: true },
    members: {},
    sharing: { needs: ['lead_sharing'], agency: true },
    stages: { agency: true },
    tags: { agency: true },
    fields: { agency: true },
    billing: { agency: true },
    whatsapp: { agency: true },
    pages: { needs: ['lead_forms', 'messenger', 'instagram', 'comments'], agency: true },
    events: { needs: ['capi', 'google_ads'], agency: true },
    api: { needs: ['api_keys'], agency: true },
  },
} as const satisfies Record<string, Record<string, PartInfo>>;

export type PartArea = keyof typeof PARTS;
export type Part = { [A in PartArea]: `${A}.${Extract<keyof (typeof PARTS)[A], string>}` }[PartArea];

export const PART_AREAS = Object.keys(PARTS) as PartArea[];
export const partsOf = (area: PartArea): Part[] => Object.keys(PARTS[area]).map((key) => `${area}.${key}` as Part);
export const ALL_PARTS = PART_AREAS.flatMap(partsOf);

export function partInfo(part: Part): PartInfo {
  const [area, key] = part.split('.') as [PartArea, string];
  return (PARTS[area] as Record<string, PartInfo>)[key];
}

export const isPart = (value: unknown): value is Part => ALL_PARTS.includes(value as Part);
export const isFeature = (value: unknown): value is Feature => FEATURES.includes(value as Feature);
export const AGENCY_PARTS = ALL_PARTS.filter((part) => partInfo(part).agency);
