# Google Workspace login and permissions

The visitor form remains public. Google sign-in is for the management application only. No CSAT files or Google Cloud settings were modified by this source update.

## One-time database update

For the existing reception database, run all of `db/004-google-users.sql` in its Neon SQL Editor. It adds `app_users` without changing visitor data. New installations can use the latest `db/001-schema.sql`, which includes this table.

## Reuse the CSAT OAuth client

1. Open https://console.cloud.google.com/auth/clients and select the Google Cloud project used by CSAT.
2. Open the **Web application** OAuth client.
3. Under **Authorized redirect URIs**, add this exact entry alongside the existing CSAT URI:

   ```text
   https://srv-visitor-management-vercel.vercel.app/api/auth/google/callback
   ```

4. Save. Do not replace the existing CSAT callback. The reception server flow does not require a JavaScript-origin entry.
5. Add the following privately in this visitor project's Vercel **Production** environment:

   | Variable | Value |
   | --- | --- |
   | `GOOGLE_CLIENT_ID` | The existing Web OAuth client ID |
   | `GOOGLE_CLIENT_SECRET` | That client's secret |
   | `GOOGLE_ALLOWED_DOMAINS` | `srvmedia.com`, or your actual verified Workspace domains separated by commas |
   | `APP_URL` | `https://srv-visitor-management-vercel.vercel.app` |

The existing `SESSION_SECRET` must remain stable. Never add a `VITE_` prefix to credentials. Request scopes are limited to identity: openid, email and profile. This is independent of n8n's saved SMTP and Meta credentials.

## Add the first Super Admin

1. Keep `ADMIN_PASSWORD` configured and password login enabled during setup.
2. Open `/manage` and use **Management password / recovery access**.
3. Open **Manage → Application Users**. Add your own Google Workspace email with role **Super Admin** and Active enabled.
4. Redeploy after adding the Google variables. Test **Continue with Google** using that approved account.
5. Add other Admins and Application Users. Google Workspace membership alone does not grant access: an active approved user record is also required.

To reuse a host or fixed recipient, open **Manage → Application Users → Add existing host / fixed recipient**. Search and select the person, review their saved name/email, choose a role and permissions, then **Save user access**. The default role is Application User with read-only visitor history. Missing emails must be added in **People & recipients** first. People already added as application users are marked in the selector; use **Edit access** on their existing account to change permissions or reactivate it. This copies their saved identity when access is granted; later contact edits and application access are managed separately. Creation records the source person in the application-user audit entry. No new SQL migration, OAuth settings or environment variables are required for this option.

## Roles

| Role | Access |
| --- | --- |
| Super Admin | All features; manages users, roles and permission checkboxes |
| Admin | Super Admin selects their allowed actions; defaults to history, reports, hosts, settings and notification retries |
| Application User | View visitor history by default. Super Admin can grant specific permissions per account, including a single permission for check-in and checkout. |

Super Admin can set permissions for each Admin and Application User. The available actions include visitor history, report downloads, host management, registration and messaging settings, notification retries, visitor check-in and checkout, and private selfies. The combined check-in and checkout permission, selfies, reports and retries require visitor history access. Super Admin manages user accounts, roles and permissions.

Permissions and active state are read from the database on every authenticated API request. Existing Google sessions therefore lose removed permissions immediately. Sign-in uses PKCE, signed state and nonce verification, Google's signed-token verification, verified email and hosted-domain checks, then a four-hour HttpOnly/Secure application session. Tokens and Google credentials are not stored in the browser bundle or audit history.

## Recovery and deletion passwords

The existing management password is powerful **Super Admin recovery access**. Keep it private to the owner. Once Google Super Admin sign-in is tested, you may set `DISABLE_PASSWORD_LOGIN=true` and redeploy to disable that login route. Do not remove recovery access before a Google Super Admin has successfully signed in.

If delegating history deletion to an Admin, set a **different** `MANAGE_PASSWORD` of at least 12 characters in Vercel Production and redeploy. Deletion requires both the assigned permission and this confirmation password. Do not share `ADMIN_PASSWORD` to delegate deletion: it is the recovery login password. When `MANAGE_PASSWORD` is absent, only Super Admin can use the existing recovery password for deletion confirmation.

## Controlled live checks

Test a permitted Super Admin, an Admin with one permission removed, a read-only Application User, an unlisted account, and a deactivated user. Confirm the read-only account cannot call write APIs directly. Test the approved production hostname; the callback must match exactly. No live OAuth credentials or Google accounts were used by the automated tests.

References: https://developers.google.com/identity/openid-connect/openid-connect and https://vercel.com/docs/environment-variables/managing-environment-variables

## Management password not visible or unavailable

The login page shows **Management password login** alongside Google. If password access is unavailable, that section explains the reason. The eye button shows/hides an entered password without submitting it.

For Production, set `ADMIN_PASSWORD` to at least 12 characters and set `DISABLE_PASSWORD_LOGIN=false` (or remove the disabling variable), then redeploy. Environment changes apply to a new deployment. If `ADMIN_PASSWORD_HASH` is configured, it takes precedence: update that hash or remove it when choosing to use `ADMIN_PASSWORD` instead.

The public `/api/auth/status` response returns a non-secret `passwordStatus` code: `available`, `disabled`, `too_short`, or `not_configured`. It returns neither the password nor its hash or exact length. Configuration diagnostics do not enable a disabled login or lower the password requirement.
