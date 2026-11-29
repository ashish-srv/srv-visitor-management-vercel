# Verified-entry WhatsApp templates

Only **one additional template** is required: `reception_entry_pass`. Keep the existing approved templates, body-variable orders and quick-reply buttons unchanged. No new booking, arrival or VIP template is used.

## New template: reception_entry_pass

Language: English (`en`, matching the approved language in app settings). Body only; no header variables, footer variables or buttons.

```text
*Your SRV Media entry pass*

Hello {{1}},
Your visit booking has been approved.

*Visit reference:* {{2}}
*Entry pass:* {{3}}
*Valid until:* {{4}}

Please give this one-use pass at reception when you arrive. Your host will confirm availability before you enter.

SRV Media
```

| Variable | Meaning | Sample |
| --- | --- | --- |
| {{1}} | Visitor name | Ashish Sharma |
| {{2}} | Visit reference | VIS-EXAMPLE0001 |
| {{3}} | Six-digit entry pass | 482619 |
| {{4}} | Exact expiry, in IST | 14 Dec 2026, 10:30 am IST |

The app sends four body variables in this order. SRV Media is fixed text. The pass expires exactly 15 days after registration, not 15 days after approval; rescheduling does not extend it. It is verified by desk staff and does not itself admit the guest. A fresh host approval on actual arrival is still required.

Submit the proposed content for Meta review. After approval, set **Entry-pass WhatsApp template** to `reception_entry_pass` and turn on **Entry-pass WhatsApp template is approved and ready** under Manage → Messaging & welcome → Desk verification and advance visits. The global WhatsApp switch and visitor consent still apply.

Until the pass switch is on, entry passes go by email. The other existing WhatsApp templates continue working when the global WhatsApp switch is on. The stored compatibility key `visitWhatsappReady` now applies only to the entry-pass template.

This is a physical visit pass, separate from the existing five-minute phone-verification code. Keep the phone-verification template and Workflow 04 unchanged. If Meta asks for a category or content change, review it before enabling the pass switch.

## Existing templates reused without changes

| Event | Configured template | Body variables, in order | Buttons |
| --- | --- | --- | --- |
| Host request after arrival is verified | `requestTemplate`, currently `reception_visitor_approval` | Company, visitor, hosts, purpose, visitor phone, reference | Approve, Reject |
| Informational arrival alert to fixed recipients | `arrivalTemplate`, currently `reception_visitor_arrival` | Company, visitor, hosts, purpose, visitor phone, reference | None |
| Booking approved | `approvedTemplate`, currently `reception_visit_approved` | Visitor, company, reference, approving host | None |
| Booking rejected | `rejectedTemplate`, currently `reception_visit_rejected` | Visitor, company, reference, rejection reason(s) | None |
| Optional guest welcome after arrival verification | `welcomeTemplate`, currently `reception_visitor_welcome` | Visitor, reference | None |
| Five-minute mobile verification | `reception_phone_verification` in Workflow 04 | Existing OTP contract | Existing Copy code |

The app respects the existing names configured in Manage. There are no separate booking-request, booking-alert, arrival-request or VIP-template fields.

Quick replies retain Approve at index 0 and Reject at index 1, with signed `rms|` payloads identifying the actual-arrival approval record. A selected host who is also a fixed recipient receives one host request per channel, with no duplicate informational arrival alert. Other fixed recipients receive no approval buttons.

## Email-only events

Advance booking approval requests, booking registration receipts, VIP information, schedule changes, actual-entry confirmations, exit-code requests and checkout confirmations use email. Booking approved/rejected outcomes still use the existing WhatsApp templates for fixed recipients and opted-in guests.

No booking WhatsApp request falsely announces that a future visitor is already at reception. The existing arrival templates are used only after reception verifies actual arrival.

## Workflows and activation

Workflow 01 already delivers the saved email/WhatsApp payloads. Workflow 02 processes the existing signed host buttons. The shared incoming router, CSAT workflows and five-minute OTP sender need no change for this template correction.

The verified-entry lifecycle remains disabled by default. Follow [the rollout guide](../VISIT-FLOW-UPGRADE.md) for controlled testing and activation; template approval alone does not turn on the lifecycle.
