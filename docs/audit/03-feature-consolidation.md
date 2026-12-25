# Feature consolidation

Two different things are kept apart here: **real duplicates** (two screens change the same data) and **look-alikes** (similar name, different job). Only the first kind should be merged.

## Real duplicates

### D1. Lead stage editor
- **What exists:** two editors for name, colour, order, default and Meta event.
- **Where:** Settings, Lead stages & Meta (`conversions-panel.tsx`, `StagesCard`) and Settings, Ad events, Stages (`ad-events/stages-tab.tsx`, `stage-form.tsx`). Both write directly to `lead_stages`.
- **Why it is a problem:** the older page shows only the click-to-WhatsApp event. A user can change a stage there and not see that forms, website and Google leads send something else.
- **Group:** stage name, colour, order, default, open or closed and stage message.
- **New location:** Settings, **Lead stages**. Which event is sent is edited only in **Ad events**.
- **Navigation:** each page links to the other.
- **Keep separate:** the AI rule for each stage stays in AI Agent, as the owner decided. The target cost for each stage stays in Ads, Reports.
- **Risks:** move the "Send Meta event" switch, open/closed, test button and message template first. Keep saved values. Old link `?tab=conversions` must redirect.

### D2. Event log
- **What exists:** "Recent events" (`RecentEventsCard`) and Ad events, Events (`events-tab.tsx`).
- **Problem:** two lists of the same `capi_events_log`, so a user may check the shorter one.
- **New location:** Ad events, Events. It already has the retry button.
- **Keep separate:** the tick on a contact and the "Event failed" filter in Contacts. They answer a different question.
- **Risk:** low.

### D3. Ad report
- **What exists:** "Results by ad" (`AdReportCard`, RPC `ctwa_ad_report`, no spend) and Ads, Reports (RPC `ad_leads`, with spend).
- **Problem:** two reports with different counting can show different numbers for one ad.
- **New location:** Ads, Reports.
- **Keep separate:** the short ads card on the dashboard, linked to the report.
- **Risk:** the old card also shows sent, failed and purchases for each ad. Move those columns first.

### D4. Custom fields
- **What exists:** the same manager opens from Contacts and from Settings, Fields & tags.
- **Decision:** keep both doors. It is one component and one table, so this is a shortcut, not a duplicate.

## Scattered features

### S1. Meta and ads settings: 8 places
| Place | What is there |
|---|---|
| Settings, WhatsApp | Connection, webhook steps, profile, QR codes, marketing route |
| Settings, Facebook & Instagram | Pages, leads, messages, comments |
| Settings, Lead stages & Meta | Dataset, test code, purchase value, sending switches |
| Settings, Ad events | Events, stages, Google connection, lead form link |
| Ads, gear | Permission to change ads, daily limit |
| Ads, Audiences and Rules | Lists and rules |
| Ads, Landing pages | Pages and own domain |
| Dashboard | Health ticks |

- **Why it is a problem:** "Is my Meta setup complete?" cannot be answered in one place.
- **Group:** dataset, test code, purchase value and switches move into Ad events, Connections, beside the Google connection.
- **New location:** a settings group **Connections** with WhatsApp, Facebook & Instagram, Ad events and API keys. Settings Overview shows one status line for each.
- **Keep separate:** the three pages stay three pages. The ad permission and daily limit stay in Ads, because they matter at the moment of use.
- **Risks:** the dataset is used by every event, so test sending after the move. Coordinate with PR 32.

### S2. Work that waits for a person: 4 places
- **Where:** Tasks, Drip "Needs you", dashboard "Needs you now", AI Agent "need you".
- **Problem:** four places to check each morning.
- **New location:** Tasks gets two tabs: My tasks and Needs you. The dashboard shows counts and links.
- **Keep separate:** accepting an AI stage suggestion stays in AI Agent, with a link from the list.
- **Risks:** agents must only see their own leads in the combined list.

### S3. Message texts: 3 places
- Templates (Campaigns), Quick replies (Settings), the first message (each landing page and Facebook page).
- **Group:** Quick replies and the reply target become one settings page "Inbox".
- **Keep separate:** templates need Meta's approval, quick replies do not. Do not merge the lists; link them.

### S4. People who asked to stop
- **Now:** at the bottom of the Drip page.
- **New location:** a visible quick filter in Contacts. The filter itself already exists under the detailed filters (`lead-filters-bar.tsx:277`). Drip keeps a link with the count.
- **Risk:** the rule that blocks messages must not change.

### S5. One-field pages
- "Inbox" holds one field, "Deals & currency" holds one field.
- **New location:** Inbox joins Quick replies. Currency goes to **General**.

### S6. Personal settings: 3 pages
- Profile with notifications, Login & security, Appearance.
- **New location:** **My account** with tabs Profile, Notifications, Security, Appearance.

## Look-alikes that must stay separate

| Items | Why |
|---|---|
| Lead stages and deal pipelines | A stage says how interested a person is. A deal is a sale with an amount. One person can have two deals. Winning a deal already moves the lead |
| Broadcast and Drip | One message to many now, against several messages to one person over time |
| Drip and "on the date the customer named" | Fixed plan against one customer's own wish |
| Dashboard and Ad reports | Overview against detail |
| AI knowledge base and Quick replies | One is read by the AI, the other by people |

## Automatic senders

Drip, date messages, broadcasts, automations, flows and the AI agent can all write to a customer. The owner parked Automations and Flows on 2026-12-23, so this audit does not propose merging them. One gap needs a decision: an active "new message" or "keyword" automation turns the AI agent off for every chat, without a notice (`src/lib/ai/auto-reply.ts:92-107`). A warning in AI Agent is enough (T04).
