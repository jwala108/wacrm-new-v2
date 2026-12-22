# Admin panel: give friends their own CRM

Date: 2026-12-22
Status: reviewed, waiting for owner approval

## Why

The owner runs this CRM for their own business on one deployment
(Vercel + Supabase). They want to hand the same CRM, for free, to one or
two friends who run their own businesses. Each friend must get a fully
separate CRM (own leads, own WhatsApp number, own Meta events, own AI
chatbot), log in on the owner's existing link, and set everything up
**inside the CRM**. A friend must never need Vercel, Supabase or the
owner to paste their keys anywhere. It should feel like a paid SaaS:
the owner creates a login, sends it, the friend logs in and uses it.

## Goals

1. An **Admin** page that only the owner (the platform admin) can see.
2. Create a client from name + email. The CRM generates a temporary
   password and shows a ready-to-copy message (link, email, password).
3. On first login the client must set their own password before using
   anything.
4. The client connects WhatsApp by entering, in Settings → WhatsApp:
   App ID, App Secret, Phone Number ID, WABA ID, access token and PIN.
   The CRM registers the webhook in the client's Meta App itself.
   Inbound messages, statuses, template events and Meta conversion
   events all work for that client exactly as they do for the owner.
5. The client connects Gemini (or any provider) in Settings → AI. This
   already works per account; no change beyond making sure it is
   reachable.
6. Per client on the Admin page: health (WhatsApp, AI, Meta events, last
   customer message, last login, team size, last error), a setup
   checklist, **Reset password**, **Block / Unblock**, **Open CRM**.
7. **Open CRM** (owner's choice, "option B"): the owner can sign in as
   the client to help them. Every use is logged and the client can see
   the log.
8. Public sign-up is closed (Supabase setting), but a client can still
   invite their own teammates with the existing invite links.

## Non-goals

- Plans, payments, billing, usage limits, per-client feature switches.
- Deleting a client (Block is enough; deleting is one click from losing
  data).
- Showing any client secret back to anyone, including the owner.
- Meta Tech Provider / Embedded Signup (needs Meta App Review).
- A separate domain or webhook URL per client.
- Emailing credentials. The owner copies the message and sends it
  themselves (WhatsApp).

## Anti-goals (would be a failure even if it "works")

- A client seeing another client's data, or the Admin page.
- The owner's own WhatsApp stopping working after this ships. The
  owner's account has no per-account App Secret; it must keep using
  `META_APP_SECRET` from the environment, unchanged.
- Inbound messages being lost because an account is blocked.
- A stored secret readable in plain text from the browser or the API.

## Constraints

- One Next.js app, one Supabase project, one webhook URL
  (`/api/whatsapp/webhook`) for everyone. Routing is by
  `phone_number_id` / WABA id, as today.
- Tenancy already exists: every new auth user gets their own account and
  the `owner` role (`handle_new_user`, migration 017). Lead stages are
  seeded per account (071). RLS is `is_account_member(...)` everywhere.
- Secrets are encrypted with the existing `encrypt` / `decrypt`
  (`src/lib/whatsapp/encryption`). `whatsapp_config` writes are
  server-only (migration 067).
- Migrations are applied by hand in the Supabase SQL editor; the next
  file is `077_...sql` and must be applied **before** the deploy.
- All UI text goes in all four locale files (en, es, ko, pt);
  `src/i18n/messages.test.ts` checks they match.
- Every new top-level dashboard route must be added to
  `protectedPaths` in `src/middleware.ts` (`src/middleware.test.ts`
  enforces it).
- Hosting is Vercel Hobby for now (owner's decision; revisit if Vercel
  objects or money changes hands).

## Approaches considered

1. **One app, admin panel, per-account Meta App secret stored encrypted
   in the database (picked).** Friends enter everything in the CRM;
   nothing is redeployed per client; the webhook verifies each
   delivery against the matching account's own secret.
2. One app, but each friend's App Secret added to `META_APP_SECRET` in
   Vercel. Already supported (comma-separated list) but needs the owner
   to edit Vercel and redeploy per client, and the friend to hand over a
   secret. Rejected: the owner explicitly wants keys entered only in the
   CRM.
3. A separate deployment (Vercel + Supabase) per friend. Rejected: no
   admin panel, a different link per friend, and every fix deployed N
   times.
4. Become a Meta Tech Provider and use Embedded Signup. Rejected: needs
   Meta business verification and App Review; far too heavy for 1-2
   friends.

For support access, "health only" (option A) was offered; the owner
chose **option B**: health plus the ability to open the client's CRM.

## Design

### Who is the platform admin

New table `platform_admins (user_id uuid primary key references
auth.users)`. RLS: a signed-in user may read only their own row (so the
client can tell whether to show the Admin menu); no client writes. The
owner adds themselves once, after the migration, with:

```sql
insert into platform_admins (user_id)
select id from auth.users where email = '<owner login email>';
```

Every admin API route checks this table server-side (service role),
never trusting the client. *(My call: a table instead of an env var, so
no Vercel edit or redeploy.)*

### Database (migration 077)

- `platform_admins` as above.
- `accounts.disabled_at timestamptz null`: set when blocked.
- `whatsapp_config.meta_app_id text null` and
  `whatsapp_config.meta_app_secret text null` (encrypted, never
  selected into the browser; the settings GET returns only "is set").
- `admin_access_log (id, account_id, admin_user_id, created_at)`:
  one row per **Open CRM**. RLS: members of the account (admin+) can
  read their own account's rows; no client writes.
- `is_account_member(...)` returns false when the account has
  `disabled_at` set, so a blocked account's live sessions can no longer
  read or write anything through RLS. *(My call: one change that covers
  every table, instead of checks in every route.)*
- Must not change behaviour for accounts that are not disabled.

### Creating a client

Admin page → **+ New client** → name + email → server route
(`POST /api/admin/clients`):

1. Generate a temporary password on the server (crypto-random, about 12
   characters, no look-alike characters such as 0/O, 1/l).
2. `auth.admin.createUser({ email, password, email_confirm: true,
   user_metadata: { full_name: name }, app_metadata:
   { must_change_password: true } })`. This works even with public
   sign-up turned off.
3. `handle_new_user` creates the account (named after the client) and
   the `owner` profile. It swallows its own errors, so the route checks
   that the profile and account exist; if not, it deletes the auth user
   and reports the failure.
4. Respond with the password **once** (never stored, never logged). The
   UI shows the ready message:

   ```
   Your WACRM is ready
   Link: <site>/login
   Email: <email>
   Temporary password: <password>
   ```

   with a **Copy message** button. `<site>` uses `NEXT_PUBLIC_SITE_URL`
   when set, else the request origin (same rule as invite links in
   `src/app/api/account/invitations/route.ts`).

An email that already exists is refused with a clear message.

### First login: forced password change

`src/middleware.ts` already loads the user with `getUser()`, which
returns fresh `app_metadata`. If `must_change_password` is true, every
page except `/set-password`, `/auth/*` and sign-out redirects to
`/set-password`; API routes other than the set-password route answer
403. `/set-password` posts to a server route that sets the new password
and clears the flag with the admin API. Same minimum length as the
existing password form.

### Reset password and Block

- **Reset password**: new temporary password, `must_change_password`
  set again, same copy message shown once.
- **Block**: set `accounts.disabled_at`; ban every member of that
  account in Supabase Auth (stops new logins and token refresh); RLS
  (above) stops live sessions at once. The dashboard shows "This account
  is blocked, contact your admin" instead of a broken app.
- While blocked, the webhook still **stores** inbound messages and
  statuses (data stays safe) but skips flows, automations, AI auto-reply
  and outgoing public webhooks for that account. Scheduled automations
  and flows (cron routes) skip it too.
- Public API keys (`/api/v1/*`, `requireApiKey` in
  `src/lib/auth/api-context.ts`) use a service-role client, so neither
  RLS nor the auth ban reaches them. `requireApiKey` refuses every call
  for a blocked account with 403 `{ error: "account_blocked" }`. Owner's
  decision: everything stops, including leads pushed in through the API
  while blocked.
- **Unblock** reverses all of it.
- The owner cannot block their own account or another platform admin.

### Admin page

New route `/admin` (dashboard layout), shown in the sidebar under
Settings only for platform admins. Data from `GET /api/admin/clients`
(service role, platform-admin only). One row per account:

| Shown | Source |
|---|---|
| Name, owner email | `accounts`, `profiles` (role owner) |
| Status: Active / Password pending / Blocked | `disabled_at`, owner's `must_change_password` |
| Last login | owner's `last_sign_in_at` (auth) |
| Team size | count of `profiles` in the account |
| WhatsApp connected, own Meta App set | `whatsapp_config.status`, `meta_app_id` present |
| Last customer message | latest `conversations.last_inbound_at` |
| AI on, auto-reply on, AI replies this month | `ai_configs`, `ai_usage_log` (mode `auto_reply`) |
| Meta events on, last failure | `meta_capi_config.is_enabled`, latest failed `capi_events_log` |
| Last error | `whatsapp_config.last_registration_error` or the latest Meta event failure |

A setup checklist per client: password changed → WhatsApp connected →
AI connected → Meta events on.

The owner's own account appears in the list, marked "You", without
Block / Reset / Open buttons. Personal accounts that are only a
teammate's leftover (a user who signed up from an invite but has not
redeemed it yet) are left out of the list. *(My call.)*

### Open CRM (option B)

`POST /api/admin/clients/:accountId/open` (platform admin only):

1. Refused while the client is blocked or their password is still
   pending (otherwise the owner would land on the set-password screen).
2. `auth.admin.generateLink({ type: 'magiclink', email: <owner email> })`;
   build `<site>/auth/callback?token_hash=<hashed_token>&type=magiclink&next=/dashboard`.
   `src/lib/auth/callback.ts` already accepts `token_hash` + `magiclink`.
   No email is sent.
3. Insert an `admin_access_log` row.
4. The UI shows the link with **Copy link** and the note "Open it in an
   Incognito window, or you will be signed out of your own CRM". The
   link works once and expires on Supabase's normal schedule.

Inside, the owner acts as the client (messages go out as the client,
opening a chat clears unread). The client sees "Admin opened your CRM
on <date>" entries under Settings → Login & security.

### WhatsApp with the client's own Meta App

**Settings → WhatsApp** gains two fields: **App ID** and **App Secret**
(write-only like the access token; the page only shows "saved"). Both
optional: leaving them empty keeps today's behaviour, which is how the
owner's account keeps working.

On **Save Configuration** (existing `POST /api/whatsapp/config`), in
addition to today's checks:

1. If App ID/Secret are given, confirm the secret belongs to the app
   that issued the access token (`checkAppSecretOwnsToken` already does
   this check). Refuse with a clear message if not.
2. If the account has no verify token, generate a random one (the field
   can stay for owners who want to type their own).
3. Save the row (encrypted secret) **before** step 4, because Meta calls
   our `GET /api/whatsapp/webhook` handshake during step 4 and that
   handler looks the verify token up in the database.
4. Register the callback in the client's app:
   `POST /{app_id}/subscriptions` with the app token
   `app_id|app_secret`, `object=whatsapp_business_account`,
   `callback_url=<site>/api/whatsapp/webhook`, the verify token, and the
   fields the webhook handles (`messages` plus the template fields in
   `TEMPLATE_WEBHOOK_FIELDS`).
5. Subscribe the WABA to the app (already done today).

If step 4 fails, the save still succeeds and the page shows the callback
URL and verify token with copy buttons, plus Meta's error, so the client
can paste them in Meta by hand.

Message-template image headers use the account's `meta_app_id` when set,
else `META_APP_ID` (`src/lib/whatsapp/template-header-handle.ts`).

### Webhook signature with per-account secrets

Today `verifyMetaWebhookSignature` only tries the secrets in
`META_APP_SECRET`. New order:

1. Try the environment secrets exactly as today. If one matches, keep
   today's behaviour.
2. Otherwise parse the body (no side effects yet), collect the WABA ids
   (`entry[].id`) and `metadata.phone_number_id`s, load the matching
   `whatsapp_config` rows that have a `meta_app_secret` (bounded, e.g.
   at most 20), and try each decrypted secret with the same
   constant-time comparison.
3. No match → 401 as today.

The signer carries which secret matched and whether it came from the
environment or from an account. When routing each entry,
`isSignedByAccountApp` accepts:

- a config with its own `meta_app_secret` **only** if that secret is the
  signer;
- a config without one **only** if the signer is an environment secret
  (then today's rules apply).

Note today's shortcut (`!signer.hasOtherApps → true`) must not let an
account-signed delivery through to an account without its own secret.
So a delivery signed by one client's app can never be written into
another account.

The WhatsApp settings "subscribed to app" check
(`appSubscriptionState`) compares against the account's own
`meta_app_id` when set, else `META_APP_ID`.

### Sign-up and team invites

- `/signup` without an invite shows "Sign-ups are closed. Ask your admin
  for a login." and no form.
- `/signup?invite=<token>` keeps its form but posts to a new server
  route (`POST /api/invitations/:token/signup`) that checks the invite
  is valid and unused (same as peek), then creates the user with the
  admin API (`email_confirm: true`). The person then signs in and the
  existing redeem flow moves them into the inviter's account.
  Rate-limited per IP like peek/redeem.
- The owner then turns off **Allow new users to sign up** in Supabase.
  Accepted trade-off: an invited person is no longer asked to verify
  their email; the secret invite link stands in for that.

### Rollout order (owner)

1. Run `077_...sql` in the Supabase SQL editor.
2. Run the one-line `platform_admins` insert with their own email.
3. Deploy (push to main).
4. Test: create a test client, log in as it in Incognito, change the
   password, open the Admin page, try Open CRM and Block.
5. Turn off public sign-up in Supabase.

## Testing

Unit tests for: the password generator; signature verification with an
environment secret, a per-account secret, and a wrong secret;
`isSignedByAccountApp` refusing a delivery signed by another account's
secret; the middleware redirect for `must_change_password` (and the
pages it must not redirect); platform-admin guards on every admin route;
the health/checklist derivation; webhook skipping automations/AI for a
blocked account while still storing the message; `requireApiKey`
refusing a blocked account's key. Typecheck and the full
suite must pass. Live Meta calls cannot be tested here; the owner tests
with a real friend's app after deploy.

## Left to the builder

- Exact UI layout and component reuse (follow the existing settings
  pages; the agreed sketch is: client table + "New client" dialog +
  "login ready" panel with Copy message).
- File and route names beyond those named above.
- How the client knows to show the Admin menu (read own
  `platform_admins` row or a small `/api/admin/me`).
- Exact list of Meta subscription fields, from what the webhook handles.
