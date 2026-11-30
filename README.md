# SRV Media Visitor Centre

Vercel-ready visitor registration and management app, with Neon PostgreSQL records and n8n email/WhatsApp delivery. Verdana, SRV branding, responsive laptop/tablet/mobile layouts. The visitor form needs no login; management supports Google Workspace sign-in with Super Admin, Admin, Application User and Staff / Desk User roles, plus owner password recovery during setup.

See [APP-UPGRADE-SETUP.md](APP-UPGRADE-SETUP.md) for the office/group/checkout upgrade, private Google storage setup and the intentionally disabled OTP integration.

## What is included

- Self-service check-in with the Indian flag and **+91 selected by default**, selectable international calling codes, a searchable multi-select host dropdown with photos/designations and Clear/Cancel/OK controls, plus an optional typed unlisted name. POC IDs and contact details are not displayed in the guest list. After submission, **Register another visitor** clears the previous details and starts a new request.
- Selected reachable hosts receive personal approval actions. Other fixed recipients receive information only. Duplicate contacts are combined, and hosts without contacts still appear in the form.
- **Only selected hosts can approve or reject.** Any selected host approval approves the visit; all selected hosts must reject with reasons for rejection. Fixed recipients who are not selected hosts receive informational arrival and final-decision notifications, with no approval buttons. The server also rejects any old fixed-only action link.
- A fixed recipient who is also a selected host receives one combined approval request per channel, not two arrival copies. They also receive the later outcome as a fixed recipient. Other selected hosts see the result on their existing action page; staff outcome alerts go to the fixed recipients. The visitor continues to receive their opted-in status updates.
- Every host response and blocked change is audited. Final decisions are immutable. Pending obsolete host action requests are cancelled after a decision; informational fixed-recipient arrival alerts are still sent.
- Hosts without contact details remain in the selected group. Their response is not assumed. Visits with only an unlisted typed host stay pending for follow-up; fixed recipients are notified but never gain fallback approval rights.
- Host management supports Excel/CSV bulk upload with a template, validation preview and atomic confirmation. Existing Host IDs update records; blank IDs create new hosts. Bulk upload preserves existing fixed membership but cannot grant it to a new recipient.
- Hosts can have a designation, optional department and optional photo. The visitor list shows **Name (Designation)** and the photo or initials. The recorded visit retains the selected designation labels even if profiles are edited later.
- Email actions open a secure confirmation/reason page. WhatsApp Approve acts on the verified sender; Reject sends a link to the same reason page. No decision is recorded by opening an email link alone.
- Optional welcome email/WhatsApp immediately after form submission, before approval. The welcome email includes guest Wi-Fi and company/video links. The WhatsApp welcome uses the approved two-variable template: visitor name, then visit reference. WhatsApp to guests requires their form opt-in.
- Dashboard, visitor search, inclusive IST date filters, multiple statuses/hosts with staged Clear/Cancel/OK controls, Reset all, CSV export, Excel export with audit history, and permanent visit history. Routine deletion is disabled; the old cleanup API cannot remove history. OK applies selections; Reset all clears draft and applied selections, dates, search and pagination. Exports use the same applied filters. Host filters include historical designation labels and unlisted names.
- Google sign-in and an approved-user list with server-enforced roles. Super Admin chooses permissions per Admin or Application User. Application Users start with view access and can be granted specific actions, including a combined permission for visitor check-in and checkout. See [GOOGLE-LOGIN-SETUP.md](GOOGLE-LOGIN-SETUP.md) for the additive database migration, exact callback and first-master setup.
- Office-based host filtering, company/designation, Individual/Group arrivals, per-member private Drive selfies when enabled, reception-assisted registration, personal host checkout links, per-member departure audit and an automatic Google Sheet copy. Visitor-year and all-time totals count people.
- OTP generation and verification are prepared but disabled until the dedicated delivery workflow and incoming-router isolation are connected. No SMS.
- n8n delivery outbox with immutable snapshots, safe claim tokens and explicit delivery results. Ambiguous sends are not automatically resent.

## Upload to your NEW GitHub repository

Use **the contents of this `reception-app` folder as the repository root**. `package.json`, `vercel.json`, `src`, `api`, `server`, `db`, `n8n`, `.github` and this README belong at the top level. Include `package-lock.json` and `.gitignore`. Exclude `node_modules`, `dist` and all `.env` files. No local app server is needed.

If you upload the parent project instead, set Vercel's **Root Directory** to `reception-app`; the included GitHub Actions file also needs to be moved to the actual repository root with its commands scoped to that folder. A separate repository containing this folder's contents is simpler.

## Connect to Vercel

1. Import the new GitHub repository. Framework: **Vite**; Build Command: **npm run build**; Output Directory: **dist**; Node.js: **24.x**. `vercel.json` supplies the API and SPA routes.
2. Create a **new, separate Neon PostgreSQL database** from Vercel Marketplace or Neon. Choose its free plan and a region near your Vercel Function. Never use the CSAT database.
3. Run [db/001-schema.sql](db/001-schema.sql) in that database's Neon SQL Editor. If you already installed the earlier reception package, also run [db/002-host-only-approvals.sql](db/002-host-only-approvals.sql) and [db/003-host-profiles.sql](db/003-host-profiles.sql) once before using this update. These migrations preserve historical responses, apply host-only approval rules and add profile fields. They do not send messages. Pause registration and delivery while upgrading, apply SQL, deploy the updated app and n8n imports, then reopen after testing. This does not create or change anything in CSAT.
4. Add these **private Vercel environment variables** for Production. No variable has a `VITE_` prefix:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Neon pooled connection string, including `sslmode=require` |
| `APP_URL` | Exact production origin, e.g. `https://your-project.vercel.app`, without a trailing slash |
| `SESSION_SECRET` | Random secret, at least 32 characters; keep stable |
| `ADMIN_PASSWORD` | Your private management/login password, at least 12 characters |
| `N8N_WEBHOOK_SECRET` | Separate random secret, at least 32 characters; same value as the n8n Header Auth credential |
| `N8N_DISPATCH_URL` | Production URL of workflow 01's Dispatch webhook |

An optional `ADMIN_PASSWORD_HASH` in scrypt format overrides `ADMIN_PASSWORD`. The included helper can produce one, but it is not required for deployment. The `.env.example` contains placeholders only. Do not upload actual environment files or credentials.

5. Deploy/redeploy after setting environment variables. Open `/manage` and sign in with `ADMIN_PASSWORD` through owner recovery access. To enable Google sign-in, existing installations must also run `db/004-google-users.sql`; follow [GOOGLE-LOGIN-SETUP.md](GOOGLE-LOGIN-SETUP.md) and add an active Google Super Admin before disabling password access. Assign Admin permissions in Manage → Application Users. Keep the recovery password private. Routine history deletion is disabled.
6. Manage → People & recipients: add POCs and fixed recipients. Mark each person's role and active status. Email and phone can be blank for POCs. At least one fixed recipient must be reachable on an enabled channel before registration can open.
7. Import/configure the n8n workflows described in [n8n/SETUP.md](n8n/SETUP.md). Set the exact authorized sender alias under Manage → Messaging & welcome. The WhatsApp switch enables host requests, fixed-recipient alerts and opted-in visitor messages; welcome messages also require the welcome switch. Do not enable WhatsApp until all selected templates are approved and configured. Settings can be saved with registration closed during setup. Opening registration requires a valid `N8N_WEBHOOK_SECRET` as well as the application origin/session configuration; the UI names missing variables. Immediate sending needs `N8N_DISPATCH_URL`.
8. Enable **Accept visitor registrations**. Opening the form never requires a management password. Share `/` as the form URL. The management sidebar generates a QR for the actual deployed origin.

Preview deployments may render the UI, but mutations accept only `APP_URL` as their origin. Use a separate preview database, separate secrets, separate n8n test workflows and a matching preview `APP_URL` for full preview testing. Do not send preview notifications to production recipients.

## Live verification after deployment

1. Keep outbound recipient details limited to your own test contacts while testing.
2. Check the form on a phone, tablet and laptop. Select two POCs and also test a typed unlisted name.
3. Submit once; confirm the dashboard has one visit and both channels reach all test approvers. Refreshing/retrying the same submission must not duplicate the visit.
4. Confirm selected hosts receive approval controls. A fixed recipient not selected as host must receive an informational alert with no buttons. If the same person is both selected and fixed, they must receive one arrival request per channel.
5. Approve as one selected host: late clicks show the existing result and actor. For another visit reject as one host: it stays pending. Reject as all selected hosts: it becomes rejected. Fixed-only recipients must be unable to approve or reject through any channel.
6. Test sender identity, Reply-to, opted-in and opted-out WhatsApp visitors, welcome information, exports and immutable group checkouts.
7. Replace the old Google Form QR with the new app QR only after these checks pass. This source does not alter or migrate your working Google Form.

## Bulk hosts, designation and photos

Manage → People & recipients provides **Download template**, **Upload hosts**, and **Export hosts for update**. Columns: Host ID, Name, Designation, Department, Email, WhatsApp, Active, Photo URL. Use `.xlsx` or UTF-8 `.csv`, at most 500 rows and 2 MB. Name is required; department, designation, contacts and photo are optional. Numbers can include the country code with or without `+`. Preview first; every error must be fixed before confirmation. An existing Host ID updates that person and preserves their fixed-recipient membership. Without an ID, a new host is created; names are never used to guess updates. Re-export existing hosts when editing them in bulk.

For optional photos, create a **public Vercel Blob store** and connect it to the reception Vercel project for **Production**. Confirm `BLOB_STORE_ID` identifies that public store, then redeploy. The SDK reads Vercel's automatically managed, rotating authentication; do not copy or manually create a `VERCEL_OIDC_TOKEN`. The connected-store method takes precedence over a legacy `BLOB_READ_WRITE_TOKEN`, which remains supported when no store ID is configured. A `BLOB_WEBHOOK_PUBLIC_KEY` alone is not an upload credential. Store access cannot be changed after creation: if you created a Private store, create a new Public store, disconnect the Private store from this project, and connect the Public store instead. Keep the original store and its contents. Save a host, open Edit, and choose Upload photo. The browser resizes the original and the server verifies/re-encodes it into a 256×256 WebP. Only approved public-facing staff headshots belong here. Photos save immediately; removing/replacing an uploaded photo also attempts to clean up the old unreferenced Blob. Other profile changes save with Save person.

The visitor list loads photos lazily and shows initials when no image is present or loading fails. Uploaded photos are public assets and use the Blob storage/transfer allowances. Names, visitor records and approval history remain in the private database. A Photo URL supplied in bulk must be a direct public Vercel Blob WebP/JPG/PNG URL. Removing a URL through bulk import does not automatically delete the original file; manage those unused files in Blob storage.

## Operational behaviour

- When sharing CSAT's WhatsApp number, configure [the separate shared receiving workflow](n8n/SHARED-WHATSAPP-SETUP.md). It routes signed visitor button payloads to Workflow 02 and other messages to the original CSAT webhook. CSAT code and workflows remain unchanged. A live Meta callback switch is a separate step after testing and review, and adds a shared routing dependency; keep the previous callback and verify token for rollback.
- Submission saves the visit and notification jobs before contacting n8n. The dispatch webhook acknowledges immediately. An hourly recovery trigger handles missed dispatches; it does not delay the initial send. If n8n is down, the visit remains recorded and pending sends remain queued. n8n must be hosted separately and stay online.
- Free hosting and database quotas still apply. Neon can sleep when idle and wake for queries. Keep the dashboard refresh manual to avoid keeping free database compute active unnecessarily. These are not uptime guarantees. Vercel Hobby's personal/non-commercial eligibility restriction remains applicable.
- Email/WhatsApp `sent` means provider acceptance, not read/delivered confirmation. Delivery/read receipts are not implemented. A provider timeout or unconfirmed result is `unknown`; check provider records before any resend. Only definite failures have the app's guarded retry action (maximum three attempts).
- Legacy approval links use the configured 1–72 hour lifetime. Verified-entry booking/arrival links use the original 15-day registration window; actual-arrival decisions also require verification from today. Expiry does not automatically reject a visit.
- Visit history is retained; routine deletion and the old cleanup API are disabled. Email, WhatsApp, n8n execution data and database backups have their own retention.
- Authorized staff can see visitor information and the welcome settings. Guest Wi-Fi credentials should be for the guest network. Successful n8n execution payloads are not retained by the supplied workflow settings; error executions can still contain private data, so set appropriate n8n retention.

## Verification included with these files

`npm run check`, `npm test`, and `npm run build` run in GitHub Actions on Node 24. Tests use an isolated embedded PostgreSQL engine and fictional contacts, with no live email/WhatsApp sends. No local server is needed. The database tests do not substitute for testing live PostgreSQL concurrency and n8n credentials on your deployed preview.

## Reference documentation

- [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite)
- [Vercel Marketplace databases](https://vercel.com/docs/marketplace-storage)
- [Neon free plan](https://neon.com/pricing)
- [n8n Send Email using SMTP](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.sendemail/)
- [n8n webhooks](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/)

This is source preparation only. No live database, GitHub repository, Vercel project, Meta template or n8n workflow was created or changed by preparing these files.

## Verified entry upgrade (disabled by default)

See [the rollout and desk guide](VISIT-FLOW-UPGRADE.md) for Staff accounts, saved profiles, 15-day entry passes, fresh host approval on arrival and email-only departures. The new flow requires both server and application switches. Existing visits and CSAT integrations retain their original behavior. Only the entry pass needs a new WhatsApp template; existing templates handle arrival requests, fixed alerts, decisions and welcome. See [the entry-pass template and mappings](n8n/VISIT-FLOW-TEMPLATES.md).


Public New, Returning and Service/Worker registrations require phone OTP before continuing. The first OTP verifies the phone and retrieves saved details; the separate entry pass follows host booking approval when verified entry is enabled. VIP registration is available only to authorized staff. Reception can also register unverified workers or guests without a mobile number, recording a reason. The new entry-pass sender uses Authentication Copy code; see the template guide above.
