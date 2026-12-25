# Roadmap

Nothing here starts without the owner's approval. Size: S = one small change, M = several files, L = several pages or the database.

**P0 (critical): none found.**

## P1: correct and safe, one home for stages and events

| ID | Problem | Solution | Modules | Depends on | Risk | Size | Benefit | Tests |
|---|---|---|---|---|---|---|---|---|
| T01 | Limited agents can read side records of hidden leads | Add the "contact is visible" check to 5 table rules | Database | None | Low; wrong rule could hide logs from admins | M | Private leads stay private | Read as owner, admin, limited agent, viewer |
| T02 | Members can read encrypted secrets | Only the server reads secret columns | WhatsApp, AI, API | None | Medium: a screen may read the whole row | M | Second lock | Open the settings pages for each role; connect and send |
| T03 | Limits do not hold on several servers | Counters in Postgres, same function | All limited routes | None | Medium: a slow counter slows requests | M | Limits really work | Two processes at once; time of a send |
| T04 | An automation silences the AI without notice | Warning in AI Agent and when such an automation is switched on. Rule unchanged | AI Agent, Automations | Owner's yes, since Automations is parked | Low | S | No silent AI | Switch on and off, check the notice |
| T05 | Visible slips U1 to U6, U8, U9 | Fix texts, role, colours, links and the ad tick | Several | None | Low | S | Trust | Check each screen in light and dark |
| T06 | Two stage editors | One "Lead stages" page; events only in Ad events | Settings | PR 32 decided | Medium: live events depend on it | L | No contradicting settings | Values before and after are equal; events for each source |
| T07 | Meta settings in 8 places | Move dataset, test code, value and switches to Ad events, Connections; status on Overview | Settings, Dashboard | T06 | Medium | M | Setup can be checked in one view | Test event, old links |
| T17 | WhatsApp problem told three times in technical words | One plain message with one button | Settings, WhatsApp | None | Low | S | Owner can act | Broken token, not registered, connected |

## P2: easier daily work

| ID | Problem | Solution | Modules | Depends on | Risk | Size | Benefit | Tests |
|---|---|---|---|---|---|---|---|---|
| T08 | Second event log and second ad report | Move missing columns, then remove the old cards | Settings, Ads | T06 | Low | M | One number for each question | Compare both reports before removal |
| T09 | Some paths never proven on real accounts | A list of single real tries, done with the owner | Ads, Campaigns | Owner | Low if done on a test lead and a paused ad | S | Certainty | The tries themselves |
| T10 | No "Add task" on Tasks | Button with contact search | Tasks | None | Low | S | Faster | Each role |
| T11 | Four work lists | "Needs you" tab in Tasks | Tasks, Drip, AI | T01 | Medium: rights | M | One morning list | Limited agent sees only own leads |
| T12 | 16 settings entries | New groups, My account, General, Inbox; redirects | Settings | T06, T07 | Low | M | Found faster | Every old `?tab=` link |
| T13 | Settings dead ends for agents | Show entries by role | Settings | T12 | Low | S | Less confusion | Each role |
| T14 | Country code must be typed | Fill it in | Contacts | None | Low | S | Faster | Local, foreign and wrong numbers |
| T15 | Deals hidden, stop list in the wrong place | Switch "Leads / Deals"; filter "Asked to stop" | Contacts, Drip | None | Low | M | Easy to find | Counts equal before and after |
| T16 | Double titles, mixed names | One title and one word for each thing | All pages | None | Low | S | Calmer pages | All 4 languages |
| T18 | Phone: settings strip and ad tabs | List view and visible overflow | Settings, Ads | T12 | Low | M | Usable on a phone | 390 px |
| T19 | Currency, leaked-password switch, migration history, missing `.env.example` and `AGENTS.md` | Small housekeeping | Settings, database, docs | Owner for the Supabase switch | Low | M | Fewer surprises | New account; list of migrations |

## P3: later

| ID | Task | Size |
|---|---|---|
| T20 | Remove 8 uncalled database functions and old overloads | S |
| T21 | Stop using old columns, then remove them | M |
| T22 | Index and rule tuning when contacts pass about 10,000 | M |
| T23 | Split large files when they are next changed | L |
| T24 | Enforce the browser security policy | M |
| T25 | One look for tabs, widths and confirm boxes | M |
| T26 | Updates: `proxy` naming, lint package, open update requests | M |
| T27 | Contact cards on the phone | M |
| T28 | Screens for outgoing webhooks, and Hindi as a language, if wanted | M |

P3 tasks are independent, low risk, and tested with the normal test run plus the screens they touch. T20 and T21 change the database and need a backup first.

## Suggested packages

1. **Safe and correct:** T01, T02, T03, T05, T17 (and T04 if approved).
2. **One home:** decide PR 32, then T06, T07, T08.
3. **Easier days:** T10, T11, T14, T15, T16.
4. **New Settings menu:** T12, T13, T18, T19.
5. **Later:** P3.

Each package goes live on its own and only after the owner's yes. Every package can be undone by going back to the earlier version of the code. Package 1 also changes database rules, so its undo script is written before it goes live.

## Decisions for the owner

1. Which packages may start?
2. PR 32 first (recommended), or the new structure first?
3. May Automations get the small AI warning, although the section is parked?
