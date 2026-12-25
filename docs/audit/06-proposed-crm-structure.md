# Proposed structure

Rules used: one home for each setting, group by the user's job, keep the main menu people already know, no crowded pages, nothing removed.

## Main menu (still 8 entries)

```
Dashboard          numbers, what to do today, health of each connection
Inbox              all chats, lead panel
Contacts           List | Board (switch: Leads / Deals)
                   ready filter: Asked to stop
Tasks              My tasks | Needs you            + Add task
Ads                Ads | Reports | Audiences | Rules | Landing pages
Campaigns          Broadcasts | Drip | Templates
AI Agent           Playground | Setup | Usage
Settings
```

## Settings (from 16 entries to 12)

```
Overview                 status of each connection, shortcuts

You
  My account             Profile | Notifications | Security | Appearance

Business
  General                currency
  Team                   Members | Lead sharing | Activity
  Lead stages            name, colour, order, default, open/closed, message
  Fields & tags
  Inbox                  Reply target | Quick replies

Connections
  WhatsApp               Connection | Profile | QR codes
  Facebook & Instagram   as in PR 32
  Ad events              Events | What is sent | Event list | Connections (Meta dataset, Google)
  API keys

Other tools
  Automations & Flows
```

## Who sees what in Settings

| Entry | Owner, Admin | Agent | Viewer |
|---|---|---|---|
| Overview, My account | Yes | Yes | Yes |
| General, Fields & tags, Lead stages | Edit | Read | Read |
| Team | Edit | Read | Read |
| Inbox | Edit | Quick replies as today, target read | Read |
| WhatsApp, Facebook & Instagram, Ad events, API keys | Edit | Hidden, or status only | Hidden |
| Automations & Flows | As today | As today | As today |

This changes only what is shown. Today's rights stay the same.

## Main paths before and after

| Job | Today | Proposed |
|---|---|---|
| "Is Meta set up fully?" | Up to 8 places | Settings, Overview: one status line for each connection |
| Change what a Qualified lead sends | Two pages, different content | Ad events, What is sent |
| Rename a stage | Two pages | Lead stages |
| See why an event failed | Two logs | Ad events, Events |
| Start the day | Tasks, Drip, AI Agent, Dashboard | Tasks |
| Add a task | Open a contact first | Tasks, Add task |

## Deliberately not proposed

- One giant Meta page. It would be longer than today's longest page.
- Merging lead stages and deals.
- Merging Automations, Flows and Drip. The owner parked this.
- A new design or a new framework.
- New features beyond the gaps named here.
