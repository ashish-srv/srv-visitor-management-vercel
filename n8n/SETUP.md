# n8n setup

Import both JSON files **inactive**, then choose credentials and configure them before publishing. They contain no tokens, credential IDs or CSAT project URLs. Their parameters target current standard n8n nodes; check imported node fields in your installed n8n version.

## Three credential selections

1. **Reception app secret**: Header Auth, Name `x-reception-secret`, Value equal to Vercel `N8N_WEBHOOK_SECRET`. Select it on both Webhook trigger nodes and all HTTP nodes calling the app (`Claim saved notifications`, `Check current decision`, `Record delivery result`, `Record visitor response`).
2. **Meta sender**: reuse your existing Header Auth credential, Name `Authorization`, Value `Bearer YOUR_PRIVATE_META_ACCESS_TOKEN`. Select it on `Send approved WhatsApp template` and `Send in-session response`. This is different from Reception app secret even though both are Header Auth credentials.
3. **Gmail OAuth2**: select the Gmail account that has permission to send as the Internal Communications alias. Select the same credential on `Read authorized Gmail senders` and `Send Gmail using alias`. This workflow uses Gmail's API through HTTP Request nodes, not an SMTP node. OAuth authorization needs both `https://www.googleapis.com/auth/gmail.send` and `https://www.googleapis.com/auth/gmail.settings.basic` (or an authorized broader scope covering these operations). If your existing Gmail credential lacks settings access, amend its Google OAuth consent scopes and reconnect. Do not paste a mailbox password into the workflow.

The Gmail sender address is taken from the app's Sender email setting. The workflow checks that it is the primary account or an accepted send-as alias. It fails visibly instead of substituting your personal sender. Sender name and Reply-to are set in the MIME message. Send a controlled test and inspect the actual From header before opening registration.

## Workflow 01: delivery

- Set the `Configuration` Code node's `appUrl` to the exact deployed application origin.
- Assign credential 1 to the webhook and app HTTP nodes, credential 2 to the WhatsApp send node, and credential 3 to both Gmail HTTP nodes.
- Publish the workflow and copy the **Production** Dispatch webhook URL into Vercel `N8N_DISPATCH_URL`, then redeploy the app.
- The app calls this webhook for initial sends. It acknowledges immediately and drains saved jobs in batches, one send at a time. The hourly trigger is recovery only; it intentionally avoids frequent database wake-ups on a free plan.
- Job claims are exclusive. Provider send calls are not configured to retry automatically. Result callbacks can retry because they are idempotent.
- The preflight suppresses obsolete host action requests once the host decision is final. It preserves informational fixed-recipient arrival alerts. Messages already accepted by Gmail/Meta cannot be recalled.
- Error executions and node errors must be monitored in n8n. Enable execution pruning. `sent` is acceptance by Gmail/Meta, not delivery/read evidence.

## Workflow 02: WhatsApp actions and reason links

- Set `appUrl`, `graphVersion` and `phoneNumberId` in its Configuration node.
- Assign Reception app secret to its webhook and `Record visitor response`; assign Meta sender to `Send in-session response`.
- **Do not replace the CSAT Meta callback or register a second listener blindly.** If using the same number, extend the existing, verified Meta inbound router with a branch **before CSAT conversation processing**:

```javascript
const buttonPayload = message.button?.payload || message.interactive?.button_reply?.id || '';
const isVisitorAction = buttonPayload.startsWith('rms|');
```

- If true, POST `{ "message": message }` to workflow 02's production webhook, using Reception app secret. Stop that item from entering the CSAT flow. Otherwise continue the existing CSAT path unchanged.
- `message` is the individual verified Meta message object, including `from`, `id`, and its button/interactive payload. Forward the actual number, not a number supplied by a browser. The app verifies the signed action payload and that the sender is the intended approver.
- Approve records the response and returns a WhatsApp confirmation. Reject returns a signed reason-page link. The reason is entered on that page and the app records the rejection only after submission. Only selected host links can act. Fixed-only recipients receive informational alerts and cannot decide, even if they possess a link issued by an older version. This avoids free-text replies being confused with a CSAT conversation or another visit.
- The follow-up is a response to a user button action within WhatsApp's service window. Initial approval/outcome/welcome messages use approved templates.

You must review the actual live CSAT router export before merging this branch. These files intentionally do not modify that unrelated live workflow. If using a separate WhatsApp number, connect its verified inbound router to the same workflow-02 contract.

## Template names

See [WHATSAPP-TEMPLATES.md](WHATSAPP-TEMPLATES.md). Configure exact approved name and language in the app. Defaults use `en`; do not substitute `en_US` unless that is the template's actual approved translation. The previous plain `reception_visitor_arrival` template does not have approval buttons and cannot be substituted without matching the new component layout.

Meta usage and n8n hosting have their own costs and limits. Vercel hosting does not cover them.

## Updating an earlier installation

Pause registration/delivery, apply `db/002-host-only-approvals.sql` and `db/003-host-profiles.sql`, update the app, and re-import/reconfigure these two workflows. Keep the existing production webhook paths and their configured Header Auth credentials. Confirm outcome templates have four body variables and the fixed-recipient arrival template has six body variables with no buttons. Resume only after controlled tests. Do not change the shared CSAT router's production callback URL.
