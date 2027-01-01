# Logins: who changes an email or a password

A client changes their own password in Settings → My account → Security, and is
offered this right after signing in with a password somebody made for them.
Everything else about a login is changed by the level above:

| Whose login | Who changes it | Where |
|---|---|---|
| An agency's owner | The platform's owner | Agency → Agencies → Login |
| A client's owner | The agency's owner and admins, and the platform's owner | Agency → Clients → Login |
| A member of a team (agency or client) | The owner and admins of that team | Settings → Team → the person → Email and password |
| The platform's owner | They themselves, with the current password | Settings → My account → Security |

An admin who is kept from something gives a new member no more than they have
themselves, and cannot change the login of a member who can do more (migration 205).

A new password is shown once and works until it is changed. Any change ends every session of that person at once. The CRM sends no
email or message about it. The change is kept in the history of the login and
in Settings → Team → Activity.

There is no sign-up page, no "Forgot password", no reset link and no invite
link. The old addresses lead to `/login`.

Who may change what of their own login is one function, `mayChangeOwn` in
`src/lib/admin/change-login.ts`. A client's name in the lists above is the name
of its owner (Settings → My account → Profile) and follows it (migration 207),
unless the client has set a brand name.

## How it is held

The trigger `guard_login` on `auth.users` (migration 204) refuses every change
of password, email or phone, and every reset mail or magic link, unless the
server wrote a permit in `login_permits` a moment before
(`src/lib/admin/change-login.ts`). So a call straight to Supabase Auth is
refused too.

In Supabase → Authentication, "Allow new users to sign up" must be **off**.

## The platform's owner forgot the password

In Supabase → SQL Editor:

```sql
update auth.users
set encrypted_password = extensions.crypt('a-new-password', extensions.gen_salt('bf', 10))
where email = 'the owner''s email';
```

The SQL Editor runs as `postgres`, which the trigger lets through.

## Before you turn on password encryption in a self-hosted Auth server

Auth's own database encryption (`GOTRUE_SECURITY_DB_ENCRYPTION_*`) writes the
password again at the next sign-in, which `guard_login` would refuse. Drop the
trigger first. It is off on hosted Supabase.
