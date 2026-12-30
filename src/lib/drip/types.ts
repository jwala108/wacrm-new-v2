import { browserTimeZone } from '@/lib/automations/time-of-day'
import type { Contact } from '@/types'
import type { DripMessage } from './message'

// Rows of migration 089, as the pages read them.

export interface DripStep {
  wait_days: number
  message: DripMessage | null
}

export interface DripCampaign {
  id: string
  account_id: string
  name: string
  status: 'draft' | 'on' | 'off'
  steps: DripStep[]
  stage_ids: string[]
  include_quiet: boolean
  stop_on_stage_change: boolean
  /** 0 = Sunday. */
  send_days: number[]
  send_from: string
  send_to: string
  timezone: string
  restart_after_days: number | null
  problem: string | null
  created_at: string
}

export interface FollowUpSettings {
  account_id: string
  enabled: boolean
  message: DripMessage | null
  send_time: string
  timezone: string
}

export type NeedReason =
  | 'no_reply'
  | 'unanswered'
  | 'not_delivered'
  | 'opted_out'
  | 'taken_out'
  | 'quiet_again'
  | 'no_contact'
  | 'date_no_reply'
  | 'already_chatting'
  | 'other_date'
  | 'payment_due'
  | 'documents_due'
  | 'documents_in'
  | 'refund_due'
  | 'order_check'

export interface Need {
  id: string
  contact_id: string
  conversation_id: string | null
  reason: NeedReason
  detail: string | null
  created_at: string
  contact: Pick<Contact, 'id' | 'name' | 'phone' | 'email' | 'company'> & { opted_out_at: string | null }
}

export interface Enrollment {
  id: string
  contact_id: string
  status: 'waiting' | 'replied' | 'ended'
  end_reason: 'no_reply' | 'opted_out' | 'stage' | 'taken_out' | 'failed' | 'date_set' | 'deleted' | null
  step: number
  retries: number
  next_at: string
  started_at: string
  contact: { id: string; name: string | null; phone: string } | null
}

export type NextFollowUp =
  | { kind: 'none' | 'closed' }
  | { kind: 'date'; at: string; set_by: 'ai' | 'member'; words: string | null; message: DripMessage }
  | { kind: 'needs_you'; reason: NeedReason; detail: string | null }
  | { kind: 'task'; at: string; title: string; late: boolean }
  | { kind: 'drip'; at: string; campaign: string; step: number; last: boolean }

export const MAX_STEPS = 5
export const WAIT_DAYS = [1, 2, 3, 5, 7, 14]
export const STEP_WAITS = [1, 3, 7]

export interface OfficeHours {
  timezone: string
  send_days: number[]
  /** "10:00" */
  from: string
  to: string
  /** When a message goes if no time was named. */
  usual: string
}

/** accounts.office_hours, set in Settings > My account > Business. */
export interface OfficeTiming {
  /** 0 is Sunday. */
  days: number[]
  /** "10:00" */
  from: string
  to: string
  tz: string
}

/** The same rule as working_hours() in the database. */
export function officeHours(
  campaigns: Pick<DripCampaign, 'timezone' | 'send_days' | 'send_from' | 'send_to'>[],
  settings: Pick<FollowUpSettings, 'timezone' | 'send_time'> | null,
  office: OfficeTiming | null,
): OfficeHours {
  const usual = settings?.send_time.slice(0, 5) ?? '11:00'
  if (office) return { timezone: office.tz, send_days: office.days, from: office.from, to: office.to, usual }
  const [first] = campaigns
  const saved = settings && settings.timezone !== 'UTC' ? settings.timezone : first?.timezone
  return {
    timezone: saved ?? browserTimeZone(),
    send_days: first?.send_days.length ? first.send_days : [1, 2, 3, 4, 5, 6],
    from: first?.send_from.slice(0, 5) ?? '10:00',
    to: first?.send_to.slice(0, 5) ?? '19:00',
    usual,
  }
}

/** What still has to be done before a campaign can be turned on. */
export function campaignGaps(
  campaign: DripCampaign,
  stepReady: (step: DripStep) => boolean,
  openStageIds: string[],
) {
  return {
    messages: campaign.steps.filter((step) => !stepReady(step)).length,
    stages: !campaign.stage_ids.some((id) => openStageIds.includes(id)),
    days: campaign.send_days.length === 0,
  }
}
