# Team invitations

Settings → Team & Access → People sends administrator-only invitations through Supabase Auth. Save an active person with an access profile first. A new login receives the invitation email; an existing login receives the password-recovery email. Both land on that company's `/auth/reset-password` page.

Each company uses its own Auth configuration and custom SMTP sender. Onboarding configures the sender, bilingual subjects and templates, and a 24-hour invitation/recovery link lifetime. The product templates live in `config/auth-email-templates/`; onboarding fills only the company-name placeholders and preserves Supabase's Go template variables. `config/team-invitations.json` selects email delivery for the app.

The `invite-user` Edge Function verifies the caller's Auth token, requires the Technical `users.invite` permission and AAL2 for enrolled MFA, rejects unapproved origins and redirects, and requires an active roster row. Public sign-ups remain disabled. Existing-login recovery does not change the person's bound Auth identity. Older tabs may still request a copyable single-use link; it remains in component state only and is never logged or saved to browser storage.

For the first owner, `node scripts/fleet/new-company.mjs ...` invites a new Auth login and links the returned Auth id to `public.users`. To send another owner email, use:

```sh
node scripts/fleet/owner-link.mjs --slug <slug> [--email <owner email>]
node scripts/fleet/owner-link.mjs --slug <slug> [--email <owner email>] --send
```

The first command is a dry run. The second reads the service key from the Supabase Management API and sends an invite for a new or never-signed-in login, otherwise a recovery email. It does not generate or persist a sign-in link.

Only approved Edge Functions are deployed by onboarding. Other capabilities retain their existing gates, and inactive or unprovisioned users remain denied.
