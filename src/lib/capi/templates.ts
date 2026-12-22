import type { MetaEvent } from './events';
import type { LeadStageKind } from '@/types';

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
  kind: LeadStageKind;
}

export const LEAD_STAGE_TEMPLATES = {
  general: [
    { name: 'New', color: '#3b82f6', meta_event: null, kind: 'open' },
    { name: 'Interested', color: '#f59e0b', meta_event: 'LeadSubmitted', kind: 'open' },
    { name: 'Qualified', color: '#22c55e', meta_event: 'QualifiedLead', kind: 'open' },
    { name: 'Customer', color: '#a855f7', meta_event: 'Purchase', kind: 'closed' },
    { name: 'Lost', color: '#ef4444', meta_event: null, kind: 'closed' },
    { name: 'Junk', color: '#9ca3af', meta_event: null, kind: 'closed' },
  ],
  real_estate: [
    { name: 'Enquiry', color: '#3b82f6', meta_event: null, kind: 'open' },
    { name: 'Interested', color: '#f59e0b', meta_event: 'LeadSubmitted', kind: 'open' },
    { name: 'Site visit booked', color: '#22c55e', meta_event: 'QualifiedLead', kind: 'open' },
    { name: 'Negotiation', color: '#14b8a6', meta_event: 'InitiateCheckout', kind: 'open' },
    { name: 'Booked', color: '#a855f7', meta_event: 'Purchase', kind: 'closed' },
    { name: 'Lost', color: '#ef4444', meta_event: null, kind: 'closed' },
    { name: 'Junk', color: '#9ca3af', meta_event: null, kind: 'closed' },
  ],
  ecommerce: [
    { name: 'New', color: '#3b82f6', meta_event: null, kind: 'open' },
    { name: 'Browsing', color: '#f59e0b', meta_event: 'ViewContent', kind: 'open' },
    { name: 'Added to cart', color: '#14b8a6', meta_event: 'AddToCart', kind: 'open' },
    { name: 'Checkout', color: '#22c55e', meta_event: 'InitiateCheckout', kind: 'open' },
    { name: 'Ordered', color: '#a855f7', meta_event: 'Purchase', kind: 'closed' },
    { name: 'Shipped', color: '#6366f1', meta_event: 'OrderShipped', kind: 'closed' },
    { name: 'Lost', color: '#ef4444', meta_event: null, kind: 'closed' },
  ],
  education: [
    { name: 'Enquiry', color: '#3b82f6', meta_event: null, kind: 'open' },
    { name: 'Counselling done', color: '#f59e0b', meta_event: 'LeadSubmitted', kind: 'open' },
    { name: 'Qualified', color: '#22c55e', meta_event: 'QualifiedLead', kind: 'open' },
    { name: 'Enrolled', color: '#a855f7', meta_event: 'Purchase', kind: 'closed' },
    { name: 'Lost', color: '#ef4444', meta_event: null, kind: 'closed' },
    { name: 'Junk', color: '#9ca3af', meta_event: null, kind: 'closed' },
  ],
  services: [
    { name: 'New', color: '#3b82f6', meta_event: null, kind: 'open' },
    { name: 'Quote sent', color: '#f59e0b', meta_event: 'LeadSubmitted', kind: 'open' },
    { name: 'Qualified', color: '#22c55e', meta_event: 'QualifiedLead', kind: 'open' },
    { name: 'Won', color: '#a855f7', meta_event: 'Purchase', kind: 'closed' },
    { name: 'Lost', color: '#ef4444', meta_event: null, kind: 'closed' },
    { name: 'Junk', color: '#9ca3af', meta_event: null, kind: 'closed' },
  ],
} as const satisfies Record<string, readonly TemplateStage[]>;

export type LeadStageTemplateId = keyof typeof LEAD_STAGE_TEMPLATES;

export const LEAD_STAGE_TEMPLATE_IDS = Object.keys(LEAD_STAGE_TEMPLATES) as LeadStageTemplateId[];

export function isLeadStageTemplateId(value: unknown): value is LeadStageTemplateId {
  return typeof value === 'string' && (LEAD_STAGE_TEMPLATE_IDS as string[]).includes(value);
}
