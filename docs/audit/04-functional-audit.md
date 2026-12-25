# Functional audit

Tests ran on a separate copy: same code, empty database filled with 20 sample contacts and 14 chats, no real Meta, Google or AI account. The live database was only read, as counts.

## Actions that were run

| Action | Result |
|---|---|
| Log in as owner, agent, viewer | Works |
| Add a contact | Works |
| Add the same number again | Refused with a clear message |
| Add a number without `+` | Refused; see U15 |
| Change a lead stage by hand | Saved |
| Add a note | Saved |
| Search a chat, pin a chat, open a chat | Works |
| Create a quick reply | Saved |
| Create a landing page, open it, send the form | Page opened, thank-you shown, contact created with source "website" and the country code added |
| Create an API key and call `/api/v1/me`, `contacts`, `conversations`, `webhooks` | All answered 200. Without a key: 401 |
| Accept an AI stage suggestion after the lead had moved | Correctly refused, suggestion closed |
| Create a drip campaign | Draft saved with three steps |
| Open the broadcast steps | Approved templates are listed |
| Viewer changes a contact | Refused by the database |
| Agent without permission creates a broadcast | Refused by the database |

## Automatic checks

| Check | Result |
|---|---|
| Unit tests | 248 files, 2,667 of 2,667 pass |
| Type check | Clean |
| Lint | 0 errors, 35 warnings |
| Production build | Works |
| All migrations on an empty database | Apply cleanly |
| 35 pages for each role | No crash, no console error. One failing call, `/api/meta-pages`, because the copy had no Meta account |

## Proof on the live system (counts only)

| What | Seen |
|---|---|
| Customer messages received | 75 |
| Bot messages | 47, of which 40 read |
| Team messages | 12: 9 read, 3 not deliverable by WhatsApp |
| Leads from Meta | 366 |
| Events accepted by Meta | 1. Four more had no ad click ID and were skipped as designed |
| Timer jobs in the last 24 hours | 7 jobs ran, every run started without error |

"Started without error" means the database made the call. It does not prove the app finished its work.

## Not proven

| Feature | What is missing |
|---|---|
| Event to Meta after a stage change | One real ad lead moved to Qualified |
| Events from a landing page, a form lead, Google | A real lead of each kind |
| Changing an ad or its budget, audiences | A real ad account that may be changed |
| Instagram and Messenger messages, comment answers | Permissions `pages_read_user_content` and `pages_manage_engagement` are missing on the live Page |
| Broadcast and drip delivery | An approved template and a test number |
| Own domain for landing pages | A real domain |
| Quality of AI answers | A real AI model |

None of these is called broken. They need one real try each (T09).

## Problems in behaviour

| ID | Problem | Status |
|---|---|---|
| F1 | An active automation silences the AI agent for the whole account | Confirmed in code |
| F2 | The dashboard ad tick can be wrong | Confirmed in code and on the copy |
| F3 | Request limits do not hold on several servers | Confirmed in code; the file itself says so |
| F4 | Agents limited to their own leads can read some history of other leads | Confirmed by test |
| F5 | "Test event" sends an amount of 0, so it should not be used on a Purchase stage | From project notes, not tested again |
| F6 | Automations: assigning a chat can silence the AI, waiting steps continue after a reply, handover tells nobody | From project notes, parked by the owner |

## Live observation

351 of 371 live contacts have no chat yet and 370 have no owner. That fits a fresh import of form leads, and is not a fault. Lead sharing exists for this and is off. It is the owner's decision to switch it on.
