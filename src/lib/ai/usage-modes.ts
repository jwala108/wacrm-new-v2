/** What the tokens were spent on. Also in ai_usage_log_mode_check (migration 150). */
export const AI_USAGE_MODES = ['auto_reply', 'draft', 'stage_check', 'lead_score', 'day_read', 'test_chat'] as const
export type AiUsageMode = (typeof AI_USAGE_MODES)[number]
