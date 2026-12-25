# CRM audit: executive summary

Date: 2026-12-25. Code audited: commit `172401f` (what is live today). Audit only: no application code, database, setting or feature was changed.

How to read the labels: **[T]** tested by running it, **[C]** read in the code, **[L]** read from the live database (counts only, read-only), **[M]** known from earlier project notes and not checked again, **[?]** could not be verified.

## Verdict

The CRM is healthy. The main problem is the layout, not broken features. Nothing found calls for a rewrite.

- All 2,667 automatic tests pass, the type check is clean, the production build works, and all database migrations apply on an empty database. [T]
- 35 screens were opened as owner, agent and viewer, and as owner at phone width. None crashed. [T]
- No critical (P0) fault was found.
- Settings is where people will get lost: 16 entries, with Meta and ads settings spread over 8 places.

## The ten findings that matter most

| # | Finding | Priority | Task |
|---|---|---|---|
| 1 | Lead stages and their Meta events can be edited on two different settings pages | P1 | T06 |
| 2 | Meta and ads settings are spread over 8 places, so a broken link is hard to trace | P1 | T07 |
| 3 | With "agents see only their own leads" on, an agent can still read stage history, ad events and AI quotes of hidden leads. The switch is off in all live accounts today | P1 | T01 |
| 4 | Every team member's login can read the encrypted WhatsApp token, and the AI key and webhook secret rules have the same shape. The values are encrypted, so this is a second lock that is missing | P1 | T02 |
| 5 | Request limits are kept in the memory of one server process, so they do not hold on Vercel | P1 | T03 |
| 6 | The dashboard's "Ad report" tick can be green although Meta was never asked | P1 | T05 |
| 7 | One active "new message" or "keyword" automation silences the AI agent for the whole account, with no warning on screen | P1 | T04 |
| 8 | Visible slips: an owner is shown as "user", a drip page shows `Drip.page.title`, the API page shows `&lt;key&gt;` | P1 | T05 |
| 9 | The Tasks page has no button to add a task | P2 | T10 |
| 10 | The same ad report and the same event log each exist twice | P2 | T08 |

## What the proposal does

- The main menu keeps its 8 entries. People keep their habits.
- Settings goes from 16 entries to 12, and each setting has one home.
- Three connection pages sit side by side: WhatsApp, Facebook & Instagram, Ad events. They are not merged into one long page.
- Old links keep working through redirects.
- No feature is removed.

## Order of work

1. **P1, about 8 tasks:** close the access gaps, fix the visible slips, then give stages and ad events one home each.
2. **P2, 11 tasks:** Settings menu, work lists, phone layout, wording, consistent design.
3. **P3, 9 tasks:** dead code, large files, database tuning, documents.

Pull request 32 (Facebook & Instagram settings, waiting for approval) changes the same area. Decide on it before T06 to T09 start.

## What could not be checked

- Real Meta, WhatsApp, Google and AI replies. The sample copy had no real accounts. Features that depend on them are marked **Cannot Verify** where no live proof exists.
- The logged-in screens of the live site. Screens were checked on a separate copy of the same code with sample data.
- Real usage patterns. The live CRM is days old, so "no records yet" says nothing about whether a feature is useful.
- Load with many users at once.

## Files

| File | Content |
|---|---|
| `01-complete-feature-inventory.md` | Every module, page and feature with its status |
| `02-ui-ux-audit.md` | Problems on screen |
| `03-feature-consolidation.md` | Duplicates and scattered features |
| `04-functional-audit.md` | What was tested and what works |
| `05-technical-architecture-audit.md` | Security, database, code structure |
| `06-proposed-crm-structure.md` | New menu and settings map |
| `07-implementation-roadmap.md` | Tasks T01 to T28 |
| `08-before-after-mapping.md` | Where each thing moves |
| `09-technical-evidence.md` | Commands, results and code locations |

**Nothing will be built until the owner has read this and approved the tasks.**
