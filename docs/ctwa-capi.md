# Click-to-WhatsApp conversions (Meta Conversions API)

Tell Meta which of your click-to-WhatsApp (CTWA) ad leads turned into
something real, so the ads optimise for qualified leads and buyers instead
of just chat volume.

When a contact that **came from a CTWA ad** is moved into a lead stage
that has a Meta event attached, wacrm sends that event to Meta's
Conversions API for Business Messaging, tied to the ad click.

```
Ad click → WhatsApp chat → ctwa_clid saved on the contact
        → agent sets the lead stage (inbox or contact page)
        → stage has an event (e.g. QualifiedLead) → sent to Meta
```

Leads that did **not** come from an ad are never sent. They are noted in
the log as "skipped (not from an ad)".

## What you use day to day

- **Inbox** → right-hand contact panel → **Lead stage** dropdown.
- **Contacts** → open a contact → **Lead stage** dropdown.
- Under the dropdown wacrm shows what happened: *sent to Meta*, *not
  delivered* (with the reason and a **Retry** button), or *not from an ad*.
- For a stage mapped to `Purchase`, an amount field appears. That amount
  is the purchase value. If it is empty, the contact's latest non-lost
  deal value is used. With neither, the event **waits**: the panel says so,
  and saving the amount sends it. If the amount is added to a deal instead,
  use **Send to Meta** in the contacts bulk bar. Currency is the account
  default (Settings → Deals & currency).

## One-time setup (admin)

### 1. In Meta

1. Your WhatsApp Business Account (WABA) needs a **dataset**. **Fetch from
   Meta** (below) creates it when there is none.
2. The access token saved in Settings → WhatsApp must carry the
   `whatsapp_business_manage_events` permission (use a System User token
   with that permission, or the token from Embedded Signup).
3. Your Meta app needs access to the Marketing API
   ([Meta's requirements](https://developers.facebook.com/documentation/ads-commerce/conversions-api/business-messaging)).

### 2. In wacrm

1. Apply the migrations from `supabase/migrations/071_ctwa_capi_lead_stages.sql`
   through `075_capi_click_window.sql`, in order.
2. **Settings → Lead stages & Meta**:
   - Edit the stages and choose which Meta event each one sends.
   - Click **Fetch from Meta** to fill the **Dataset ID**. It creates the
     dataset if the WABA has none. You can also paste an ID.
   - Optional: paste a **Test event code** from Events Manager → Test
     events while you check everything works.
   - Switch on **Send conversions to Meta** and **Save**.

No new environment variables are required. The optional `META_API_VERSION`
env var (default `v27.0`) controls the Graph API version used for every
Meta call, including these events.

### Default stages

| Stage      | Meta event      | Notes                                   |
| ---------- | --------------- | --------------------------------------- |
| New        | _none_          | Default for every new contact           |
| Interested | `LeadSubmitted` | The lead replied and showed intent      |
| Qualified  | `QualifiedLead` | The signal Meta optimises toward        |
| Customer   | `Purchase`      | Sent with value + currency              |
| Lost       | _none_          | Was a real lead, did not buy            |
| Junk       | _none_          | See below                               |

Rename, recolour, reorder, add or delete stages freely. Deleting a stage
moves its contacts to the default stage.

Accounts created before migration 072 that still had the untouched four
071 stages get **Interested** and **Lost** added. Accounts that changed
their stages keep them as they are.

**Templates.** Settings → Lead stages & Meta → _Start from a template_
replaces the stages with a ready-made set (General, Real estate,
E-commerce, Education, Services). Contacts in a stage whose name exists
in the template stay in it; the rest move to the template's first stage.
Only the account owner sees it, folded away at the bottom of the stages
card; admins edit the stages themselves.

### Sending rules

- **Purchase value:** _auto_ (the contact's deal value, else the latest
  open deal), _only the contact's deal value_, _only the latest open
  deal_, or _a fixed amount_. A lead without an amount sends the account's
  usual amount (0 counts the sale without one); with none set, the event waits.
- **Without a click:** AI Agent, Setup, Lead stages. An automatic stage is
  marked when a message of ours contains its link, or when the customer's own
  words meet its rule, also while a person has the chat.
- **Ask before sending:** agents confirm before a stage change sends an
  event. The server enforces it: without the confirmation nothing changes.
- **Don't send when a lead moves back** (on by default): moving a lead to
  an earlier stage sends nothing. Coming back from an end stage such as Lost
  counts as moving on.

Every stage change is kept in `lead_stage_history` (who, from, to, when)
and shown under the stage picker in the contact panel. The _Recent
events_ card shows a hint when events keep failing (expired token,
missing permission, events older than 7 days) or when the test event
code is still set.

**For a Leads campaign** (objective _Leads_, conversion location
_WhatsApp_, goal _Maximize number of leads_): `LeadSubmitted` is the
event that matters. Meta unlocks the goal once at least one lead or
purchase event from an ad chat, marked within 7 days of the click, has
reached it. `QualifiedLead` and `Purchase` can be sent too; Meta does not
say whether the leads goal uses `QualifiedLead`. Source:
[Meta Business Help](https://www.facebook.com/business/help/575610661605746).

**About "Junk":** Meta has no negative/junk event for messaging
conversions. Leave junk stages on _Don't send to Meta_. Meta learns from
the leads you _do_ qualify or sell to.

### Finding leads

The contacts page has a **Lead** filter (stage, from an ad or not, Meta
status) and quick views: _Ad leads_, _Ad leads to follow up_ (still in
the default stage), _Meta failed_ and _Customers_ (stages that send
`Purchase`). Pick filters and **Save view** to share them with the team.
The newest event per contact is copied to `contacts.capi_last_*` by a
trigger (migration 073), so these filters stay fast.

### Results by ad and bulk sending

**Results by ad** (Settings → Lead stages & Meta) groups ad leads by the
ad that first brought them (`referral_source.source_id`) for the chosen
period, with a column per stage, events sent / failed, and Purchase count
and value (migration 074, `ctwa_ad_report()`).

**Send to Meta** in the contacts bulk bar sends the event mapped to each
selected contact's current stage, up to 100 contacts at a time. The usual
rules apply (ad leads only, one event per contact + event + click), except
the "don't send when a lead moves back" rule: choosing it means "send".

## Verify it end to end

`ctwa_clid` is only created by a **real ad click**, so test with a phone:

1. Put a **Test event code** in settings.
2. Click one of your live CTWA ads on a phone and send the first message.
3. Open the contact in wacrm. The panel should say _From a click-to-WhatsApp ad_.
4. Set the stage to **Qualified**. It should show _QualifiedLead sent to Meta_.
5. In Events Manager → your dataset → **Test events**, the event appears
   within a minute.
6. Clear the test code and save.

Meta [counts test events too](https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api):
the test code only makes them visible in Test events. The **Test event**
button uses your newest ad lead's click, so press it sparingly.

## Rules that are enforced for you

- `ctwa_clid` is sent **exactly as Meta delivered it** — never hashed or
  trimmed (a hashed id is accepted by Meta and silently matches nothing).
- `action_source = business_messaging`, `messaging_channel = whatsapp`.
- Meta does **not** deduplicate messaging events, so wacrm does: one event
  per _(contact, event, ad click)_. Moving a lead back and forth does not
  double count. A _failed_ event is retried when the lead is moved into
  the stage again, or from the **Retry** button.
- Meta rejects events older than 7 days. Retrying an old failed event
  refreshes its time only when you move the lead into the stage again.
- **Mark ad leads within 7 days of the ad click.** Meta credits a lead or
  purchase to the ad only when the chat is marked within 7 days of the
  click. Later events are accepted but count for no ad, and they do not
  help the _Maximize number of leads_ goal. The contact panel shows the
  days left. An event sent too late is shown in amber, not green.
- A send that was cut off (server restart, timeout) leaves the event in
  _Sending_. After 5 minutes it can be retried, and moving the lead into
  the stage again sends it. Each event is claimed by one sender at a time,
  so retries never double count.
- A reply from Meta with 0 events received is logged as failed.
- A returning lead who arrives through a new ad replaces the stored click
  id (latest click wins) so conversions attach to the click still inside
  Meta's attribution window. The first-touch referral shown on the
  contact is left untouched.
- Events are sent in the background, so changing a stage never waits on
  Meta. The result is written to `capi_events_log`.

## Troubleshooting

| Message in the log                                        | What to do |
| --------------------------------------------------------- | ---------- |
| _token is invalid or expired_ (code 190)                  | Re-save a valid access token in Settings → WhatsApp. |
| _lacks `whatsapp_business_manage_events` … not linked_ (10/200) | Add the permission to the token and link the dataset to the WABA in Events Manager. |
| _Meta Conversions is switched off or has no dataset ID_   | Settings → Lead stages & Meta. |
| _older than 7 days_                                       | Move the lead out of and back into the stage to send a fresh event. |
| _sent, but more than 7 days after the ad click_ (amber)   | Nothing to retry: Meta accepted it but credits no ad. Mark ad leads sooner. |
| _received 0 events_                                       | Check the dataset ID and the payload in Events Manager, then Retry. |
| Stuck on _Sending_                                        | Wait 5 minutes, then Retry (or move the lead into the stage again). |
| Nothing is logged at all                                  | The stage has no Meta event, or the toggle is off. |
| Logged as _skipped (not from an ad)_                      | The contact never had a click id — expected for organic leads. |

## For developers

- Migration: `supabase/migrations/071_ctwa_capi_lead_stages.sql`
  (`lead_stages`, `meta_capi_config`, `capi_events_log`, contact columns).
- Code: `src/lib/capi/` (`events.ts` pure payload rules, `dispatch.ts`
  orchestration), `src/lib/whatsapp/meta-api.ts` (`getOrCreateWabaDataset`,
  `sendConversionEvents`).
- API: `PUT /api/contacts/[id]/lead-stage`, `GET|PUT /api/capi/config`,
  `POST /api/capi/dataset`, `POST /api/capi/events/[id]/retry`.
- Click id capture: `recordCtwaClick` in the WhatsApp webhook.
- All stage changes should go through `PUT /api/contacts/[id]/lead-stage`
  so the event, log and dedupe stay in one place.
- Tenancy: every table is account-scoped with RLS; `capi_events_log` is
  read-only for members and written only with the service role. CI checks
  live in `supabase/ci/`.
