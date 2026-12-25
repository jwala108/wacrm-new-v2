import type { LeadStage } from '@/types';

/** Why a lead was closed (contacts.closed_reason, migration 140). */
export const CLOSED_REASONS = ['not_interested', 'wrong_number', 'no_whatsapp', 'too_expensive', 'other'] as const;
export type ClosedReason = (typeof CLOSED_REASONS)[number];

// Stage names are the business's own; these are how they usually call them.
const NAMES: Partial<Record<ClosedReason, RegExp>> = {
  wrong_number: /junk|spam|invalid|wrong|fake|bad/i,
  not_interested: /lost|not interested|drop|dead|cancel/i,
};

/** The account's stage for a lead closed for this reason; null without one. */
export function stageFor<T extends Pick<LeadStage, 'name' | 'kind' | 'meta_event'>>(reason: ClosedReason, stages: T[]): T | null {
  const ends = stages.filter((s) => s.kind === 'closed' && s.meta_event !== 'Purchase');
  return ends.find((s) => NAMES[reason]?.test(s.name)) ?? ends[0] ?? null;
}
