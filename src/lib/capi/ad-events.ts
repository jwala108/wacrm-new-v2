import { clickKind, isMetaEvent, type ClickKind } from './events';
import type { LeadStage } from '@/types';

/** One row of Settings > Ad events > Event list (ad_events, migration 106). */
export interface AdEvent {
  id: string;
  platform: 'meta' | 'google';
  /** Meta: the event name that is sent. Google: the ID of the conversion. */
  name: string | null;
  /** Google only: the name of the conversion. */
  label: string | null;
  is_on: boolean;
  is_default: boolean;
}

/** The columns of the Stages table, in order. */
export const EVENT_KINDS = ['ctwa', 'form', 'web', 'google'] as const satisfies readonly ClickKind[];

export const eventTitle = (event: AdEvent) => event.label ?? event.name ?? '';

/** Meta takes only its own fixed names for click-to-WhatsApp ads. */
export const kindsOf = (event: AdEvent): ClickKind[] =>
  event.platform === 'google' ? ['google'] : isMetaEvent(event.name) ? ['ctwa', 'form', 'web'] : ['form', 'web'];

/** What a stage keeps for this event: Meta's name, or the row of a Google conversion. */
export const eventValue = (event: AdEvent) => (event.platform === 'google' ? event.id : (event.name ?? ''));

/** The event a stage sends for leads of this kind; '' for none. */
export function stageChoice(stage: LeadStage, kind: ClickKind): string {
  if (kind === 'ctwa') return stage.meta_event_enabled !== false ? (stage.meta_event ?? '') : '';
  return (kind === 'form' ? stage.form_event : kind === 'web' ? stage.web_event : stage.google_event) ?? '';
}

/**
 * The columns to save for a choice. "Do not send" on click-to-WhatsApp keeps
 * meta_event: 'Purchase' there is also how the CRM knows a customer.
 */
export function choiceColumns(kind: ClickKind, value: string): Partial<LeadStage> {
  if (kind === 'ctwa') {
    return value ? { meta_event: value as LeadStage['meta_event'], meta_event_enabled: true } : { meta_event_enabled: false };
  }
  return { [kind === 'form' ? 'form_event' : kind === 'web' ? 'web_event' : 'google_event']: value || null };
}

/** The company that hears about a lead with this click. */
export const platformOf = (click: string | null | undefined): AdEvent['platform'] | null => {
  const kind = clickKind(click);
  return kind && (kind === 'google' ? 'google' : 'meta');
};
