# Verified-entry WhatsApp templates

Only one additional template is needed for the entry pass. Use the approved **Authentication / Copy code** template name you created, for example `reception_entry_pass_new`. Keep all other existing approved templates unchanged.

## Entry-pass Authentication template

- Category: Authentication.
- Language: English (`en`, matching the app).
- Code delivery: Copy code.
- Content: Meta supplies the preset verification-code text. Do not paste the former four-variable custom body.
- Body variable {{1}}: the six-digit entry pass, for example `012345`.
- Button: the same code is supplied to the Copy code button.
- Leave the optional minute-based expiry warning off for this 15-day visit pass. The actual deadline remains visible in the email and staff application.
- Android package/signature fields are unnecessary for Copy code.

The sender supplies this structure:

```json
[
  {"type":"body","parameters":[{"type":"text","text":"012345"}]},
  {"type":"button","sub_type":"url","index":"0","parameters":[{"type":"text","text":"012345"}]}
]
```

The app preserves leading zeroes. It generates the pass after booking approval and sends it to the opted-in guest and configured fixed recipients. Email still includes the guest name, visit reference, code and exact expiry in IST.

The pass is valid for one entry and expires exactly 15 days after registration. Rescheduling does not extend it. Meta's message validity period controls delivery retries, independently of the pass deadline enforced by the app.

Once the template is Active/Approved, set its exact name under **Manage → Messaging & welcome → Entry-pass WhatsApp template (Authentication / Copy code)** and enable **Entry-pass WhatsApp template is approved and ready**. Until then, passes use email. Existing WhatsApp templates work independently of this readiness switch.

This corrects the earlier four-variable custom-template draft. The sender now requires the Authentication Copy code format. Use a fresh test registration after changing settings; queued message payloads are immutable.

References: [Meta Authentication templates](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/authentication-templates/authentication-templates), [Copy code](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/authentication-templates/copy-code-button-authentication-templates), [Message delivery TTL](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/time-to-live).

## Two separate codes

| Code | When | Purpose | Validity |
| --- | --- | --- | --- |
| Phone verification | Before public registration can continue | Prove access to the number and reveal saved details for a returning visitor | Five minutes to enter the code |
| Visit entry pass | After the host approves that booking | Reception verifies the approved visit on arrival | One use; 15 days from registration |

For New, Returning and Service / Worker visitors on the public form, phone OTP is mandatory. VIP registration is available only through staff login. Saved details appear only after verification. Every new visit is a separate record, with a new booking approval and entry pass. Reception verifies the pass, then the host gives a fresh availability decision before actual entry. This final host response does not issue a third OTP.

Authenticated reception can reuse a saved verified profile without repeating the public phone OTP. Unverified guest/service registrations require staff assistance and a reason. VIP creation is restricted to permitted staff; VIP entry/exit follows the existing desk-confirmed process without OTP.

Workflow 04 continues to deliver only the five-minute phone-verification code. Entry passes go through the existing Workflow 01 saved-job queue. No new workflow or credential is needed.

## Existing templates reused

| Event | Template setting / current name | Body variables in order | Buttons |
| --- | --- | --- | --- |
| Host request after arrival verification | `requestTemplate` / `reception_visitor_approval` | Company, visitor, hosts, purpose, visitor phone, reference | Approve, Reject |
| Fixed-recipient arrival alert | `arrivalTemplate` / `reception_visitor_arrival` | Company, visitor, hosts, purpose, visitor phone, reference | None |
| Booking approved | `approvedTemplate` / `reception_visit_approved` | Visitor, company, reference, approving host | None |
| Booking rejected | `rejectedTemplate` / `reception_visit_rejected` | Visitor, company, reference, reason(s) | None |
| Optional welcome after arrival verification | `welcomeTemplate` / `reception_visitor_welcome` | Visitor, reference | None |
| Five-minute phone verification | `reception_phone_verification` in Workflow 04 | Existing authentication code contract | Existing Copy code |

Booking requests, VIP information, schedule changes, actual-entry confirmations, exit codes and checkout confirmations use email. Booking approved/rejected outcomes can use the existing WhatsApp templates for fixed recipients and opted-in guests.

A host who is also fixed receives one actionable arrival request per channel. Quick replies still use signed `rms|` payloads. The shared router, CSAT workflows, phone OTP sender and existing arrival/decision/welcome contracts are unchanged.

Follow [the rollout guide](../VISIT-FLOW-UPGRADE.md) for activation. The new verified-entry lifecycle remains off by default; template approval alone does not activate it.
