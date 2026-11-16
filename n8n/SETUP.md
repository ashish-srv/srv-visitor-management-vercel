# n8n setup

Import workflows 01 and 02 **inactive**, then choose credentials and configure them before publishing. If sharing CSAT's WhatsApp number, also import the separate workflow 03 as described below. The three supplied exports contain no tokens, credential IDs or CSAT project URLs. Their parameters target standard n8n nodes; check imported node fields in your installed n8n version. Workflow 03 now uses the older built-in Crypto v1, with the Meta App Secret entered privately in each Crypto node's Secret field. Configured exports include those Secret values; remove them before sharing.

## Credentials for workflows 01 and 02

1. **Reception app secret**: Header Auth, Name `x-reception-secret`, Value equal to Vercel `N8N_WEBHOOK_SECRET`. Select it on both Webhook trigger nodes and all HTTP nodes calling the app (`Claim saved notifications`, `Check current decision`, `Record delivery result`, `Record visitor response`).
2. **Meta sender**: reuse your existing Header Auth credential, Name `Authorization`, Value `Bearer YOUR_PRIVATE_META_ACCESS_TOKEN`. Select it on `Send approved WhatsApp template` and `Send in-session response`. This is different from Reception app secret even though both are Header Auth credentials.
3. **Existing saved SMTP credential**: open `Send email via SMTP` and select the SMTP credential already saved in your n8n environment. Keep its host, port, username and password in n8n's credential store; there is no need to copy them into this app or the workflow JSON. Keep TLS certificate validation enabled. No Gmail OAuth authorization or Gmail API scopes are required for email delivery. Google sign-in to the management app remains separate.

From address, sender display name and Reply-to come from the app's email settings. Set Sender email to your authorized Internal Communications address. The SMTP server must allow the saved account to send from that address; the workflow does not substitute a personal sender. Some mail servers rewrite From addresses, so send a controlled test and inspect the received message's actual From and Reply-to before opening registration.

## Workflow 01: delivery

- Set the `Configuration` Code node's `appUrl` to the exact deployed application origin.
- Assign credential 1 to the webhook and app HTTP nodes, credential 2 to the WhatsApp send node, and your existing saved SMTP credential to `Send email via SMTP`.
- Publish the workflow and copy the **Production** Dispatch webhook URL into Vercel `N8N_DISPATCH_URL`, then redeploy the app.
- The app calls this webhook for initial sends. It acknowledges immediately and drains saved jobs in batches, one send at a time. The hourly trigger is recovery only; it intentionally avoids frequent database wake-ups on a free plan.
- Job claims are exclusive. Provider send calls are not configured to retry automatically. Result callbacks can retry because they are idempotent.
- The preflight suppresses obsolete host action requests once the host decision is final. It preserves informational fixed-recipient arrival alerts. Messages already accepted by the SMTP server or Meta cannot be recalled.
- Error executions and node errors must be monitored in n8n. Enable execution pruning. `sent` means the SMTP server or Meta accepted the message; it does not confirm delivery or reading.
- SMTP results require confirmed recipient acceptance and a successful final server response. Explicit rejections are `failed`; timeouts, incomplete responses and opaque node errors are `unknown`. Inspect the n8n execution and mail-server records before resending an unknown message to avoid duplicates.

## Workflow 02: WhatsApp actions and reason links

- Set `appUrl`, `graphVersion` and `phoneNumberId` in its Configuration node.
- Assign Reception app secret to its webhook and `Record visitor response`; assign Meta sender to `Send in-session response`.
- If sharing CSAT's WhatsApp number, use the **separate Workflow 03** described in [SHARED-WHATSAPP-SETUP.md](SHARED-WHATSAPP-SETUP.md). It receives Meta callbacks, validates their signatures and forwards visitor button messages to Workflow 02 while forwarding other messages to the original CSAT receiving workflow. The existing CSAT workflow remains unchanged. Importing/publishing the router alone does not change the live Meta callback; test and review before an approved callback switch.
- Workflow 02 expects POST `{ "message": message }` from the verified router, using Reception app secret. It is not a direct Meta callback and does not implement Meta's GET challenge or raw-envelope signature verification.
- `message` is the individual verified Meta message object, including `from`, `id`, and its button/interactive payload. Forward the actual number, not a number supplied by a browser. The app verifies the signed action payload and that the sender is the intended approver.
- Approve records the response and returns a WhatsApp confirmation. Reject returns a signed reason-page link. The reason is entered on that page and the app records the rejection only after submission. Only selected host links can act. Fixed-only recipients receive informational alerts and cannot decide, even if they possess a link issued by an older version. This avoids free-text replies being confused with a CSAT conversation or another visit.
- The follow-up is a response to a user button action within WhatsApp's service window. Initial approval/outcome/welcome messages use approved templates.

The supplied CSAT v3 Birthday Reply Isolation export was reviewed to confirm its webhook and message format. Workflow 03 is generated separately and does not alter that file or the CSAT app. If the live CSAT workflow changes its authentication or payload contract, review the forwarding configuration before switching callbacks. If using a separate WhatsApp number, connect its verified inbound router to the same workflow-02 contract.

## Workflow 03: separate shared-number receiver

See [SHARED-WHATSAPP-SETUP.md](SHARED-WHATSAPP-SETUP.md) for the exact node settings, Meta App Secret location, token generation, destination URLs, controlled tests and callback rollback. Enter the existing Meta App Secret privately in the Secret field of all three built-in Crypto v1 nodes; no Crypto credential, custom-node installation or n8n upgrade is required for this compatibility fix. The visitor forward reuses Reception app secret; SMTP and Meta sending credentials stay in workflows 01/02. No additional Vercel variable is required.

## Template names

See [WHATSAPP-TEMPLATES.md](WHATSAPP-TEMPLATES.md). Configure exact approved name and language in the app. Defaults use `en`; do not substitute `en_US` unless that is the template's actual approved translation. The previous plain `reception_visitor_arrival` template does not have approval buttons and cannot be substituted without matching the new component layout.

Meta usage and n8n hosting have their own costs and limits. Vercel hosting does not cover them.

## Updating an earlier installation

If workflow 01 was previously imported with Gmail OAuth, import the updated `01-delivery.json` inactive and select your existing SMTP credential on `Send email via SMTP`. Preserve the app URL, webhook path and Reception/Meta credential selections. Deactivate the previous delivery workflow before activating the replacement so its webhook and recovery schedule cannot send twice. Workflow 02's WhatsApp logic is unchanged by the SMTP switch.

For older reception database upgrades, pause registration/delivery, apply `db/002-host-only-approvals.sql` and `db/003-host-profiles.sql`, update the app, and re-import/reconfigure workflows 01/02. Keep their production webhook paths and configured Header Auth credentials. Confirm outcome templates have four body variables and the fixed-recipient arrival template has six body variables with no buttons. Resume only after controlled tests. Adding Workflow 03 alone needs no SQL migration, changes to workflows 01/02 or additional Vercel environment variables. Follow its separate test/review steps before switching Meta's callback.


## Visitor 04 — WhatsApp OTP delivery

Import [04-otp-delivery.json](04-otp-delivery.json) as a new workflow. It ships unpublished, with no credentials or pinned data. Use the existing WhatsApp sender and the active `reception_phone_verification` template in English (`en`). Confirm the template has Copy code, a five-minute code expiry and a five-minute message validity period. WhatsApp Manager controls the message validity; the app separately enforces code expiry.

1. In n8n, create a **Header Auth** credential named **Visitor OTP delivery**. Set **Name** to `x-visitor-otp-secret` and **Value** to a new random secret of at least 32 characters. Select it in **Receive OTP request**.
2. In **Send OTP using Meta**, select the saved Meta sending Header Auth credential already used for WhatsApp in Visitor 01. Under **Validate OTP and prepare template**, check that the prefilled Graph version and Phone Number ID match Visitor 01. This node accepts only the app's OTP template contract and keeps the six-digit code as text.
3. In this workflow's settings, leave saved successful, failed and manual executions and execution progress disabled. Avoid pinning real OTP requests or logging their bodies. **Save and publish only Visitor 04**, then copy the **Production URL** from **Receive OTP request**. For the current n8n host it should be `https://n8n.srv.media/webhook/srv-visitor-otp-delivery`.
4. Optionally test the published webhook directly with a **dummy** six-digit code and a WhatsApp number you control. Use `x-visitor-otp-secret` as a request header and send the JSON below. Type or load the secret privately. This sends a real WhatsApp message, but it does not create a verification challenge in the app. Wait to test **I didn't request a code** until the shared router has OTP isolation.
5. In Vercel Production, set `OTP_DELIVERY_URL` to the copied Production URL and `OTP_DELIVERY_SECRET` to the same private credential value from step 1. Leave `OTP_ENABLED=false` and `OTP_ROUTER_ISOLATED=false`. The next phase updates and tests Visitor 03 before enabling the send-code button. Keep the existing Meta callback address during this sender setup.

For an authorized direct test, use this request body after replacing the phone placeholder with digits including country code, without a plus sign.

```json
{
  "challengeId": "3b184496-4a29-47be-9df7-c06ca7f27f0c",
  "phone": "YOUR_OWN_TEST_NUMBER",
  "code": "012345",
  "template": "reception_phone_verification",
  "language": "en",
  "expiresInSeconds": 300,
  "deliveryTtlSeconds": 300
}
```

Expected result: HTTP 200 with `{"accepted":true,"messageId":"wamid..."}` plus receipt of the WhatsApp message. An unauthenticated request must fail before sending. The workflow returns HTTP 400 for invalid requests or HTTP 502 when Meta acceptance cannot be confirmed. It returns a numeric Meta error code if available, without the original provider payload. Sending is attempted once, since a timed-out provider request may already have been accepted.

References: [n8n webhook URLs](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/), [n8n execution settings](https://docs.n8n.io/workflows/settings/), [WhatsApp authentication message example](https://aws.amazon.com/blogs/messaging-and-targeting/send-whatsapp-business-messages-with-aws-end-user-messaging-social/#Authentication_messages).
