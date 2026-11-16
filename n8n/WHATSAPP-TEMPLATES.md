# Templates to submit for Meta approval

Suggested names below must match Manage settings. Suggested category: Utility for visit logistics, subject to Meta approval. Company promotional videos may require a separate Marketing template/category; do not place promotional content into a Utility template without approval. Obtain the relevant opt-in.

Use **English (`en`)** if that is the language approved in WhatsApp Manager. Samples below are fictional. The system supplies body variables in exactly the order shown. There are no header variables.

## 1. reception_visitor_approval

Body:
```text
*Visitor arrival at {{1}}*

*Visitor:* {{2}}
*Person(s) to meet:* {{3}}
*Purpose:* {{4}}
*Visitor number:* {{5}}
*Reference:* {{6}}

Please respond as a selected host. A rejection requires a reason. Any selected host can approve; all selected hosts must reject for rejection.
```
Buttons, in this order: **Quick reply: Approve**, **Quick reply: Reject**.

Sample values: SRV Media; Rohan Sharma; Priya Shah and Amit Mehta; Scheduled project meeting; +919876543210; VIS-EXAMPLE.

The app supplies short signed quick-reply payloads dynamically. Do not replace the quick-reply buttons with static website buttons.

## 2. reception_visit_approved

```text
*Visit approved*

The visit for {{1}} at {{2}} has been approved.
*Reference:* {{3}}
*Approved by:* {{4}}
```
Samples: Rohan Sharma; SRV Media; VIS-EXAMPLE; Priya Shah.
No buttons or variable header.

## 3. reception_visit_rejected

```text
*Visit request update*

The visit for {{1}} at {{2}} could not be accepted.
*Reference:* {{3}}
*Reason(s):* {{4}}
```
Samples: Rohan Sharma; SRV Media; VIS-EXAMPLE; Priya Shah: Please reschedule the meeting.
No buttons or variable header. Only selected host responses count; rejection waits for all selected hosts to reject.

## 4. reception_visitor_welcome

Use the following registration-specific wording for Utility review. Meta determines approval and category.

```text
*Welcome to SRV Media*

Hello {{1}},

Thank you for visiting us. We’re glad you’re here!

We’ve received your visitor registration.
*Visit reference:* {{2}}

Please make yourself comfortable at reception while your host reviews your request. We’ll update you once they respond.

If you need any assistance, our reception team will be happy to help.

We hope you have a pleasant visit.

Warm regards,
SRV Media
```

Samples: Rohan Sharma; VIS-123456ABCDEF.
No buttons or variable header.

The welcome template has **two** body variables, in this order: visitor name, visit reference. The app supplies no company-name parameter, Wi-Fi credentials, custom welcome paragraph or links to this WhatsApp template. Those configured details remain in the welcome email. The host approval request retains six body variables.

Wait until this exact template is Active/Approved for English (en). In Manage → Messaging & welcome, set Welcome template to reception_visitor_welcome and enable Send WhatsApp notifications plus Send after the visitor submits the form. Save settings. Submit a new visit with the WhatsApp-updates opt-in selected. Existing Visitor 01 handles delivery; no workflow import or new environment variable is needed. Old queued jobs keep their original payload; test using a new registration after deploying this update.

Both approved and rejected outcome templates have **four** body variables. Staff outcome notifications go to fixed recipients; the visitor receives the applicable status update as well. A host who is not also fixed does not get a second staff outcome alert.

## 5. reception_visitor_arrival — informational fixed-recipient alert

```text
*Visitor arrival notification*

A visitor has checked in at {{1}}.
*Visitor:* {{2}}
*Person(s) to meet:* {{3}}
*Purpose:* {{4}}
*Visitor number:* {{5}}
*Reference:* {{6}}

This is an informational alert. Only the selected hosts can approve or reject. You will receive their decision.
```

Samples: SRV Media; Rohan Sharma; Priya Shah and Amit Mehta; Scheduled project meeting; +919876543210; VIS-EXAMPLE.

Six body variables, no buttons or variable header. You can reuse your existing approved `reception_visitor_arrival` template if its six variables have exactly this order and it has no action buttons. Enter its exact name/language in Manage. When a fixed recipient is selected as a host, they receive the host approval template instead of this informational arrival copy.
