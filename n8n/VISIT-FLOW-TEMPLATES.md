# New entry-flow WhatsApp templates

These are proposed templates for the disabled verified-entry feature. Their names and variable order must match the app's **Verified entry** settings. Use the same exact approved language code as the app (currently `en`). Meta must approve the content/category before enabling the new-templates switch.

The app sends body variables in the listed order. The two request templates require **Quick reply** buttons at index 0 = **Approve**, index 1 = **Reject**. Workflow 01 supplies signed per-host payloads; do not enter static button payloads or URLs in n8n. Reject opens the existing secure reason form through Workflow 02.

## 1. reception_booking_request

Audience: selected hosts; request to approve the planned booking.

```text
*Visit booking request*

{{1}} has registered a visit to the SRV Media {{2}} office.
*Planned arrival:* {{3}}
*Person(s) to meet:* {{4}}
*Purpose:* {{5}}
*Reference:* {{6}}

Please approve or reject this booking. When the guest arrives, reception will verify their entry pass and ask you to confirm your availability again.
```

Samples: 1 Ashish Sharma; 2 Pune; 3 1 Dec 2026, 10:30 am IST; 4 Priya Shah; 5 Project meeting; 6 VIS-EXAMPLE0001.

Buttons: **Approve**, **Reject**.

## 2. reception_booking_alert

Audience: fixed recipients who are not selected hosts; information only.

```text
*Visit registered*

{{1}} has registered a visit to the SRV Media {{2}} office.
*Planned arrival:* {{3}}
*Person(s) to meet:* {{4}}
*Purpose:* {{5}}
*Reference:* {{6}}

The selected host will review the booking. Reception must verify the entry pass and wait for the host's arrival confirmation before admitting the guest.
```

Samples and variable order: same as template 1. No buttons.

## 3. reception_entry_pass

Audience: opted-in guest and configured fixed desk recipients after booking approval.

```text
*Visit entry pass*

Hello {{1}},
Your SRV Media visit booking has been approved.
*Visit reference:* {{2}}
*One-use entry pass:* {{3}}
*Valid until:* {{4}}

Give this pass at reception when you arrive. Your host will then confirm availability before entry is recorded. Please keep this pass private.
```

Samples: 1 Ashish Sharma; 2 VIS-EXAMPLE0001; 3 482619; 4 14 Dec 2026, 10:30 am IST.

No buttons. This is a physical-visit pass, valid for 15 days from registration. It is **not** the five-minute phone Authentication template, and the app does not use that template to disguise a long-lived credential. If Meta requires a different category or rejects the design, leave the new WhatsApp switch off and use the email flow until the design is reviewed. Do not simply change the Authentication template's displayed expiry.

## 4. reception_arrival_approval

Audience: selected hosts after the desk has verified the visitor's pass.

```text
*Your guest is at reception*

{{1}} is at the SRV Media {{2}} office.
*Purpose:* {{3}}
*Visit reference:* {{4}}

Reception has verified the entry pass. Please confirm whether you are available to receive the guest now. Approve to allow entry, or reject with a reason.
```

Samples: 1 Ashish Sharma; 2 Pune; 3 Project meeting; 4 VIS-EXAMPLE0001.

Buttons: **Approve**, **Reject**. These buttons identify the fresh arrival request, independently of the booking request.

## 5. reception_vip_visit

Audience: selected hosts and fixed recipients for a pre-approved VIP booking.

```text
*VIP visit registered*

{{1}} is expected at the SRV Media {{2}} office.
*Planned arrival:* {{3}}
*Person(s) to meet:* {{4}}
*Purpose:* {{5}}
*Reference:* {{6}}

This VIP visit is pre-approved. Reception will confirm the guest's actual arrival.
```

Samples and variable order: same as template 1. No buttons.

## Existing templates

Keep these names and parameter counts. Review the approved/rejected wording for booking decisions before activating the new flow:

- `reception_visit_approved`: four body variables = visitor, company, reference, approving host. Suggested neutral wording: “Hello {{1}}, your visit request at {{2}} has been approved. Reference: {{3}}. Approved by: {{4}}. Please follow the reception entry instructions sent separately.”
- `reception_visit_rejected`: four = visitor, company, reference, reason. Suggested wording: “Hello {{1}}, we are unable to confirm your visit request at {{2}} on this occasion. Reference: {{3}}. Reason: {{4}}. Thank you for your understanding.”
- `reception_visitor_welcome`: the existing **two** body variables remain visitor name and reference. In the new flow it is sent only after arrival verification and only when welcome messages/guest WhatsApp consent are enabled.
- `reception_phone_verification`: unchanged five-minute mobile verification, delivered by Workflow 04. It does not approve entry.
- Existing `reception_visitor_approval` and `reception_visitor_arrival` continue to serve old-flow registrations.

All new-flow WhatsApp messages require the global WhatsApp switch and the new-templates-ready switch. Guest messages also require consent. With the new-templates-ready switch off, the new flow uses email, including entry-pass delivery; old-flow WhatsApp delivery is unaffected.

Actual entry/departure confirmations, schedule changes and exit codes are email-only. No entry/checkout confirmation WhatsApp templates are required. The arrival approval request is the one additional actionable host message when the guest is physically at reception.
