import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { READY_MADE_INSTRUCTIONS } from './instructions'

const sql = readFileSync(
  join(process.cwd(), 'supabase', 'migrations', '078_ai_agent_sections_stage_rules.sql'),
  'utf8',
)

describe('078_ai_agent_sections_stage_rules', () => {
  it.each(['ai_knowledge_questions', 'ai_stage_rules', 'ai_stage_suggestions'])(
    'protects %s with row level security',
    (table) => {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`)
      expect(sql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`)
    },
  )

  it('never changes the lead stages themselves', () => {
    expect(sql).not.toMatch(/(update|alter table|insert into|delete from)\s+lead_stages\b/i)
  })

  it('leaves switched-off sections out of both searches', () => {
    expect(sql.match(/d\.id = c\.document_id AND d\.is_active/g)).toHaveLength(2)
    expect(sql.match(/SECURITY INVOKER SET search_path/g)).toHaveLength(2)
  })

  it('adds the same two rules to existing instructions as the ready-made ones have', () => {
    for (const [, line] of sql.matchAll(/\|\| '([^']{20,})'/g)) {
      expect(READY_MADE_INSTRUCTIONS).toContain(line)
    }
  })
})
