# Visitor app upgrade — application phase

The existing n8n workflows, shared incoming router, Meta callback, SMTP credentials and CSAT application are unchanged in this release. Existing WhatsApp templates keep their current parameter order and counts. No real messages or cloud files are sent/created by automated tests.

## Deployment

1. Push this repository and let Vercel build. Existing APP_URL, DATABASE_URL, SESSION_SECRET, Google sign-in and notification variables stay in place.
2. The API applies the additive `005-visitor-operations` migration once, under a PostgreSQL transaction/advisory lock. It backfills one lead member for historical visits and preserves decisions, notifications and audit history. Existing records keep an empty office rather than inventing a location. New requests default to Pune. Fresh databases still start with `db/001-schema.sql`.
3. If the deployment database role cannot change the schema, run `db/005-visitor-operations.sql` in Neon SQL Editor using the owner role first. That SQL is safe to rerun. The app role needs read access to the migration marker and its normal read/write access to the visitor tables. The runtime migration is bundled as code, so it does not depend on SQL files being included in the serverless output.
4. In Manage > People, assign office locations to hosts. Pune, Kolkata and Delhi are supported; empty assignments temporarily mean all offices. Office filtering is enforced in the API as well as the form. The bulk upload template adds an Office locations column; older eight-column files still work and preserve existing assignments.
5. Add Ravi Jaiswal and Manish Tripathi for Kolkata manually, with the correct contacts. No invented records are seeded.

## My Drive and Google Sheet

Use the Google account that should own these files. This is a separate authorization from staff sign-in.

1. In Google Cloud, enable **Google Drive API** and **Google Sheets API** for the OAuth client project.
2. Add this Authorized redirect URI to the Web application OAuth client, keeping all CSAT and sign-in URIs:
   `https://srv-visitor-management.vercel.app/api/storage/google/callback`
3. The existing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET can be used. For a separate storage client, set GOOGLE_STORAGE_CLIENT_ID and GOOGLE_STORAGE_CLIENT_SECRET in Vercel Production and redeploy.
4. Sign in as Super Admin. Open Manage > Google storage & history > Connect my Google Drive. Select your intended owner account and grant the requested access. Workspace policies may require administrator approval. Use an appropriate Internal or published OAuth configuration for long-lived offline access rather than an External Testing grant.
5. The app creates **SRV Visitor Management** in that account's My Drive and a **SRV Visitor History** Sheet in it. It requests `drive.file`, not access to every Drive file. Refresh tokens are encrypted in Neon using a key derived from SESSION_SECRET. Rotating that secret requires reconnecting storage.
6. Files are private initially. Share the folder and/or Sheet with the people you choose in Drive; the app does not create public links or change sharing. Keep the managed **Visitors** tab and **Member ID** column intact. Use a separate tab or workbook for analysis. Share a read-only copy if users should not edit managed rows.
7. After connection, enable **Require a selfie for every visitor** under Messaging & welcome. This setting remains off during rollout so existing registration keeps working before Google setup. When enabled, every lead and companion needs a selfie. The API checks it too.
8. Photos are re-encoded as WebP, at most 640 pixels on the longest edge and 200 KB each, with metadata removed. Bytes are uploaded only to Drive. Neon stores file IDs and visitor names; filenames include the visitor name, VIS reference and member UUID. Authorised staff see photos through a private app endpoint. After successful check-in, the app files new selfies under **Guest Photo → YYYY-MM-DD**, using the visit date in India time. A date folder is created only when a confirmed visit for that date has a new photo. Existing files and the history spreadsheet stay in place. Unsubmitted uploads are cleaned up after a day when the background worker runs.
9. Every arrival, host response and checkout queues an idempotent Sheet update. Updates normally run after the app response. The existing notification worker's claim call also retries queued copies, without changing that workflow. The storage screen displays pending/error status, offers a history backfill and refreshes while copies are pending. A retry matches permanent member IDs rather than blindly appending another row.
10. Google outages leave the live Neon history intact. Required selfies need Drive available at registration; disable that setting temporarily if your operating policy allows registration without photos during an outage.

Google docs: [file-scoped authorization](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), [Drive uploads](https://developers.google.com/workspace/drive/api/guides/manage-uploads), [Sheets value updates](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/update).

## Reception and checkout

- Super Admin can delegate **Check in and check out visitors** and **View private visitor selfies** to any Admin or Application User. Enable **View dashboard and all visitor history** before granting either permission. Existing accounts with only one attendance action keep it until their access is edited.
- Public New, Returning and Service / Worker registration requires phone OTP before continuing. VIP registration remains inside the staff application, with VIP management permission required for a new VIP. After verification, returning details are filled automatically. Guests without WhatsApp use reception-assisted registration, where an authorized operator records the unverified status and reason.
- Individual and Group registrations retain each name, photos when enabled, headcount, office, lead company/designation and the selected hosts. Only the lead phone can be verified. Registration counts as arrival, including visits later rejected.
- Host arrival emails include a personal checkout link. After approval, hosts also receive a departure email request, and their response page links to checkout. Reception can record checkout from Visit information.
- Opening any link performs no checkout. Confirming records the selected members, actual departure time in IST, recording time, actor and channel. The first confirmation for each member is immutable. Other email/WhatsApp entry points use this same checkout endpoint and show who already checked out each person. Remaining group members stay actionable.
- Departure emails identify the visitors and who recorded departure. WhatsApp checkout templates and reminders will be connected in the workflow phase.
- Routine visit-history deletion and its permissions are removed. The old cleanup endpoints cannot delete records, even with a former password or preview token. Notification retention can be designed separately; this update does not purge existing records.
- Visitor-year/all-time/today totals count people. Approval counts count registrations. Historical office values are left unassigned and included in unfiltered totals.

## OTP — mandatory for public registration

No SMS is included. Public New, Returning and Service / Worker registration requires phone verification. Configure and test Workflow 04 and shared-router isolation before enabling **OTP_ENABLED=true** and **OTP_ROUTER_ISOLATED=true**. Until those checks pass, leave them false: the public form directs guests to reception, where authorized staff can register unverified visitors with a reason. Codes never enter Visitor Workflow 01's notification queue.

The app sends a six-digit code only to a dedicated OTP_DELIVERY_URL, using a separate x-visitor-otp-secret header. Set OTP_DELIVERY_SECRET to a random secret of at least 32 characters later. The future workflow must send the authentication template `reception_phone_verification`, language `en`, Copy code button, five-minute expiry and five-minute delivery TTL. It must return JSON `{ "accepted": true, "messageId": "wamid..." }` only after Meta accepts the message. A generic HTTP 200 is insufficient.

Future sender request: `{challengeId, phone, code, template, language, expiresInSeconds:300, deliveryTtlSeconds:300}`. Store only the code hash in Neon, never the plaintext OTP. Expired challenge records are removed after a day by the app worker; successful verification time remains on the permanent visit record. Resends are limited to once per minute, ten per number per day, plus IP limits. Verification locks after five wrong attempts; the code expires in five minutes. The verified proof is phone/request bound, lasts thirty minutes and is consumed during registration. Changing the number requires another verification.

Only successful OTP verification returns a basic returning profile (name, email, company, designation). Public phone lookup never exposes visit history. Phone verification is separate from privacy acknowledgment and WhatsApp-update consent; it is not a legal compliance guarantee.

For Meta's **I didn't request a code**, the future shared router must isolate the visitor OTP by the sender and the original outbound OTP message ID/context. It must call POST `/api/automation/otp/cancel` with `{phone,messageId}`, authenticated by the existing x-reception-secret. The app cancels only that matching unconsumed challenge. The existing CSAT router must never receive this visitor OTP interaction. Test CSAT feedback, birthdays, visitor approval buttons, receipts, OTP copy/security replies and mixed batches before setting OTP_ROUTER_ISOLATED=true and OTP_ENABLED=true.

## Later workflow phase

- Dedicated OTP sender, with provider message IDs and isolated inbound cancellation/security actions.
- Shared-router isolation tests using the shared phone number; keep CSAT logic intact.
- Warm WhatsApp visitor templates aligned with emails, plus host checkout links/reminders and departure updates naming the actor. Keep the existing templates until replacements are approved.
- Do not enable welcome WhatsApp delivery unless its template is approved. Existing Wi-Fi configuration is retained.

## Verification

`npm test`, `npm run check`, `npm run build`. The tests use a temporary PostgreSQL-compatible database and mocked providers. Live Google authorization, sharing policy, Meta delivery and workflow routing still need the configuration above and later end-to-end checks.
