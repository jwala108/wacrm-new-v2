# Technical evidence

## Setup

- Code: `172401f`. Separate copy with a local Supabase, all migrations applied, sample data only.
- Live database (read-only): counts, advisor reports and rule definitions. No customer text was copied into these files; the one quote in file 05 is sample data.

## Commands

| Command | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| `npx eslint .` | 0 errors, 35 warnings |
| `npx vitest run` | 248 files, 2,667 passed, 33 s |
| `npm run build` | Passes with Supabase settings present. Without them it stops at `/reset-password`, as expected |
| Browser run, 35 pages for 3 roles plus phone width | No crash, no console error, no sideways scroll |
| Text check | 3,428 text uses checked against `messages/en.json`; 1 key missing, used twice. The check covers fixed keys, not keys built while running |
| Languages | en, es, ko, pt: 4,556 keys each, none missing |

## Row rule test

As agent, with `accounts.agents_see_own_leads = true`, inside a transaction that was rolled back for the suggestion test:

| Table | Rows of hidden leads the agent could read | Expected |
|---|---|---|
| `contacts`, `conversations`, `messages` | 0 | 0 |
| `lead_stage_history` | 10 | 0 |
| `capi_events_log` | 3 | 0 |
| `ai_stage_suggestions` | 1, with the customer's quote | 0 |
| `flow_runs`, `automation_logs` | Not tested; rule is the same | 0 |

Rule on all five: `is_account_member(account_id)`. Rule on `tasks`, `contact_notes`, `follow_ups`, `drip_enrollments`, `lead_transfers`, which is right: the same plus `EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_id)`.

Defined in `071_ctwa_capi_lead_stages.sql:285`, `072_lead_stage_templates_history.sql:212`, `078_ai_agent_sections_stage_rules.sql:274`.

## Company isolation test

A new user of a second account read every table with an `account_id`, asking for the sample company's rows: 58 tables, 0 rows. One of them refuses any read from the browser.

## Code locations

| Finding | Location |
|---|---|
| Main menu | `src/components/layout/sidebar.tsx` |
| Settings entries | `src/components/settings/settings-sections.ts`, `settings-rail.tsx` |
| Stage editor 1 | `src/components/settings/conversions-panel.tsx:89` (`StagesCard`), writes at 168 to 217 |
| Stage editor 2 | `src/components/settings/ad-events/stages-tab.tsx:65`, `stage-form.tsx:54-56` |
| Event for each kind of lead | `src/lib/capi/dispatch.ts:525-546` |
| Event log 1 and 2 | `conversions-panel.tsx:769`, `ad-events/events-tab.tsx` |
| Ad report 1 and 2 | `conversions-panel.tsx:884-897`, `src/app/api/ads/report/route.ts` |
| Target cost | `src/app/(dashboard)/ads/reports/page.tsx:144` |
| Wrong role | `src/components/settings/profile-form.tsx:316` |
| Raw text code | `src/app/(dashboard)/drip-campaigns/[id]/page.tsx:50,125` |
| `&lt;key&gt;` | `messages/en.json:2689` |
| Outdated text on sending | `messages/en.json:3912` |
| Ad tick | `src/lib/dashboard/today.ts:58-63` |
| Links to the old page | `src/components/ads/ad-tabs.tsx:23`, `src/components/dashboard/works-row.tsx:22` |
| Settings opens WhatsApp | `src/components/layout/header.tsx:149`, `sidebar.tsx:367` |
| Dark warning colours | `src/components/settings/whatsapp-config.tsx:606-666` |
| AI silenced | `src/lib/ai/auto-reply.ts:92-107` |
| Request limits | `src/lib/rate-limit.ts:1-22` |
| Browser policy | `next.config.ts:39` |

## Supabase advisor, live

| Report | Count | Comment |
|---|---|---|
| Tables with rules on but no rule written | 13 | On purpose: only the server may read them |
| Functions callable without login | 13 | Mostly triggers; `peek_invitation` is needed |
| Functions without a fixed search path | 6 | T20 to T22 |
| Leaked password protection | Off | T19 |
| Table links without an index | 76 | T22 |
| Rules that recheck the login for each row | 16 | T22 |
| Unused index entries | 48 | Too early to judge; the CRM is days old |

## Live use, counts only

3 accounts, 4 users, 371 contacts, 20 chats, 134 messages, 4 pipelines, 2 deals, 3 open tasks, 1 drip campaign, 2 ad rules, 1 Facebook page. No records yet: automations, flows, tags, custom fields, broadcasts, quick replies, API keys, webhooks, landing pages, audiences, QR codes, Google connection, saved views. The CRM is days old, so this is not proof that a feature is unwanted.

## Limits of this audit

- No real Meta, WhatsApp, Google or AI account was used.
- The live site was not opened with a login.
- Not run: contact import, trash restore, lead transfer, ownership transfer, platform admin actions, broadcast sending.
- Large files were read where findings point to them, not line by line.
- Points marked [M] or "from project notes" were not checked again.
