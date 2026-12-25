# Technical audit

Stack: Next.js 16, React, TypeScript, Supabase (Postgres, login, storage), Vercel. About 143,000 lines including tests. Assumed load: a few companies, up to about 20 team members each, some thousand leads.

## Overall

The structure is sound: rules sit in the database, API routes check roles, risky logic has tests. Problems are local and can be fixed one at a time.

## Security

| ID | Finding | Evidence | Real risk | Fix | Priority |
|---|---|---|---|---|---|
| S1 | "Agents see only own leads" leaks side tables | An agent read 10 stage-history rows, 3 ad events and 1 AI quote ("Can I join next week?") of leads hidden from them. Rules for `lead_stage_history`, `capi_events_log`, `ai_stage_suggestions` check only the account. `flow_runs` and `automation_logs` have the same rule | Real once the switch is on. It is off in all 3 live accounts | Add the same "contact is visible" check that `tasks` and `contact_notes` already use | P1 |
| S2 | Every member, viewer included, can read the encrypted WhatsApp token | Tested on `whatsapp_config`. `ai_configs`, `webhook_endpoints` and `api_keys` have the same rule | Low: useless without the server's key. But one leaked key would open everything | Keep secret columns readable by the server only, as `google_ads_config` already does | P1 |
| S3 | Request limits live in one process's memory | `src/lib/rate-limit.ts`. Its own comment names Vercel as the case that defeats it | Invitation guessing, AI cost and sending limits are weaker than they look | Keep the counters in Postgres; the function's shape stays | P1 |
| S4 | Browser security policy only reports, it does not block | `next.config.ts:39` | Extra protection missing | Collect reports, then enforce | P3 |
| S5 | Protection against leaked passwords is off | Supabase advisor | Weak passwords accepted | One switch in Supabase, by the owner | P2 |
| S6 | 13 database functions with raised rights can be called without login, 6 lack a fixed search path | Supabase advisor | Most are triggers or check the caller themselves; no abuse found | Remove the right to call where not needed | P3 |

What holds up well:
- Row rules are on for every table; a user of another account got 0 rows from all 58 tables that carry an account (1 of them refuses any read).
- Every one of the about 115 API routes has a login, role, key or timer check. `health` is public on purpose.
- WhatsApp calls are checked by signature. Secrets are encrypted. API keys are stored only as a hash.
- A search for common key formats in the current files found none; the older history was not searched.

## Database

| ID | Finding | Effect | Fix | Priority |
|---|---|---|---|---|
| B1 | Migrations 076 and 077 are missing from the live history although their tables exist; several others were applied together | A later automatic rollout could try to run them twice | Write down the true state, then repair the history | P2 |
| B2 | 8 functions have no caller | More to read and secure | Remove after one more check on live | P3 |
| B3 | 76 links between tables have no index; 16 row rules recheck the login on every row; 48 index entries are unused | None at 371 contacts | Fix the busy tables when contacts pass about 10,000 | P3 |
| B4 | Old columns `profiles.role`, `profiles.beta_features`, `contacts.follow_up_date` remain | U1 comes from this | Stop reading them, remove later | P3 |

## Code

| ID | Finding | Fix | Priority |
|---|---|---|---|
| C1 | Large files that mix jobs: `automation-builder.tsx` 1,748 lines, WhatsApp webhook 1,685, `message-thread.tsx` 1,459, `whatsapp-config.tsx` 1,223, Contacts page 1,181, `template-manager.tsx` 1,174, `conversions-panel.tsx` 1,008 | Split by job, only when the file is touched anyway | P3 |
| C2 | Lead stages are written straight from the browser in four screens | T06 leaves one writer for each field | P1 |
| C3 | `CLAUDE.md` points to a missing `AGENTS.md`; the README and Docker guide tell the reader to copy a missing `.env.example` | Add both, names only and no values | P2 |
| C4 | Build warns that the `middleware` file convention is replaced by `proxy`; `eslint-config-next` is older than `next`; 5 update requests are open | Plan small updates. The React Flow (12 to 13) and ESLint (9 to 10) updates are major versions and need their own test | P3 |

## Permissions and the new structure

- Pages move; the checks in API and database stay where they are.
- Any combined list (T11) must read through the row rules, never through the server's full-access client.
- Hiding a menu entry is only comfort. It never replaces the check behind it.
- S1 must be closed before "agents see only own leads" is switched on for any account.
