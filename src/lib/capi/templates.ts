import type { MetaEvent } from './events';

// ============================================================
// Ready-made lead stage sets, applied with apply_lead_stage_template
// (migration 072). The first stage is the default. Stage names are
// matched case-insensitively, so contacts in a stage both sets share
// stay where they are.
// ============================================================

export interface TemplateStage {
  name: string;
  color: string;
  meta_event: MetaEvent | null;
}

export const LEAD_STAGE_TEMPLATES = {
  general: [
    { name: 'New', color: '#3b82f6', meta_event: null },
    { name: 'Interested', color: '#f59e0b', meta_event: 'LeadSubmitted' },
    { name: 'Qualified', color: '#22c55e', meta_event: 'QualifiedLead' },
    { name: 'Customer', color: '#a855f7', meta_event: 'Purchase' },
    { name: 'Lost', color: '#ef4444', meta_event: null },
    { name: 'Junk', color: '#9ca3af', meta_event: null },
  ],
  real_estate: [
    { name: 'Enquiry', color: '#3b82f6', meta_event: null },
    { name: 'Interested', color: '#f59e0b', meta_event: 'LeadSubmitted' },
    { name: 'Site visit booked', color: '#22c55e', meta_event: 'QualifiedLead' },
    { name: 'Negotiation', color: '#14b8a6', meta_event: 'InitiateCheckout' },
    { name: 'Booked', color: '#a855f7', meta_event: 'Purchase' },
    { name: 'Lost', color: '#ef4444', meta_event: null },
    { name: 'Junk', color: '#9ca3af', meta_event: null },
  ],
  ecommerce: [
    { name: 'New', color: '#3b82f6', meta_event: null },
    { name: 'Browsing', color: '#f59e0b', meta_event: 'ViewContent' },
    { name: 'Added to cart', color: '#14b8a6', meta_event: 'AddToCart' },
    { name: 'Checkout', color: '#22c55e', meta_event: 'InitiateCheckout' },
    { name: 'Ordered', color: '#a855f7', meta_event: 'Purchase' },
    { name: 'Shipped', color: '#6366f1', meta_event: 'OrderShipped' },
    { name: 'Lost', color: '#ef4444', meta_event: null },
  ],
  education: [
    { name: 'Enquiry', color: '#3b82f6', meta_event: null },
    { name: 'Counselling done', color: '#f59e0b', meta_event: 'LeadSubmitted' },
    { name: 'Qualified', color: '#22c55e', meta_event: 'QualifiedLead' },
    { name: 'Enrolled', color: '#a855f7', meta_event: 'Purchase' },
    { name: 'Lost', color: '#ef4444', meta_event: null },
    { name: 'Junk', color: '#9ca3af', meta_event: null },
  ],
  services: [
    { name: 'New', color: '#3b82f6', meta_event: null },
    { name: 'Quote sent', color: '#f59e0b', meta_event: 'LeadSubmitted' },
    { name: 'Qualified', color: '#22c55e', meta_event: 'QualifiedLead' },
    { name: 'Won', color: '#a855f7', meta_event: 'Purchase' },
    { name: 'Lost', color: '#ef4444', meta_event: null },
    { name: 'Junk', color: '#9ca3af', meta_event: null },
  ],
} as const satisfies Record<string, readonly TemplateStage[]>;

export type LeadStageTemplateId = keyof typeof LEAD_STAGE_TEMPLATES;

export const LEAD_STAGE_TEMPLATE_IDS = Object.keys(LEAD_STAGE_TEMPLATES) as LeadStageTemplateId[];

export function isLeadStageTemplateId(value: unknown): value is LeadStageTemplateId {
  return typeof value === 'string' && (LEAD_STAGE_TEMPLATE_IDS as string[]).includes(value);
}
