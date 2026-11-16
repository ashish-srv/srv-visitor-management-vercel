# Shared WhatsApp number: separate receiving workflow

Use `03-shared-whatsapp-router.json` when Visitor Management and CSAT share the same WhatsApp number. Import it as a **new, inactive workflow**. Keep the existing CSAT workflow active and unchanged.

```text
Meta WhatsApp callback
  -> SRV Visitor 03 - Shared WhatsApp incoming router
       -> visitor button payload starting rms| -> Visitor Workflow 02
       -> other incoming messages             -> existing CSAT receiving workflow
```

This is based on the supplied `1. CSAT v3 - WhatsApp Inbound Message Router (Birthday Reply Isolation)` export. That workflow's public POST path is `csat-whatsapp-inbound`. It expects a Meta envelope and reads the first message in it. The new router splits mixed batches into individual messages, preserves CSAT message IDs, timestamps, reply context and phone metadata, and isolates visitor messages and contacts. Its CSAT forwarding node has no Header Auth because the supplied receiving webhook has no Header Auth; the existing CSAT engine and Meta send credentials stay in their original nodes.

No CSAT code, database, workflow, credential or subscription is changed by generating or importing this file. Switching Meta's callback later adds a shared dependency: routing outages or a wrong destination can delay both apps. Automated checks do not guarantee that live workflows will never fail. Save the current callback and verify token privately so you can restore them.

## 1. Configure the two destinations

Copy these **Production** URLs from n8n, not the test URLs:

| Configuration field | Value to use |
|---|---|
| `visitorWebhookUrl` | Visitor Workflow 02 -> `Verified visitor action` -> Production URL |
| `csatWebhookUrl` | Existing CSAT workflow -> `WhatsApp Provider Webhook` -> Production URL |
| `phoneNumberId` | The Meta phone-number ID used by both apps; not the displayed phone number or WABA ID |

Enter them in Workflow 03's `Routing configuration` Code node, keeping the quotes. The defaults are placeholders. The destinations must be distinct HTTPS `/webhook/...` URLs. Do not point either destination back to Workflow 03. Keep Workflow 02 and the original CSAT workflow published.

## 2. Configure secrets and credentials in Workflow 03

| Node | Credential |
|---|---|
| `Forward visitor button` | Existing **Reception app secret** Header Auth (`x-reception-secret`, same value as Vercel `N8N_WEBHOOK_SECRET`) |
| `Forward CSAT event` | **None**; matches the receiving webhook in the supplied CSAT export |
| `Calculate Meta signature` | Paste the existing Meta **App Secret** privately into the node's **Secret** field |
| `Calculate expected verify token` | Paste the **same Meta App Secret** into **Secret** |
| `Get Meta verification token` | Paste the **same Meta App Secret** into **Secret** |
| Both Meta webhook triggers | **None**; Meta signatures and the verification token are checked by subsequent nodes |

The current export uses **built-in Crypto v1** to support installations that show “Install this node” for Crypto v2. No custom node, Crypto credential or n8n upgrade is needed for this fix. In each of the three Crypto nodes, keep **Action = Hmac**, **Type = SHA256**, **Encoding = HEX**, and enter the same existing Meta App Secret in **Secret**. Preserve the other prefilled fields: `Calculate Meta signature` uses the raw binary `data`, while the other two nodes use the fixed verification label.

The older Crypto node stores Secret as a workflow parameter, not a separate saved credential. Its password masking does not remove it from downloaded workflow JSON. Enter it only inside your private n8n editor, keep workflow access restricted, and remove all three Secret values before sharing any configured export or adding it to GitHub. The supplied JSON intentionally leaves those required fields empty. A previously created Crypto credential can remain saved, but this compatible workflow does not use it.

If you already imported the earlier v2 file, keep that new router inactive, download the corrected file and import it as a replacement/new inactive workflow. Re-enter only the router's three configuration values, Reception app secret credential selection and the three Crypto Secret fields. Keep one router active at most, since both copies use the same new webhook path. Existing CSAT and visitor workflows 01/02 do not need to be re-imported. If the corrected nodes are still unsupported, provide your n8n version before changing Meta's callback.

Find the existing App Secret at [Meta for Developers -> My Apps](https://developers.facebook.com/apps/), select the **same Meta app whose WhatsApp callback currently points to CSAT**, then **App settings -> Basic -> App Secret -> Show**. Copy the existing value privately; do not reset it. See [n8n's Meta credential instructions](https://docs.n8n.io/integrations/builtin/credentials/whatsapp/).

These values have different purposes:

- **Meta access token:** existing Meta Header Auth in the sending workflows; authorizes Graph API sends.
- **Meta App Secret:** private Secret field in the three Crypto v1 nodes in Workflow 03; verifies Meta's `x-hub-signature-256` against the original raw request bytes.
- **Reception app secret:** authorizes internal visitor workflow/app calls.
- **Meta verify token:** generated in the next step; verifies the callback registration challenge. It is not the App Secret or access token.

The supplied JSON contains no private values. Once you enter Crypto v1 Secret values, a downloaded workflow JSON will include them: remove those values before sharing or committing any export. Keep all secrets out of chat, GitHub and the browser app. No additional Vercel environment variable is required for Workflow 03.

## 3. Obtain the new callback verification token

1. After filling the same Secret value in all three Crypto nodes, run the **Prepare callback token** manual trigger.
2. Open **Get Meta verification token** -> Output.
3. Copy the `metaVerifyToken` value privately for the Meta callback's **Verify token** field.

The token is an HMAC of a fixed label using the App Secret. The GET verification path derives the same value using its own Crypto Secret field, so those Secret values must match exactly. No secret needs to be entered in a Code node. Changing the App Secret changes this token too. Do not use the App Secret itself as the Verify token.

## 4. Test and review before the callback switch

Keep the live Meta callback on the original CSAT workflow during setup. Complete these checks with controlled contacts:

1. Confirm all three imported Crypto nodes are recognized, their Secret fields are filled correctly, and the verification-token output is present.
2. Confirm Workflow 01 sends a host approval message and Workflow 02 accepts the correct signed visitor button message through its Production webhook with Reception app secret. Check the resulting app audit and WhatsApp confirmation/rejection link, not just the HTTP response.
3. Confirm the configured CSAT Production URL is the same URL currently receiving Meta traffic and the original CSAT workflow still handles a controlled feedback/birthday reply.
4. Test Workflow 03 using signed sample callback events on its n8n Test URL or a separate test environment. An unsigned manual POST must be rejected; a valid signature over one raw body must not validate a changed body. Check routing of visitor buttons, CSAT text, CSAT/birthday buttons, mixed batches and status receipts. The included automated tests use fictional data and simulated native Crypto output; they do not exercise your installed n8n, saved credentials or live callbacks.
5. Record the current Meta callback URL, verify token and subscription state privately. Keep the existing CSAT workflow published as both the new router's destination and the rollback destination.

Only after these checks and explicit approval should the live callback be switched. Publishing Workflow 03 alone does not change Meta or route its traffic.

### Windows checks without moving the Meta callback

After the GET challenge test displays `12345`, the included PowerShell helper can check the POST path and both handoffs. Keep Workflow 03 published and the existing Meta callback unchanged. Run locally:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "D:\All Projects\Reception Management System\SRV-visitor-vercel\scripts\test-shared-whatsapp.ps1"
```

It prompts for Workflow 03's **Meta incoming messages Production URL** (no query parameters), the shared **Phone Number ID**, and the **Meta App Secret** as a hidden SecureString. The App Secret is used to sign the exact UTF-8 request bytes locally; it is not sent to the endpoint or written to a file. The execution-policy option applies to that child PowerShell process only.

The helper sends four synthetic checks, stopping on the first unexpected response:

1. Validly signed status receipt -> HTTP 200, `processed:0`.
2. Invalid signature -> HTTP 401, no forwarding.
3. Unsupported message with no feedback text and an all-zero fictional sender -> CSAT receiving workflow's **Respond Ignored** branch, HTTP 200, `processed:1`.
4. Visitor button with an intentionally invalid visitor action signature, no visible button text, and the same fictional sender -> Visitor Workflow 02. The app must reject it with HTTP 403 before any visit lookup or decision. Workflow 03's handoff response is HTTP 200, `processed:1` because Workflow 02 acknowledges immediately.

Inspect the n8n executions too: the CSAT engine and WhatsApp-send node must not run for the unsupported probe; Visitor Workflow 02 must show the expected HTTP 403 from **Record visitor response** and skip **Send in-session response**. This tests signature/routing infrastructure without submitting feedback or approving a real visit. It does not replace controlled real-contact tests of approval, rejection, feedback and birthday replies around the later approved callback switch. If any branch or response differs, keep the current Meta callback and inspect configuration/executions first. Do not share the App Secret, verification token or unsanitized execution exports.

For a purely offline check of the helper, append `-SelfTest`. It validates a standard HMAC test vector and synthetic fixture/URL constraints without making HTTP requests.

### If the first valid-signature probe returns HTTP 503

An earlier router export omitted a binary restoration step: the built-in Crypto v1 node drops the raw binary from its output after hashing. `Read verified Meta event` then cannot read the signed raw body, so it returns 503. The corrected export includes **Restore signed raw body** between **Calculate Meta signature** and **Read verified Meta event**.

You can fix an already-configured router without replacing its secrets or URLs:

1. Add a **Code** node, name it **Restore signed raw body**, choose **JavaScript** and **Run Once for All Items**.
2. Paste:

```javascript
const signed = $input.first();
const original = $('Meta incoming messages').first();
if (!original.binary?.data) throw new Error('Enable Raw Body on Meta incoming messages.');
return [{ json: signed.json, binary: { data: original.binary.data }, pairedItem: { item: 0 } }];
```

3. Replace the direct connection with **Calculate Meta signature -> Restore signed raw body -> Read verified Meta event**. Keep the downstream nodes unchanged and retain **Raw Body** on the original Meta webhook.
4. Save/publish only this new router and run the helper again, keeping the live Meta callback unchanged. The receipt should return HTTP 200 with `processed:0`; an invalid signature must still return HTTP 401.

If the 503 persists, inspect Workflow 03's latest execution. Share the failed node name, sanitized error and the JSON output of **Read verified Meta event**; do not share the Crypto node parameters or App Secret. HTTP 503 can also indicate a failed forwarding destination on later probes. Restoring the original binary must not be replaced with hashing a JSON reserialization or skipping signature checks.

## 5. Approved callback switch

1. Publish Workflow 03 after its nodes and credentials have been validated.
2. Copy **Meta incoming messages -> Production URL**. Its path is `srv-shared-whatsapp-inbound`. The GET verification trigger uses the **same path**.
3. In the existing Meta app's **WhatsApp callback configuration**, save the current values privately, then set **Callback URL** to that Production URL and **Verify token** to the generated `metaVerifyToken`.
4. Choose **Verify and save**. Preserve the existing WhatsApp `messages` subscription, WABA/phone assignments and all CSAT credentials; do not create a second WhatsApp Trigger that registers a competing callback.
5. Immediately test one normal CSAT feedback reply, one birthday reply if used, and visitor Approve/Reject with controlled contacts. Inspect all three executions and final application records.

`N8N_DISPATCH_URL` in Vercel remains Workflow 01's Dispatch webhook URL. Workflow 03's callback URL belongs in Meta, not in that variable.

## How replies are distinguished

The router checks **button payloads**, not the visible button label or the sender's phone number:

| Incoming message | Destination |
|---|---|
| Quick Reply payload `rms\|approve\|...` or `rms\|reject\|...` | Visitor Workflow 02 |
| Any malformed button payload in the reserved `rms\|` namespace | Visitor Workflow 02 for validation; never CSAT |
| Manually typed `Approve`, `Reject`, `rms\|...`, numbers or free text | Existing CSAT processing |
| Other CSAT/birthday button payloads | Existing CSAT processing |
| Delivery/read receipts without messages | Acknowledged without forwarding |
| Events for a different configured phone-number ID | Acknowledged without forwarding |

The visitor app then verifies its own action signature, the intended host's phone number, role, expiry and final state. A rejection reason is submitted through its signed reason-page link, not interpreted from a free-text WhatsApp conversation. This does not add general-purpose free-text visitor chat.

## Failures and rollback

- Forwarding errors do not stop the router from attempting the other messages in the same batch. It responds with HTTP **503** if any destination failed, and records an n8n execution error, so Meta can retry rather than being given a false success.
- A retry can contain messages already forwarded successfully. Original provider message IDs are preserved for downstream duplicate handling. Confirm that your deployed CSAT engine and visitor actions handle repeated callbacks before switching. The router does not promise exactly-once delivery or automatically resend provider messages.
- Workflow 02 acknowledges its webhook before finishing its work. A successful forwarding response confirms handoff, not a saved visitor decision or a delivered WhatsApp reply. Monitor Workflow 02 and the app audit for downstream failures. The same host approval cannot override a finalized visit.
- Keep the original CSAT receiving URL reachable and published; it remains public because the user requested leaving that workflow unchanged. Meta signature validation is added at the new callback and does not retroactively secure direct calls to the old URL.
- Error execution records can contain personal data and HTTP authentication headers. Restrict n8n access, set execution pruning/retention, and avoid publishing execution exports.
- To roll back, restore Meta's **previous Callback URL and Verify token** and verify/save. CSAT then receives callbacks directly again. Leave its original workflow active throughout. Visitor WhatsApp button routing will pause after rollback; the email approval links and visitor records remain available. Investigate failures before replaying callbacks.

## References

- [n8n Crypto node](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.crypto/)
- [n8n Crypto credentials](https://docs.n8n.io/integrations/builtin/credentials/crypto/)
- [Meta webhook verification and signatures](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/)


## Add visitor OTP handling to the already-published shared router

Open your existing **SRV Visitor 03** workflow and save a private rollback copy of the current **Split verified messages** code. Keep your Meta app secret private. Open **Split verified messages** and replace its JavaScript with the full contents of [03-otp-routing-paste.txt](03-otp-routing-paste.txt). This targets the current production visitor app at `https://srv-visitor-management.vercel.app` and uses the existing **Forward visitor button** node and **Reception app secret** credential. Save and publish the same workflow. The Meta callback URL and existing workflow connections stay in place.

A verified `DID_NOT_REQUEST_CODE` button forwards only the sender and the original message ID from Meta's message context. The app cancels only a matching visitor OTP. An OTP button with no usable context is ignored. An ordinary text message, even if it contains digits, stays on the usual CSAT path. Visitors should copy their code into the visitor form.

Before enabling the public form's OTP controls:

1. Use the controlled sender test in [SETUP.md](SETUP.md#visitor-04--whatsapp-otp-delivery) with your own WhatsApp number. If Meta shows the **I didn't request a code** button, tap it and confirm Visitor 03 routes it through **Forward visitor button**, with HTTP 200 and `{"cancelled":false}` for the dummy send. A direct sender test has no app challenge to cancel. The CSAT forwarding node should stay unused for that event.
2. Check one controlled CSAT reply and one visitor approval/rejection button through the same shared router. Check the router's published version if the expected node doesn't run.
3. When the routing checks pass, set both `OTP_ENABLED=true` and `OTP_ROUTER_ISOLATED=true` in Vercel Production and redeploy. Test **Send code** on the public visitor form. For a real app-created challenge, the security button should return `{"cancelled":true}` and the code should no longer verify. Completing a different visit without verification should still work.

If you use the full workflow export for a new installation, set `visitorOtpCancelUrl` in **Routing configuration** to the visitor app's HTTPS origin followed by `/api/automation/otp/cancel`. The copy-paste file already supplies this URL for the current live workflow.
