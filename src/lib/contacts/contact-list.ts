import type { LeadScore } from '@/lib/ai/lead-score';
import { shortAge } from '@/lib/inbox/row-status';
import type { Contact, LeadStage } from '@/types';

/** What `list_contacts()` (migration 098) says about a contact's chat. */
export interface ContactChat {
  /** Null while there is no chat. */
  id: string | null;
  /** The last message or phone call; null: nobody has talked to this lead yet. */
  last_at: string | null;
  last_from: 'customer' | 'us' | null;
  waiting: boolean;
  /** Until when we may write anything we like. */
  window_ends_at: string | null;
  /** Null: the chat does not say anything yet. */
  score: LeadScore | null;
  last_text: string | null;
  /** The next open task or the planned message, whichever comes first (migration 140). */
  next_at: string | null;
  /** What all leads that were found are worth together, not only this one. */
  total_value: number;
}

const STUCK_AFTER_DAYS = 14;

/** "22d" for a lead that has not moved on for long; null while all is well. */
export function stuckFor(
  contact: Pick<Contact, 'lead_stage_changed_at' | 'created_at'>,
  stage: LeadStage | undefined,
  now: number,
  locale: string,
): string | null {
  if (!stage || stage.kind === 'closed' || stage.meta_event === 'Purchase') return null;
  const since = contact.lead_stage_changed_at ?? contact.created_at;
  return now - Date.parse(since) >= STUCK_AFTER_DAYS * 86_400_000 ? shortAge(since, now, locale) : null;
}
