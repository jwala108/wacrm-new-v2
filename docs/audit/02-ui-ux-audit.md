# UI and UX audit

Every page was opened at 1440 px as owner, agent and viewer, and at 390 px as owner. No page scrolled sideways and no page threw an error.

Main question: "Is this feature where the user would naturally look for it, together with the rest of the same job?" For the main menu the answer is mostly yes. For Settings it is often no.

## Faults a user can see

| ID | Problem | Page | Effect on the user | Solution | Priority |
|---|---|---|---|---|---|
| U1 | Owner is shown as role "user". The page reads the old `profile.role` instead of `account_role` | Settings, Your profile (`profile-form.tsx:316`) | Owner doubts their own access | Read the account role | P1 |
| U2 | Back link shows the text code `Drip.page.title` | Drip campaign editor (`drip-campaigns/[id]/page.tsx:50,125`) | Looks broken | Use an existing text key. A check of 3,428 text uses found only this one missing | P1 |
| U3 | `&lt;key&gt;` is printed literally | Settings, API keys (`messages/en.json:2689`) | Confusing example | Fix the text | P1 |
| U4 | Warning boxes use dark-theme colours in the light theme | Settings, WhatsApp (`whatsapp-config.tsx:606,658`) | The most important warning is hard to read | Use the shared warning colours | P1 |
| U5 | "Ad report" tick is green although Meta was never asked. When no lead has a known ad, the report returns "ok" without a call | Dashboard (`src/lib/dashboard/today.ts`, `api/ads/report/route.ts`) | False safety | Show "nothing to read yet" in that case | P1 |
| U6 | Text says only click-to-WhatsApp leads are ever sent to Meta. Form, website and Google leads are sent too | Lead stages & Meta (`messages/en.json:3912`) | Wrong belief about what leaves the CRM | Correct the text | P1 |

## Navigation

| ID | Problem | Page | Effect | Solution | Priority |
|---|---|---|---|---|---|
| U7 | 16 entries in Settings, two of them under a group named "Not in the menu" | Settings | Slow to scan; the group name sounds like a mistake | 12 entries, clear group names (file 06) | P2 |
| U8 | Account menu "Settings" opens WhatsApp, while the sidebar opens Overview | `header.tsx:149`, `sidebar.tsx:367` | Same word, two places | Both open Overview | P1 |
| U9 | "Meta events" on the Ads page opens the old page, not Ad events. The dashboard's Meta tick does the same | `ad-tabs.tsx:23`, `works-row.tsx:22` | User lands on the page with the duplicate editor | Point to Ad events | P1 |
| U10 | Agents and viewers see all settings entries, including pages that only say "Only the owner and admins can change this" | Settings | Dead ends. The code comment says such entries are hidden, but nothing hides them | Hide entries that hold nothing for the role; keep read-only pages that help | P2 |
| U11 | A viewer opening Audiences directly sees "Only the owner and admins can make lists" on an empty page. The tab itself is correctly hidden | `/ads/audiences` | Small | Send them to Ads | P3 |
| U12 | Deal pipelines hide inside the "Lead stages" button of the board | Contacts, Board | Deals are hard to discover | A visible switch "Leads / Deals" | P2 |
| U13 | Quick replies, inbox reply target and templates are in three places | Settings, Campaigns | Message texts are hard to find | Quick replies and reply target together; a link to Templates | P2 |

## Forms and daily work

| ID | Problem | Page | Effect | Solution | Priority |
|---|---|---|---|---|---|
| U14 | Tasks has no "Add task" button | `/tasks` | User must first open a contact | Add the button with a contact search. The dialog already exists | P2 |
| U15 | "Add Contact" refuses a number without `+` and country code. The landing page form accepts the local number | Contacts | Extra step each time | Fill in the account's country code. The landing page code already does this | P2 |
| U16 | Work that waits for a person appears in Tasks, Drip "Needs you", the dashboard and AI "need you" | Several | Something gets missed | One list in Tasks; other places link to it | P2 |
| U17 | The WhatsApp page tells the same problem up to three times and mentions `ENCRYPTION_KEY`, "local vs Hostinger vs Vercel" | Settings, WhatsApp | A business owner cannot act on it | One message: "WhatsApp needs to be connected again" with one button; details folded | P1 |
| U18 | A new account starts with US dollars | Settings, Deals & currency | Wrong currency on reports until changed | Ask for the currency at sign-up, or suggest it from the phone's country code | P2 |

## Overloaded pages

| ID | Page | Measured | Solution | Priority |
|---|---|---|---|---|
| U19 | Lead stages & Meta | 2,370 px high, about 49 buttons, 32 inputs, 600 words | Split into Lead stages and Ad events | P1 |
| U20 | WhatsApp connection | 2,287 px high | When connected, show the status first and fold credentials and setup steps | P2 |

## Consistency

| ID | Problem | Solution | Priority |
|---|---|---|---|
| U21 | Page title appears twice (top bar and page) on Contacts, Tasks, AI Agent, Automations, Flows, Notifications, Settings | One title | P2 |
| U22 | "AI Agent" in the menu, "AI Agents" on the page. "Campaigns", "New Broadcast", "New campaign" for related things | One word for each thing | P2 |
| U23 | Three looks for tabs: underline, segments, pills | Underline for page tabs, segments for switches inside a page | P3 |
| U24 | Tasks and Drip are centred, other pages use the full width | Two agreed widths | P3 |
| U25 | 15 or more files use the browser's own confirm box | The app's own dialog, which can name what will be deleted | P3 |

## Phone

| ID | Problem | Solution | Priority |
|---|---|---|---|
| U26 | Settings is one long sideways strip of 16 entries | A list that opens each page | P2 |
| U27 | The Ads tabs are cut off without a hint that more follow | Fade at the edge, or a menu | P2 |
| U28 | The Contacts table shows 4 columns | Card per contact with stage and last message | P3 |

## What is good and should stay

- The Inbox: list, chat and lead panel on one screen.
- AI Agent Setup: one box per topic, each with its current state.
- Drip editor: steps read like sentences.
- The stage and event grid in Ad events is easier to understand than the older page.
- Empty screens mostly say what to do next.
- All four languages have every text (4,556 each). Hindi is not offered.
