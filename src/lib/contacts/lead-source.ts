/** Where a lead came from, as saved on the contact (migrations 094 and 104). */
export const LEAD_SOURCES = [
  'meta',
  'google',
  'whatsapp',
  'instagram',
  'messenger',
  'website',
  'referral',
  'walkin',
  'manual',
  'import',
  'api',
  'other',
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

/** What a person can choose; the app itself sets the rest. */
export const PICKED_SOURCES: readonly LeadSource[] = [
  'manual',
  'google',
  'referral',
  'website',
  'walkin',
  'other',
];
