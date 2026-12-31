# Admin panel: owner guide

The Admin page lets you give a friend their own CRM. They get their own
login and their own empty CRM, and they connect their own WhatsApp
number. You can see how each one is doing, reset their password, block
them, or open their CRM to help them.

Only you see the Admin page. Your clients never see it.

---

## 1. Turn it on (do this once, in this order)

**Step 1. Update the database.** Do this *before* you deploy. It does
not change anything for your own CRM, so you can do it any time.

1. Open the file `supabase/migrations/077_admin_panel.sql` and copy
   **all** of it.
2. Go to the **Supabase Dashboard** → your project → **SQL Editor** →
   **New query**.
3. Paste the whole file and click **Run**.
4. You should see **Success. No rows returned**.

**Step 2. Make yourself the admin.**

1. Still in the **SQL Editor**, open a new query.
2. Paste this line. Replace `<your login email>` with the email you use
   to sign in to the CRM. Keep the quotes.

   ```sql
   insert into platform_admins (user_id) select id from auth.users where email = '<your login email>';
   ```

3. Click **Run**. You should see **Success. No rows returned**.
4. To check it worked, run `select * from platform_admins;`. You should
   see **one row**. If you see none, the email does not match your
   login. Fix the email and run the insert line again.

**Step 3. Deploy.** Go to your repository on **GitHub** → **Pull
requests** → open the pull request for `admin-panel` → click **Merge
pull request** → **Confirm merge**. (If there is no pull request, merge
the `admin-panel` branch into `main` yourself.) Vercel deploys it by
itself. Wait until the deploy shows **Ready** in the Vercel dashboard.

If **Settings** → **WhatsApp** says it cannot load after deploying, you
skipped Step 1 (run 077). Go back and run Step 1 now.

**Step 4. Test with a pretend client.**

1. Sign in to your CRM and refresh the page. You should see a new
   **Admin** link in your profile menu, under **Settings**.
2. Click **Admin** → **+ New client**. Use a name like "Test" and an
   email address you own.
3. Copy the message it shows you.
4. Open an **Incognito** (private) window and sign in with the email
   and temporary password from the message. It should ask you to set a
   new password. Do that.
5. Back in your normal window, click **Block** on the test client.
6. While the test client is blocked, try signing in as them again from
   a new **Incognito** window. It should **fail**.
7. Then either click **Unblock**, or leave the test client blocked. Both
   are fine.

**Step 5. Turn off public sign-up.** Do this only after Step 4 worked.

1. Go to the **Supabase Dashboard** → **Authentication**.
2. Find the sign-up settings. They are under **Sign In / Providers**,
   or under **Settings** on some versions.
3. Turn off **Allow new users to sign up** and click **Save**.

Now nobody can make an account from the sign-up page. Team invites
still work, because they go through your server.

---

## 2. Add a client

1. Click **Admin** → **+ New client**.
2. Type their **Name** and **Email**, then click **Create client**.
3. You see a message with the sign-in link, their email and a
   **temporary password**. Click **Copy message** and send it to them
   on WhatsApp.

The password is **shown only once**. If you close the window before you
copy it, use **Reset password** to get a new one.

When they sign in for the first time, they must choose their own
password before they can use the CRM.

**Reset password** works the same way. Their old password stops
working right away, and you get a new temporary password to send them.

---

## 3. What your client does in their CRM

Send them these steps.

1. **Sign in** with the link, email and temporary password. Choose a
   new password (at least 8 characters).
2. **Create a Meta App.** Go to developers.facebook.com → **My Apps** →
   **Create App**, and add the **WhatsApp** product.

   Then switch the app to **Live** mode: use the **App Mode** toggle at
   the top of the Meta app dashboard. If the app stays in Development
   mode, real customer messages may not be delivered (only Meta's test
   webhooks arrive).
3. **Get a permanent access token.** In Meta Business Settings, create
   a **System User**. Assign it **both** the Meta app **and** the
   WhatsApp account (WABA), each with **full control**. Then generate a
   token for that app with these three permissions:
   - `whatsapp_business_messaging`
   - `whatsapp_business_management`
   - `whatsapp_business_manage_events`
4. **Connect WhatsApp.** In the CRM, go to **Settings** → **WhatsApp**
   and fill in:
   - **Meta App ID** and **Meta App Secret**: from Meta App →
     **App settings** → **Basic**.
   - **Phone Number ID** and **WhatsApp Business Account ID**: from
     Meta App → **WhatsApp** → **API Setup**.
   - **Permanent Access Token**: the token from step 3.
   - **PIN**: the 6-digit two-step verification PIN of the number.

   Click **Save Configuration**. The CRM sets up the webhook in their
   Meta App by itself.

   If the page says **"Saved, but the webhook could not be set up in
   your Meta App"**, it also shows a **Callback URL** and a **verify
   token**. Copy both into Meta App → **WhatsApp** → **Configuration**
   → **Webhook**, then subscribe to the `messages` field and the
   `message_template_status_update`, `message_template_quality_update`,
   `message_template_components_update` and, for Store,
   `payment_configuration_update` fields.
5. **Turn on AI.** Go to **AI Agents** → **Setup**. Choose **Google
   Gemini**, paste a key from Google AI Studio, and click **Save**.
6. **Turn on Meta events.** Go to **Settings** → **Lead stages &
   Meta**. Click **Fetch from Meta** to get the dataset ID, then turn
   on **Send conversions to Meta**.

**Important:** once an App ID is saved, messages for that account come
in **only** through that Meta App. Their WhatsApp number must be set up
under that same app in Meta.

You can follow their progress on the Admin page: click **Show
details** on their row to see the **Setup checklist** and their last
error.

---

## 4. Your own WhatsApp

Your own account keeps working the way it does today, using
`META_APP_SECRET` in Vercel. **Do not** fill in Meta App ID / Meta App
Secret on your own **Settings** → **WhatsApp** page, unless you really
want to move your own number to its own app.

---

## 5. What Block does

When you click **Block** on a client:

- They and their team members are signed out and cannot sign in.
- Their API keys stop working. Calls get a `403` error with
  `{ "error": { "code": "forbidden", "message": "account_blocked" } }`.
- Their bots, automations, flows and outgoing webhooks stop.
- New WhatsApp messages from their customers are **still saved**, so
  nothing is lost.
- All their data is kept.

**Unblock** turns everything back on, and they can sign in again.

You cannot block, reset or open your own account or another admin's
account.

---

## 6. Open CRM (to help a client)

**Tell the client first** that you can do this, and ask before you do it.

1. Click **Admin** → **Open CRM** on their row.
2. You get a **one-time sign-in link**. Copy it.
3. Paste it into an **Incognito** (private) window. If you open it in
   your normal window, you are signed out of your own CRM.

Every time you do this, it is saved. The client sees **"Admin opened
your CRM on <date>"** in **Settings** → **Login & security**.

Open CRM does not work while a client is blocked, or before they have
changed their temporary password.

---

## 7. Hosting note

Vercel's free **Hobby** plan is meant for non-commercial use. You chose
to stay on Hobby for now. If you start charging clients, or the CRM
becomes part of a business, move to a paid Vercel plan.
