# Verified entry and desk workspace

This upgrade is additive and disabled by default. Existing visits keep their original controls. No CSAT code, Meta callback or n8n workflow is changed by this upgrade.

## What changes after activation

1. Registration creates a booking and saved visitor profile, not an actual entry. The visitor chooses an office, hosts and planned arrival (today through the original 15-day window).
2. Selected hosts receive email approval requests for the booking. Any selected host can approve; rejection requires all selected hosts. Fixed recipients receive information only.
3. Approval issues one entry pass to the guest and fixed recipients. It expires exactly 15 days after registration, is limited to that visit and cannot be renewed by changing the schedule. This is separate from the existing five-minute WhatsApp mobile-verification OTP.
4. On arrival, desk staff open the booking and verify its pass. If the date differs, they first update the schedule with a reason. Existing booking approval and original expiry remain; host and desk receive email about the revision.
5. The guest now waits at reception. A fresh email/WhatsApp approval request goes to the selected hosts. Only a fresh approval records actual entry. Host and desk receive email confirming verification, approver and entry time.
6. A host or desk user requests a regular guest's exit code. Guest and hosts receive it by email. Desk verifies it before recording departure. Exit codes expire after 30 minutes or at IST midnight, whichever is earlier.
7. VIP profiles can be created only by a permitted staff account. Repeat VIP visits are pre-approved; hosts and fixed recipients receive email information, and desk confirms entry without a pass. A selected host or permitted desk user can record VIP departure without a code.

Regular entry and exit codes lock after five incorrect attempts. All changes, host responses, verification and departures are audited. Checkouts always use the current timestamp and require an entry from today in IST; older unclosed visits remain **Not checked out**. Opening a link does not change attendance. Repeated confirmation retains the first recorded departure.

## Accounts and desk access

Super Admin → Manage → Application Users:

- Existing roles: Super Admin, Admin, Application User.
- New role: **Staff / Desk User**, using an individually allowlisted Google Workspace email.
- Select the staff member's office(s): Pune, Kolkata and/or Delhi.
- Grant **Use the desk workspace**, **Check in and check out visitors**, and optionally schedule editing, VIP management or private selfie viewing.
- A desk account does not need dashboard/all-history access. Office restrictions apply on the server, including exports when enabled.

Open **Desk workspace** after signing in. It has visit search, office/attendance multi-selects with Clear/OK, Reset, Not checked out, saved-profile lookup, registration, entry verification and checkout. While a selected guest waits for host approval, that view refreshes every 15 seconds when visible.

Saved profiles can be found by name or full mobile number with country code. An exactly six-digit search is reserved for VIP mobile suffix lookup. If several profiles match, staff must choose and confirm the correct identity. A saved profile does not automatically create an entry: **Register new visit** creates another booking/attendance record. Saved mobile numbers are retained; a changed number requires a fresh profile/verification.

Public New, Returning and Service/Worker visitors must complete the existing five-minute mobile OTP before registration. Returning details appear only after verification. Desk staff can reuse a saved profile directly; unverified registration is available only to authorized staff, with a reason. Desk can register a service/worker guest without phone or email, with a reason; manual arrival still needs the regular host approval stages. Manual departure of a guest without a phone also requires a reason.

## Super Admin email preferences

When editing a Super Admin account choose **Off**, **All operational updates**, or **Selected updates**. Available events include booking, schedule change, booking decision, actual-arrival request/decision, check-in, exit request and checkout.

These are optional email copies. Existing selected-host/fixed-recipient messages still apply even when optional copies are off. Email recipients are deduplicated per event. Optional copies do not expose entry/exit codes. No additional Super Admin WhatsApp copies are generated.

## Storage and reporting

Neon remains the live datastore. The existing Google Sheet history copy gains planned arrival, category, saved profile, actual-entry status/time and verification fields. Its existing columns retain their positions; the app expands connected sheets automatically. Selfies remain private Google Drive files and are reused by file ID; they are not moved to Blob.

Expected bookings do not count as people who entered. Totals and calendar-year visitor counts use actual entry after host confirmation. The year label says **Visitors this calendar year (YYYY)**.

Existing verified legacy visitors seed saved profiles. Unverified historical numbers are not treated as proof of identity. No historical visit is converted into a new two-stage booking.

## Enable in this order

1. Deploy the code with `VISIT_FLOW_READY=false` (or omit it). Keep both new switches in Manage → Messaging & welcome off.
2. The application runs the additive migration automatically through its normal database initialization. For a manually managed existing database, `db/007-visit-lifecycle.sql` is the equivalent upgrade; run it only after the earlier schema upgrades. Do not run the fresh-install schema over production.
3. Add the individual Staff/Desk accounts and office permissions. Set Super Admin email preferences. Confirm Google Drive remains connected and existing notification delivery works.
4. Submit only the new entry-pass template in [the template contract](n8n/VISIT-FLOW-TEMPLATES.md). All other WhatsApp messages reuse your existing configured templates and variable orders. Keep the current phone OTP workflow and shared incoming router unchanged.
5. Use a controlled staging deployment/database with fictional or consenting test contacts. Set `VISIT_FLOW_READY=true`, redeploy, then enable **verified entry** in Manage. Leave **Entry-pass WhatsApp template is approved and ready** off while its approval is pending. Existing-template messages still use WhatsApp if the global WhatsApp switch is on; for an email-only staging test, turn off the global WhatsApp switch in that staging environment.
6. Test booking approval, desk pass verification, fresh host approval, email check-in confirmation, exit code, checkout, repeated links, wrong codes, rescheduling, VIP, no-contact worker, group partial departure and office restrictions.
7. After entry-pass approval, set its exact name/language and turn **Entry-pass WhatsApp template is approved and ready** on. Test booking email actions, actual-arrival WhatsApp buttons and the shared router with a visitor request, a CSAT reply and the existing OTP flow. Do not change the Meta callback or repoint a CSAT node for this upgrade.
8. Only then enable the flow for real visitors on production. `OTP_ENABLED` / `OTP_ROUTER_ISOLATED` remain the existing mobile-verification settings; they do not activate the new lifecycle.

No new n8n credential is needed for the app changes. Workflow 01 already sends the saved job payloads; Workflow 02 already processes signed `rms|` buttons. Booking email actions and actual-arrival WhatsApp buttons use different approval IDs to distinguish stages. Workflow 04 remains the five-minute mobile OTP sender. Actual provider delivery and production concurrency must still be checked during the controlled test.

Turning the registration switch off stops new bookings; existing flow-version-2 bookings remain manageable. Keep the code and database upgrade when rolling back activation so their host links and queued jobs can finish. A deployment does not itself switch on the new flow.

## Registration categories and mandatory public verification

The public form starts with New visitor, Returning visitor and Service / Worker choices. All three require WhatsApp phone OTP before personal/visit fields appear. The staff form also includes VIP guest. Verified returning details are filled in automatically; new visitors fill in their details. Changing the mobile hides saved details and requires verification again.

Public visitors can register service visits but cannot register themselves as VIPs. Service visits follow the normal host-approval process. Authorized staff use Register visitor / Desk workspace: Returning visitor can look up a full mobile, and VIP can look up the last six digits and select a saved profile. Creating a new VIP requires the VIP-management permission. Reception can record unverified service guests without a mobile, with a reason.

Mandatory public phone verification applies to both the original and verified-entry registration flows. Keep Workflow 04 and its existing OTP/isolation configuration active. If verification is unavailable, guests are directed to reception. Staff-assisted unverified registration remains available. Previously saved visits and idempotent submission recovery are preserved.

For the entry pass, use an Authentication Copy code template. WhatsApp receives only the pass code, in the body and Copy code button; email and the app contain the visit reference and actual expiry. See [the corrected template contract](n8n/VISIT-FLOW-TEMPLATES.md).
