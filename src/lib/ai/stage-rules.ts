import type { SupabaseClient } from '@supabase/supabase-js'

// ============================================================
// Lead stage rules: when the agent may mark a stage, and who decides.
//
// The stages themselves (name, colour, order, Meta event) are the ones in
// Settings, "Lead stages & Meta". Nothing here creates or edits a stage;
// this only reads them and adds the account's rule for each.
// ============================================================

export type StageMode = 'automatic' | 'ask' | 'manual'

export const STAGE_MODES: readonly StageMode[] = ['ask', 'automatic', 'manual']

export function isStageMode(value: unknown): value is StageMode {
  return value === 'automatic' || value === 'ask' || value === 'manual'
}

export interface LeadStage {
  id: string
  name: string
  color: string
  position: number
  /** Meta event mapped to the stage, null when none. */
  meta_event: string | null
  /** False when the mapping exists but sending is switched off. */
  meta_event_enabled: boolean
  is_default: boolean
  kind: 'open' | 'closed'
}

export interface StageWithRule extends LeadStage {
  mode: StageMode
  /** Empty = no rule yet, so the agent never marks this stage. */
  rule: string
  /** Links or words, one per line: our message with one of them marks the
   *  stage at once (trigger in migration 195), without the model. */
  sent_text: string
}

/** The event a move into this stage tells Meta, null when it tells nothing. */
export function activeMetaEvent(stage: LeadStage): string | null {
  return stage.meta_event_enabled ? stage.meta_event : null
}

export function isSale(stage: LeadStage): boolean {
  return stage.meta_event === 'Purchase'
}

/** Who marks a stage until the account chooses: a sale is a person's call,
 *  anything Meta hears about is asked first, a plain end stage is automatic. */
export function defaultStageMode(stage: LeadStage): StageMode {
  if (isSale(stage)) return 'manual'
  if (stage.meta_event || stage.kind !== 'closed') return 'ask'
  return 'automatic'
}

/** True when the agent is allowed to look for this stage at all. */
export function isMarkable(stage: StageWithRule): boolean {
  return !stage.is_default && stage.mode !== 'manual' && stage.rule.trim().length > 0
}

/**
 * Whether the agent may move a lead from `from` to `to`:
 *   - never out of a sale, never back to where new leads start
 *   - forward only while the lead is open
 *   - to an end stage such as Lost or Junk from any open stage
 *   - out of such an end stage again when the customer comes back
 */
export function canMove(from: LeadStage | null, to: StageWithRule): boolean {
  if (!isMarkable(to) || from?.id === to.id) return false
  if (!from) return true
  if (isSale(from)) return false
  const toEnd = to.kind === 'closed' && !isSale(to)
  if (from.kind === 'closed') return !toEnd
  return toEnd || to.position > from.position
}

/** The account's real stages in order, each with its rule. */
export async function loadStagesWithRules(
  db: SupabaseClient,
  accountId: string
): Promise<StageWithRule[]> {
  const [stages, rules] = await Promise.all([
    db
      .from('lead_stages')
      .select('id, name, color, position, meta_event, meta_event_enabled, is_default, kind')
      .eq('account_id', accountId)
      .order('position', { ascending: true }),
    db.from('ai_stage_rules').select('lead_stage_id, mode, rule, sent_text').eq('account_id', accountId),
  ])
  if (stages.error) throw stages.error
  if (rules.error) throw rules.error

  const byStage = new Map(
    (
      (rules.data ?? []) as {
        lead_stage_id: string
        mode: StageMode
        rule: string
        sent_text: string
      }[]
    ).map((r) => [r.lead_stage_id, r])
  )
  return ((stages.data ?? []) as LeadStage[]).map((stage) => {
    const rule = byStage.get(stage.id)
    return {
      ...stage,
      meta_event_enabled: stage.meta_event_enabled !== false,
      mode: rule?.mode ?? defaultStageMode(stage),
      rule: rule?.rule ?? '',
      sent_text: rule?.sent_text ?? '',
    }
  })
}
