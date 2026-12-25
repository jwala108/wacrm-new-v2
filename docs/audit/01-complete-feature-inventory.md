# Complete feature inventory

Size: 38 pages, about 115 API routes, about 80 tables, 8 database timer jobs, 4 interface languages.

Status words: **Fully Functional** (works, and the main action was run or is proven live), **Partially Functional** (works with a stated gap), **Broken**, **UI Only**, **Backend Only**, **Duplicate**, **Deprecated**, **Unused** (no caller in the code), **Cannot Verify** (needs a real outside account).

"Right place?" answers: is this where a user would look for it, next to the features of the same job?

## Main menu

`src/components/layout/sidebar.tsx`

| Feature | Route | Main files or tables | Status | Right place? |
|---|---|---|---|---|
| Dashboard: numbers, feature ticks, today's work, goal, ads | `/dashboard` | `src/lib/dashboard/today.ts`, RPC `dashboard_board` | Partially Functional: the ad report tick can be wrong | Yes |
| Inbox: list, filters, search, pins, unread, chat, lead panel | `/inbox` | `conversations`, `messages`, `chat_pins` | Fully Functional (search, pin, open chat run) | Yes |
| Sending and receiving WhatsApp | `/inbox` | `api/whatsapp/send`, `api/whatsapp/webhook` | Fully Functional: live database shows customer messages in, and bot and agent messages delivered and read | Yes |
| Instagram and Messenger chats | `/inbox` | `meta_pages` | Cannot Verify on real Meta. The live Page reports missing permissions | Yes |
| AI draft, take over, scheduled follow-up in a chat | `/inbox` | `api/ai/draft`, `follow_ups` | Cannot Verify the AI answer | Yes |
| Contacts list, filters, saved views | `/contacts` | `contacts`, `contact_views` | Fully Functional (add and duplicate check run) | Yes |
| Contacts board by lead stage | `/contacts?view=board` | `lead_stages` | Fully Functional | Yes |
| Deal pipelines | Board selector on Contacts | `pipelines`, `deals` | Partially Functional: works, but hidden behind the "Lead stages" selector | Hard to find |
| Import, Export, Custom fields, Trash | "More" menu on Contacts | `api/contacts/export` | Screens open; import and restore not run | Yes, but Custom fields is also in Settings |
| Contact panel: Details, Tags, Notes, Custom Fields, Deals, More | Contacts, Inbox | `contact_notes`, `contact_tags` | Fully Functional (stage change and note run) | Yes |
| Lead transfer and handler history | Contact panel | `lead_transfers`, `lead_handlers` | Screen checked, transfer not run | Yes |
| Tasks | `/tasks` | `tasks` | Partially Functional: lists tasks, but a task can only be added from a contact | Yes, incomplete |
| Ads | `/ads` | `api/ads/entities` | Cannot Verify without a real ad account | Yes |
| Ad reports | `/ads/reports` | `api/ads/report`, RPC `ad_leads` | Lead counts work; Meta spend Cannot Verify | Yes |
| Audiences | `/ads/audiences` | `ad_audiences` | Cannot Verify | Yes |
| Ad rules | `/ads/rules` | `ad_rules` | Cannot Verify the Meta side; the timer job runs without errors on live | Yes |
| Landing pages | `/ads/landing-pages` | `landing_pages` | Fully Functional on the sample copy: page created, opened, form sent, contact created. Own domain Cannot Verify | Yes |
| Broadcasts | `/broadcasts` | `broadcasts` | Wizard opens and lists approved templates; real sending Cannot Verify | Yes |
| Drip campaigns | `/drip-campaigns` | `drip_campaigns`, `drip_enrollments` | Partially Functional: draft creation works; the editor shows a raw text code | Yes |
| Message on a date the customer named | `/drip-campaigns` | `follow_ups`, `follow_up_settings` | Cannot Verify (needs AI and WhatsApp) | Partly: affects chats, but sits under Campaigns |
| "Needs you" list | `/drip-campaigns` | `needs_you` | Works, but misplaced | No, it is daily work |
| People who asked to stop | `/drip-campaigns` | `contacts.opted_out_at` | Works, but misplaced | No, belongs with contacts |
| Message templates | `/broadcasts/templates` | `message_templates` | Screen checked; submitting to Meta not run | Yes |
| AI agent: Playground, Setup, Usage | `/agents` | `ai_configs`, `ai_knowledge_documents` | Setup screens checked; replies proven live by delivered bot messages | Yes |
| AI lead stage rules and suggestions | `/agents`, Setup | `ai_stage_rules`, `ai_stage_suggestions` | Screen works; refusing an outdated suggestion works | Yes |
| Lead score | `/agents`, Setup | `lead_scores` | Timer job runs without errors on live | Yes |
| Notifications | Bell, `/notifications` | `notifications` | Fully Functional | Yes |
| Platform admin | `/admin` | `platform_admins` | Page is protected; actions not run | Yes |

## Settings

`src/components/settings/settings-sections.ts`

| Entry | Link | Status | Right place? |
|---|---|---|---|
| Overview | `?tab=overview` | Works; still shows a Templates tile although Templates moved to Campaigns | Yes |
| Your profile, with notifications | `?tab=profile` | Partially Functional: shows the wrong role | Notifications are hard to find here |
| Login & security | `?tab=security` | Screen checked | Yes |
| Appearance | `?tab=appearance` | Works | Yes |
| WhatsApp: Connection, Profile, QR codes | `?tab=whatsapp` | Connected on live. Error text is too technical | Yes |
| Facebook & Instagram | `?tab=meta-pages` | Form leads proven live (366 imported). Comments lack Meta permissions | Yes. PR 32 replaces it |
| Quick replies | `?tab=quick-replies` | Fully Functional (created one) | Should sit with Inbox |
| Inbox | `?tab=inbox` | Works, holds a single field | Merge with Quick replies |
| Fields & tags | `?tab=fields` | Works | Yes |
| Deals & currency | `?tab=deals` | Works, holds a single field | Merge into General |
| Lead stages & Meta | `?tab=conversions` | Works, partly **Duplicate** | No, two jobs in one page |
| Ad events | `?tab=ad-events` | Works, partly **Duplicate** | Yes, should be the only home |
| Team members: Members, Lead sharing, Activity | `?tab=members` | Screens checked. Lead sharing is unused on live | Yes |
| API keys | `?tab=api` | Fully Functional: key created, 4 endpoints answered, a call without a key was refused | Yes |
| Automations | `/automations` | Partially Functional [M]; left as it is at the owner's request | Listed under "Not in the menu" |
| Flows | `/flows` | Partially Functional [M]; left as it is | Listed under "Not in the menu" |

## Without a screen, or without a caller

| Item | Status | Note |
|---|---|---|
| Outgoing webhooks (`webhook_endpoints`, `api/v1/webhooks`) | Backend Only | Can only be set up through the API |
| `/pipelines`, `/dashboard/ads` | Deprecated | Redirects to the new pages; keep them |
| `filter_contacts`, `filter_contacts_by_tags`, `merge_duplicate_contacts`, `merge_duplicate_conversations`, `recompute_broadcast_counts`, `dashboard_overview`, `acquire_broadcast_delivery_lease`, `renew_broadcast_delivery_lease` | Unused | Database functions no application code calls |
| `profiles.role`, `profiles.beta_features`, `contacts.follow_up_date` | Deprecated | Older columns replaced by newer ones |

No unused component or library file was found.

## Roles

| Role | Can do |
|---|---|
| Owner | Everything, including transferring ownership |
| Admin | Settings, team, connections |
| Agent | Chats, contacts, tasks. Campaigns and ad changes only with a permission switch |
| Viewer | Read only |

Enforced in three layers: the screen, the API routes (`requireRole`, `requirePermission`) and the database row rules (RLS).
