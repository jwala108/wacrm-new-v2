# Admin Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A platform-admin page where the owner creates client logins (temporary password, forced change), blocks/unblocks them, sees their health and can open their CRM; clients connect their own Meta App (ID + secret) entirely inside the CRM.

**Architecture:** Same Next.js app and Supabase project. A `platform_admins` table gates `/api/admin/*` (service-role). Blocking is `accounts.disabled_at`, enforced in `is_account_member`, Supabase Auth bans, `requireApiKey`, the webhook side effects and the crons. Per-account Meta App secrets live in a service-only table; the webhook tries environment secrets first, then the secrets of the accounts the delivery names.

**Tech Stack:** Next.js 16 (App Router, route handlers, middleware), Supabase (Postgres + RLS, `auth.admin` API via service role), next-intl, Vitest, Meta Graph API.

**Spec:** `docs/superpowers/specs/2026-12-22-admin-panel-design.md`

## Global Constraints

- Node is not on PATH: prefix commands with `export PATH="/home/ubuntu108/.nvm/versions/node/v26.15.1/bin:$PATH" &&`.
- Next migration file: `supabase/migrations/077_admin_panel.sql`. Idempotent (`IF NOT EXISTS`, `DROP ... IF EXISTS` before `CREATE`), like 076.
- Every UI string goes in `messages/en.json`, `es.json`, `ko.json`, `pt.json` (parity enforced by `src/i18n/messages.test.ts`).
- Every new top-level route under `src/app/(dashboard)/` must be added to `protectedPaths` in `src/middleware.ts` (`src/middleware.test.ts` enforces it).
- Secrets are stored only via `encrypt()` from `src/lib/whatsapp/encryption`, never returned to the browser, never logged. Temporary passwords are returned once in the API response, never stored or logged.
- Service-role client: `supabaseAdmin()` from `src/lib/flows/admin-client.ts`.
- Password minimum length: 8 (same as `MIN_PASSWORD` in `src/components/settings/password-form.tsx`).
- The owner's own account has no per-account secret and must keep working exactly as today with `META_APP_SECRET`.
- Error responses for routes use `toErrorResponse` / `UnauthorizedError` / `ForbiddenError` from `src/lib/auth/account.ts`.
- Builder's call recorded here: the per-account App Secret lives in its own table `account_meta_app_secrets` (RLS on, no client policies), not on `whatsapp_config`, because the WhatsApp settings page reads `whatsapp_config` with `select('*')` from the browser.

## Review Focus

1. Owner's account (no App ID/secret saved) still receives messages signed with `META_APP_SECRET` → accepted (Task 5 test).
2. A delivery signed by client A's own secret that names client B's phone number → ignored for B, and for an account without its own secret (Task 5 test).
3. Client saves App ID + Secret but Meta's `/{app_id}/subscriptions` call fails → save still succeeds and the response carries the callback URL and verify token for manual setup (Task 6 test).
4. Owner tries to block / reset / open their own account or another platform admin → 400, nothing changes (Task 3 test).
5. Creating a client whose email already exists → 409 with a clear message, no orphan account (Task 3 test).

---

### Task 1: Migration 077

**Files:**
- Create: `supabase/migrations/077_admin_panel.sql`
- Create: `src/lib/admin/admin-panel-migration.test.ts`
- Modify (only if its test fails): `src/lib/auth/redeem-invitation-migration.test.ts` (add the two new account-scoped tables to `tablesWithoutDomainData` with a one-line reason each)

**Interfaces:**
- Produces tables: `platform_admins(user_id uuid pk → auth.users on delete cascade, created_at)`; `account_meta_app_secrets(account_id uuid pk → accounts on delete cascade, meta_app_secret text not null, updated_at)`; `admin_access_log(id uuid pk, account_id uuid → accounts on delete cascade, admin_user_id uuid → auth.users on delete set null, created_at timestamptz default now())`.
- Produces columns: `accounts.disabled_at timestamptz null`; `whatsapp_config.meta_app_id text null` (check `^[0-9]{5,32}$` when not null).
- Produces SQL functions: `is_account_member(uuid, account_role_enum)` (same signature, now also false when the target account has `disabled_at`); `public.current_account_blocked() returns boolean` (SECURITY DEFINER; true when `auth.uid()`'s profile account has `disabled_at`), granted to `authenticated`.

- [ ] **Step 1: Write the failing test** `src/lib/admin/admin-panel-migration.test.ts` that reads `077_admin_panel.sql` and asserts (case-insensitive regex):
  - `create table if not exists platform_admins`, `account_meta_app_secrets`, `admin_access_log`
  - `add column if not exists disabled_at` on `accounts`, `add column if not exists meta_app_id` on `whatsapp_config`
  - the `is_account_member` body contains `disabled_at is null` (or `not exists ... disabled_at is not null`)
  - `enable row level security` for all three tables
  - `account_meta_app_secrets` has no `create policy` (service-only)
  - `revoke` of insert/update/delete on the three tables from `anon, authenticated`
  - `grant execute on function public.current_account_blocked() to authenticated`
- [ ] **Step 2: Run it, expect FAIL** (`npx vitest run src/lib/admin/admin-panel-migration.test.ts` → file not found).
- [ ] **Step 3: Write `077_admin_panel.sql`.** `platform_admins`: policy `platform_admins_select_own` `USING (user_id = auth.uid())`. `admin_access_log`: policy select `USING (is_account_member(account_id, 'admin'))`. Re-create `is_account_member` copying 017's body and adding the disabled check, keep `OWNER TO postgres` and grants. End with a comment block showing the owner's one-time insert:
  `insert into platform_admins (user_id) select id from auth.users where email = '<your login email>';`
- [ ] **Step 4: Run the new test + `src/lib/auth/redeem-invitation-migration.test.ts`, expect PASS** (add the new tables to `tablesWithoutDomainData` if the second fails).
- [ ] **Step 5: Commit** `feat(db): admin panel tables, account block, per-account Meta app (077)`.

---

### Task 2: Admin building blocks

**Files:**
- Create: `src/lib/admin/temp-password.ts`, `src/lib/admin/temp-password.test.ts`
- Create: `src/lib/admin/platform-admin.ts`, `src/lib/admin/platform-admin.test.ts`
- Create: `src/lib/site-url.ts`; Modify: `src/app/api/account/invitations/route.ts` (import it instead of its private `getBaseUrl`, `parseAllowedHosts`, `isHostAllowed`)
- Create: `src/lib/admin/client-health.ts`, `src/lib/admin/client-health.test.ts`

**Interfaces:**
- Produces: `generateTempPassword(): string`, which returns `XXX-XXX-XXX` from the alphabet `ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789` using `crypto.randomInt`.
- Produces: `requirePlatformAdmin(): Promise<{ userId: string; email: string; db: SupabaseClient }>`, where `db` is the service-role client. It throws `UnauthorizedError` with no session and `ForbiddenError` without a `platform_admins` row. Also `isPlatformAdmin(db: SupabaseClient, userId: string): Promise<boolean>`.
- Produces: `siteBaseUrl(request: Request): string`, the existing invitation base-URL logic moved verbatim.
- Produces:
  ```ts
  type ClientStatus = 'active' | 'password_pending' | 'blocked'
  interface ClientHealthInput {
    disabledAt: string | null; mustChangePassword: boolean
    whatsappStatus: string | null; metaAppId: string | null
    aiActive: boolean; aiAutoReply: boolean; aiRepliesThisMonth: number
    capiEnabled: boolean; lastCapiFailure: string | null
    lastRegistrationError: string | null; lastInboundAt: string | null
  }
  interface ClientSummary {
    status: ClientStatus
    checklist: { passwordChanged: boolean; whatsapp: boolean; ai: boolean; metaEvents: boolean }
    lastError: string | null
  }
  summarizeClient(input: ClientHealthInput): ClientSummary
  ```

- [ ] **Step 1: Write failing tests.**
  - temp-password: 200 calls all match `/^[A-HJ-NP-Za-km-z2-9]{3}-[A-HJ-NP-Za-km-z2-9]{3}-[A-HJ-NP-Za-km-z2-9]{3}$/`, and at least 199 are distinct.
  - platform-admin: mock `@/lib/supabase/server` (`auth.getUser`) and `@/lib/flows/admin-client`. No user → `UnauthorizedError`. A user without a row → `ForbiddenError`. A user with a row → returns `userId`.
  - client-health:
    - `disabledAt` set → `blocked`, even when the password is pending.
    - `mustChangePassword` → `password_pending`.
    - Otherwise → `active`.
    - `checklist.whatsapp` is true only when `whatsappStatus === 'connected'`.
    - `lastError` prefers `lastRegistrationError` over `lastCapiFailure`.
- [ ] **Step 2: Run them, expect FAIL.**
- [ ] **Step 3: Implement the three modules and move `siteBaseUrl`.**
- [ ] **Step 4: Run the new tests plus `src/app/api/account/invitations`, expect PASS.**
- [ ] **Step 5: Commit** `feat(admin): temp passwords, platform-admin guard, client health`.

---

### Task 3: Admin API routes

**Files:**
- Create: `src/app/api/admin/me/route.ts` (GET → `{ isPlatformAdmin: boolean }`; any signed-in user; `false` when not signed in)
- Create: `src/app/api/admin/clients/route.ts` (GET list, POST create)
- Create: `src/app/api/admin/clients/[accountId]/password/route.ts` (POST reset)
- Create: `src/app/api/admin/clients/[accountId]/block/route.ts` (POST `{ blocked: boolean }`)
- Create: `src/app/api/admin/clients/[accountId]/open/route.ts` (POST)
- Create: `src/lib/admin/clients.ts` (the data access the routes share)
- Test: `src/app/api/admin/clients/route.test.ts`, `src/app/api/admin/clients/[accountId]/actions.test.ts`

**Interfaces:**
- Consumes: Task 2 `requirePlatformAdmin`, `generateTempPassword`, `siteBaseUrl`, `summarizeClient`; Task 1 tables.
- Produces (`src/lib/admin/clients.ts`):
  - `listClients(db): Promise<AdminClientRow[]>`, where `AdminClientRow = { accountId, name, ownerUserId, ownerEmail, isYou: boolean, isPlatformAdmin: boolean, teamSize, lastLoginAt, lastInboundAt, whatsappConnected, ownMetaApp: boolean, aiActive, aiAutoReply, aiRepliesThisMonth, capiEnabled } & ClientSummary`
  - `loadClientOwner(db, accountId): Promise<{ userId: string; email: string; mustChangePassword: boolean; disabledAt: string | null; isPlatformAdmin: boolean } | null>`
- Response shapes:
  - POST create: `201 { accountId, email, password, loginUrl }`
  - POST password: `200 { email, password, loginUrl }`
  - POST block: `200 { blocked }`
  - POST open: `200 { url }`
  - `loginUrl = siteBaseUrl(req) + '/login'`

- [ ] **Step 1: Write failing tests.** Mock `requirePlatformAdmin` and the service client's `auth.admin` and table calls.
  - **GET:** a non-admin gets 403. Leftover personal accounts are excluded: an owner whose only account has no other members and who also appears as a member elsewhere is left out. The caller's own row has `isYou: true`.
  - **POST create:**
    - It calls `auth.admin.createUser` with `{ email, password, email_confirm: true, user_metadata: { full_name: name }, app_metadata: { must_change_password: true } }`.
    - It answers 201 with a `password` matching the Task 2 format.
    - An invalid email or empty name → 400.
    - A `createUser` error whose message mentions an already-registered email → 409 `{ error }`, and `deleteUser` is not called.
    - The profile and account missing after creation → `deleteUser(id)` is called and the route answers 500.
  - **POST password:** it calls `auth.admin.updateUserById(ownerId, { password, app_metadata: { must_change_password: true } })` and returns the new password.
  - **POST block `{blocked:true}`:**
    - It sets `accounts.disabled_at` and calls `updateUserById(member, { ban_duration: '876000h' })` for every profile in the account.
    - `{blocked:false}` clears `disabled_at` and uses `ban_duration: 'none'`.
  - **POST open:**
    - It calls `auth.admin.generateLink({ type: 'magiclink', email })` and returns `url === base + '/auth/callback?token_hash=' + hashed + '&type=magiclink&next=%2Fdashboard'`.
    - It inserts an `admin_access_log` row.
    - A blocked account → 400; a pending password → 400.
  - **Review Focus 4:** an `accountId` that is the caller's own account, or owned by a platform admin → 400 for password, block and open, with no `auth.admin` call.
  - **Every route:** a non-UUID `accountId` → 400. The rate limit uses `RATE_LIMITS.adminAction` keyed `admin:${userId}`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement the routes and `clients.ts`.** For `aiRepliesThisMonth`, count `ai_usage_log` rows with `mode='auto_reply'` since the first day of the current UTC month. For `lastLoginAt`, use `auth.admin.getUserById(owner).user.last_sign_in_at`. Read `mustChangePassword` from `app_metadata.must_change_password === true`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(admin): client create, reset, block and open-CRM API`.

---

### Task 4: Forced password change and blocked screen

**Files:**
- Modify: `src/middleware.ts`, `src/middleware.test.ts`
- Create: `src/app/(auth)/set-password/page.tsx`
- Create: `src/app/api/account/password/route.ts`, `src/app/api/account/password/route.test.ts`
- Modify: `src/hooks/use-auth.tsx` (`AccountStatus` gains `'blocked'`; after the profile resolves, call `supabase.rpc('current_account_blocked')`; when it returns `true`, the status is `'blocked'`)
- Modify: `src/app/(dashboard)/dashboard-shell.tsx`. When `accountStatus === 'blocked'`, render a full-page message (`AccountAccess.blockedTitle` / `blockedBody`) with a Sign out button instead of the app.
- Modify: `src/components/layout/account-access-alert.tsx` to ignore `'blocked'`, because the shell already handles it.

**Interfaces:**
- Produces: `POST /api/account/password` `{ password }`.
  - It requires a session, 8+ characters.
  - It calls `supabaseAdmin().auth.admin.updateUserById(user.id, { password, app_metadata: { must_change_password: false } })` → `{ ok: true }`.
- Middleware rule, applied when `user?.app_metadata?.must_change_password === true`:
  - **Allowed:** `/set-password`, `/auth/*`, `/api/account/password`, `/api/whatsapp/webhook`.
  - **Other `/api/*`:** 403 `{ error: 'password_change_required' }`.
  - **Other pages:** redirect to `/set-password`.
  - Refreshed cookies are kept, as for every existing branch.
  - `/set-password` without a session redirects to `/login`.

- [ ] **Step 1: Write failing tests.**
  - In `middleware.test.ts`, with a flagged user:
    - `/dashboard` → redirect to `/set-password`, and the rotated cookie is carried.
    - `/api/contacts` → 403.
    - `/set-password` → passes through.
    - `/api/account/password` → passes through.
  - An unflagged user on `/dashboard` → unchanged.
  - Password route:
    - Short password → 400.
    - No session → 401.
    - Success → `updateUserById` is called with the flag `false`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** The page has two fields (new password, confirm) and the same mismatch and length messages as `password-form.tsx`. On success it calls `supabase.auth.refreshSession()`, then `router.replace('/dashboard')`. Copy goes in the `SetPassword` namespace.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(auth): force password change on first login, blocked-account screen`.

---

### Task 5: Webhook accepts per-account App Secrets

**Files:**
- Modify: `src/lib/whatsapp/webhook-signature.ts` (`WebhookSigner` gains `source: 'env' | 'account'`; the sync `verifyMetaWebhookSignature` returns `source: 'env'`)
- Create: `src/lib/whatsapp/account-signature.ts`, `src/lib/whatsapp/account-signature.test.ts`
- Modify: `src/lib/whatsapp/app-binding.ts` (`AppBindingConfig` gains `meta_app_id?: string | null`); Create: `src/lib/whatsapp/app-binding.test.ts`
- Modify: `src/app/api/whatsapp/webhook/route.ts` (use `resolveWebhookSigner`); check `src/lib/whatsapp/template-webhook.ts` still selects `*`

**Interfaces:**
- Produces: `resolveWebhookSigner(db: SupabaseClient, rawBody: string, header: string | null): Promise<WebhookSigner | null>`.
  1. If `verifyMetaWebhookSignature(rawBody, header)` matches, it returns that.
  2. Otherwise it parses the body (invalid JSON → `null`) and collects `entry[].id` and `entry[].changes[].value.metadata.phone_number_id`, each capped at 20.
  3. It loads `whatsapp_config(account_id)` rows where `waba_id` is in the WABA ids or `phone_number_id` is in the number ids, then `account_meta_app_secrets` for those account ids.
  4. It decrypts each secret, skipping any that fail, and compares in constant time.
  5. On a match it returns `{ secret, hasOtherApps: true, source: 'account' }`; otherwise `null`.
- `isSignedByAccountApp(db, config, signer)` new rule, checked first:
  - If `config.meta_app_id` is set, it loads that account's `account_meta_app_secrets` row. It returns `true` only when `decrypt(row.meta_app_secret) === signer.secret`.
  - Otherwise, if `signer.source === 'account'`, it returns `false`.
  - Otherwise the existing logic runs unchanged.

- [ ] **Step 1: Write failing tests.**
  - account-signature:
    - Env-signed body → `source: 'env'`.
    - Body signed with account secret `S1`, whose rows map phone `111` to `acc-1` with secret `S1` → `source: 'account'`, `secret: 'S1'`.
    - Wrong secret → `null`.
    - Invalid JSON with no env match → `null`.
    - A body naming 50 numbers queries at most 20.
  - app-binding:
    - Review Focus 1: a config without `meta_app_id` and an env signer → `true` (single env secret).
    - A config with `meta_app_id` whose stored secret equals `signer.secret` → `true`.
    - Review Focus 2: a config with `meta_app_id` whose stored secret is a different string → `false`.
    - Review Focus 2: a config without `meta_app_id` and an account signer → `false`.
  - In the webhook `route.test.ts`, existing tests keep passing with an env-signed body.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `src/lib/whatsapp` and `src/app/api/whatsapp/webhook`, expect PASS.**
- [ ] **Step 5: Commit** `feat(webhook): verify deliveries with per-account Meta app secrets`.

---

### Task 6: Client's own Meta App in Settings → WhatsApp

**Files:**
- Modify: `src/lib/whatsapp/meta-api.ts`; Test: `src/lib/whatsapp/meta-api.test.ts`
- Modify: `src/lib/whatsapp/template-webhook.ts` (export `META_WEBHOOK_FIELDS: readonly string[] = ['messages', ...TEMPLATE_WEBHOOK_FIELDS]`)
- Modify: `src/app/api/whatsapp/config/route.ts`; Test: `src/app/api/whatsapp/config/route.test.ts`
- Modify: `src/lib/whatsapp/template-header-handle.ts` and its two callers (`src/app/api/whatsapp/templates/submit/route.ts`, `src/app/api/whatsapp/templates/[id]/route.ts`)
- Modify: `src/components/settings/whatsapp-config.tsx`

**Interfaces:**
- Produces: `subscribeAppWebhook(args: { appId: string; appSecret: string; callbackUrl: string; verifyToken: string; fields: readonly string[] }): Promise<void>`.
  - It sends `POST ${META_API_BASE}/${appId}/subscriptions`.
  - The form-encoded body carries `object=whatsapp_business_account`, `callback_url`, `verify_token`, `fields` (comma-joined) and `access_token=${appId}|${appSecret}`.
  - It throws via `throwMetaError` on failure.
- POST `/api/whatsapp/config` accepts optional `meta_app_id`, `meta_app_secret`.
  - `meta_app_id` must be numeric (`isNumericMetaId`) → otherwise 400 `field: 'meta_app_id'`.
  - A new App ID needs a secret, unless the same App ID is already saved with a secret.
  - The secret must own the token: `checkAppSecretOwnsToken` `'not_owner'` → 400 `field: 'meta_app_secret'`; `'unknown'` is allowed.
  - Verify token: when the request has none and none is stored, generate `crypto.randomBytes(24).toString('base64url')`.
  - Order:
    1. Run the existing checks and the WABA subscription.
    2. Save `whatsapp_config` (incl. `meta_app_id`).
    3. Upsert `account_meta_app_secrets` when a secret is sent.
    4. Call `subscribeAppWebhook` with `callbackUrl = siteBaseUrl(request) + '/api/whatsapp/webhook'` and `fields = META_WEBHOOK_FIELDS`.
  - The response adds `webhook_setup`:
    - `{ ok: true }` on success.
    - `{ ok: false, error, callback_url, verify_token }` on failure (plaintext verify token, this response only).
    - Absent when no App ID is configured.
- GET `/api/whatsapp/config` adds `meta_app_id` and `has_meta_app_secret: boolean`. `appSubscriptionState` uses `config.meta_app_id ?? process.env.META_APP_ID`.
- `ensureMediaHeaderHandle(payload, accessToken, accountId, appId: string | null)` uses `appId ?? process.env.META_APP_ID`; callers pass the account's `meta_app_id`.

- [ ] **Step 1: Write failing tests.**
  - meta-api: `subscribeAppWebhook` posts to `/123/subscriptions` with the expected form fields, and a Meta error throws.
  - config route:
    - Non-numeric App ID → 400.
    - `'not_owner'` → 400 naming the secret field.
    - Success → secret upserted encrypted (not equal to the plaintext) and `webhook_setup.ok === true`.
    - Review Focus 3: `subscribeAppWebhook` throws → 200, the row saved, `webhook_setup` has `callback_url` ending `/api/whatsapp/webhook` and a non-empty `verify_token`.
    - No App ID → no `webhook_setup` key and existing tests unchanged.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement the API changes and the settings UI.**
  - Two new inputs on the settings page: App ID (text) and App Secret (password field, write-only; placeholder "Saved" when `has_meta_app_secret`).
  - Short helper text: where to find them (Meta App → App settings → Basic).
  - When `webhook_setup.ok === false`, show the error plus copy buttons for the callback URL and verify token.
  - New strings go under `WhatsAppConfig` in all 4 locales.
- [ ] **Step 4: Run `src/lib/whatsapp src/app/api/whatsapp`, expect PASS.**
- [ ] **Step 5: Commit** `feat(whatsapp): connect the client's own Meta app from settings`.

---

### Task 7: Blocked accounts stop working everywhere

**Files:**
- Create: `src/lib/admin/account-blocked.ts`, `src/lib/admin/account-blocked.test.ts`
- Modify: `src/lib/auth/api-context.ts`, `src/lib/auth/api-context.test.ts`
- Modify: `src/app/api/whatsapp/webhook/route.ts`, `src/app/api/whatsapp/webhook/route.test.ts`
- Modify: `src/app/api/automations/cron/route.ts`, `src/app/api/flows/cron/route.ts`

**Interfaces:**
- Produces: `isAccountBlocked(db: SupabaseClient, accountId: string): Promise<boolean>` (reads `accounts.disabled_at`; read error → `false`, logged).
- Produces: `blockedAccountIds(db: SupabaseClient, accountIds: string[]): Promise<Set<string>>`.
- `requireApiKey` throws `forbidden('account_blocked')` (403) after the key lookup when blocked.
- Webhook `processMessage`:
  - The message is still stored, and unread and conversation are bumped as today.
  - When blocked it then returns before `dispatchInboundToFlows`, `resumeAwaitingReply`, `runAutomationsForTrigger`, `dispatchInboundToAiReply` and `dispatchWebhookEvent('message.received')`.
- Crons skip pending executions and flow runs whose `account_id` is in `blockedAccountIds`.

- [ ] **Step 1: Write failing tests.**
  - `api-context`: a valid key of a blocked account → 403 `account_blocked`.
  - Webhook route test with the account blocked: the message upsert happens, while flows, automations, AI and the public webhook mocks are not called.
  - The same test unblocked: unchanged.
  - account-blocked helpers: both functions behave as above.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(admin): blocked accounts stop API keys, bots and crons`.

---

### Task 8: Sign-up closed, team invites still work

**Files:**
- Modify: `src/app/(auth)/signup/page.tsx`
- Create: `src/app/api/invitations/[token]/signup/route.ts`, `route.test.ts`

**Interfaces:**
- `POST /api/invitations/[token]/signup` `{ full_name, email, password }`:
  - Rate limit per IP via `RATE_LIMITS.invitationRedeem`.
  - It validates the token with the `peek_invitation` RPC (same call as the peek route). If not ok → 400 `{ error }`.
  - Password 8+ characters.
  - It creates the user with `auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name } })`. An existing email → 409.
  - It returns `{ ok: true }`.
- Page behaviour:
  - Without `?invite`, the page shows the `SignupPage.closedTitle` and `closedBody` text and a link to `/login`.
  - With `?invite`, the existing form posts to the route above, then calls `supabase.auth.signInWithPassword` and `router.push('/join/' + token)`.

- [ ] **Step 1: Write failing tests.**
  - Invalid or used token → 400 and `createUser` not called.
  - Valid token → `createUser` with `email_confirm: true`.
  - Existing email → 409.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(auth): close public sign-up, keep invite sign-up`.

---

### Task 9: Admin page, sidebar link, access log for clients

**Files:**
- Create: `src/app/(dashboard)/admin/page.tsx`
- Create: `src/components/admin/clients-table.tsx`, `src/components/admin/new-client-dialog.tsx`, `src/components/admin/login-message-card.tsx`
- Create: `src/lib/admin/login-message.ts`, `src/lib/admin/login-message.test.ts`
- Modify: `src/components/layout/sidebar.tsx`, `src/middleware.ts` (`protectedPaths` += `'/admin'`)
- Create: `src/components/settings/admin-access-card.tsx`; Modify: `src/components/settings/security-panel.tsx`
- Modify: `messages/{en,es,ko,pt}.json` (namespaces `Admin`, `Sidebar.admin`, `Settings.security.adminAccess*`, `AccountAccess.blocked*`, `SetPassword`, `SignupPage.closed*`, plus Tasks 4, 6 and 8 keys if not added there)

**Interfaces:**
- Consumes: Task 3 routes and `AdminClientRow`.
- Produces: `buildLoginMessage(args: { loginUrl: string; email: string; password: string }): string`, which renders exactly:
  ```
  Your WACRM is ready
  Link: <loginUrl>
  Email: <email>
  Temporary password: <password>
  Please set a new password after your first login.
  ```

- [ ] **Step 1: Write the failing test** `login-message.test.ts`, asserting the exact string above for sample input.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement the UI**, following the existing settings components (Card, Button, Dialog from `src/components/ui`).
  - **Page access:**
    - The page calls `/api/admin/me`.
    - Non-admins see the 404-style "not found" message.
    - The sidebar shows **Admin** (Shield icon) under Settings only when `isPlatformAdmin`.
  - **Table:**
    - Columns: Client (name + email + "You" chip), WhatsApp (connected / own Meta app), AI (on / auto-reply / replies this month), Meta events, Last message, Last login, Status chip (green Active, amber Password pending, red Blocked).
    - Each row expands to show the checklist and the last error.
  - **Actions:**
    - Reset password, Block/Unblock (confirm dialog) and Open CRM. None of them appear on the "You" row or on platform-admin rows.
  - **New client** (dialog with name + email) and **Reset password** both end in `LoginMessageCard`, which shows the message and a **Copy message** button (`navigator.clipboard.writeText`), plus the note "Shown only once".
  - **Open CRM** shows the link, a **Copy link** button and the note "Open it in an Incognito window, or you will be signed out of your own CRM".
  - **`AdminAccessCard`:** reads `admin_access_log` for the account (RLS), newest 10, and renders "Admin opened your CRM on <date>". It renders nothing when the list is empty.
- [ ] **Step 4: Run `npx vitest run src/lib/admin src/i18n src/middleware.test.ts` and `npx tsc --noEmit`, expect PASS.**
- [ ] **Step 5: Commit** `feat(admin): admin page, sidebar link and access log card`.

---

### Task 10: Owner guide and full verification

**Files:**
- Create: `docs/admin-panel.md`

- [ ] **Step 1: Write `docs/admin-panel.md`.**
  - **Owner rollout, in order:**
    1. Run 077 in the SQL editor.
    2. Run the `platform_admins` insert with your own email.
    3. Push to deploy.
    4. Test with a dummy client in Incognito.
    5. Turn off "Allow new users to sign up".
  - **Client setup steps:**
    1. Log in and set a new password.
    2. Create a Meta App (WhatsApp product).
    3. Get a System User token with `whatsapp_business_messaging`, `whatsapp_business_management` and `whatsapp_business_manage_events`.
    4. Fill Settings → WhatsApp (App ID, App Secret, Phone Number ID, WABA ID, token, PIN).
    5. Add the Gemini key in Settings → AI.
    6. Turn on events in Lead stages & Meta.
  - **What Block does.**
  - **Open CRM etiquette:** tell the client first.
- [ ] **Step 2: Full checks.**
  - Run: `npx tsc --noEmit && npx vitest run && npx eslint src/app/api/admin src/lib/admin src/components/admin src/middleware.ts src/lib/whatsapp/account-signature.ts src/lib/whatsapp/app-binding.ts`
  - Expected: typecheck clean, all tests pass (the known flaky AI-usage test may fail once; rerun), no new lint errors.
- [ ] **Step 3: Commit** `docs: admin panel owner guide`.
