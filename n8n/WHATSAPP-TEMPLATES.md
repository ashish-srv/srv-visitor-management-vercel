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

```text
*Welcome, {{1}}*

Thank you for checking in at {{2}}.
{{3}}

*Guest Wi-Fi:* {{4}}
*Guest Wi-Fi password:* {{5}}
*Visitor information:* {{6}}
*Visit reference:* {{7}}

Your host approval is a separate update.
```
Samples: Rohan Sharma; SRV Media; Please make yourself comfortable while your host responds.; SRV Guest; SAMPLE-ONLY; Company introduction: https://example.com/company; VIS-EXAMPLE.
No buttons or variable header. Never submit a real guest Wi-Fi password as a sample.

The welcome template has **seven** body variables; the approval request retains six. Default welcome sending is OFF until you approve the content and enable it in Manage.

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
