// The one place that knows who makes the voice. The CRM talks to this shape,
// so another company is another entry in PROVIDERS. Server only: its name must
// never reach an agency or a client.

import { sarvam } from './sarvam'

/** What start_ai_call() answers (migration 193), its key already readable. */
export interface CallOrder {
  call: string
  key: string
  phone: string
  lead: string
  provider: ProviderName
  agentId: string
  agentVersion: number
  number: string
  connectionId: string
  orgId: string
  workspaceId: string
  apiKey: string
  language: 'hi' | 'en'
  business: string
  opening: string
  script: string
}

export interface CallResult {
  status: 'connected' | 'no_answer' | 'busy' | 'failed'
  seconds: number | null
  interaction: string | null
  transcript: { who: 'agent' | 'lead'; text: string }[] | null
  summary: string | null
  interest: string | null
  /** The customer asked not to be called again. */
  noCalls: boolean
  failure: string | null
}

export type Started =
  | { attempt: string }
  /** `sure`: the company said no. Otherwise the phone may be ringing all the same. */
  | { failure: string; sure: boolean }

export interface CallProvider {
  label: string
  start(order: CallOrder, knowledge: string, resultUrl: string): Promise<Started>
  readResult(body: unknown): CallResult | null
  recording(key: Pick<CallOrder, 'orgId' | 'workspaceId' | 'apiKey' | 'agentId'>, interaction: string): Promise<Response>
  /** What the platform's owner pastes into the agent they make there. */
  agentText: string
}

export type ProviderName = 'sarvam'
export const PROVIDERS: Record<ProviderName, CallProvider> = { sarvam }
