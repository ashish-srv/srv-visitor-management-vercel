# Current app upgrade

Follow [APP-UPGRADE-SETUP.md](APP-UPGRADE-SETUP.md) for the current application update. Keep OTP disabled until the later workflow phase. Existing workflow files are unchanged.

# Start here

1. Create a new **private GitHub repository**.
2. Upload all files and folders from this package directly into that repository. `package.json` must be at the repository root. Include the dotfiles and `.github` folder.
3. Connect that repository in Vercel; choose **Vite**, output `dist`, Node **24.x**. You do not need to run an app on your computer.
4. Create the separate Neon database and run `db/001-schema.sql` in its SQL Editor. If the earlier package is already installed, apply `db/002-host-only-approvals.sql` and `db/003-host-profiles.sql` before using this update.
5. Add the private Vercel variables listed in `README.md`, including `ADMIN_PASSWORD`. Redeploy after setting variables.
6. Open `/manage` and sign in using that password. Add POCs, fixed recipients and messaging settings.
   For Google login, run `db/004-google-users.sql` if this database already exists. Use `GOOGLE-LOGIN-SETUP.md` to reuse the CSAT Web OAuth client with the additional reception callback and add your own Google email as Super Admin. Super Admin controls each Admin's permissions; Application Users read all history. Keep password recovery until Google has been tested.
7. Configure n8n imports 01/02 using `n8n/SETUP.md`. Select your existing saved SMTP credential for email, your existing Meta credential for WhatsApp, and a separate Header Auth credential for the reception app. For the shared CSAT WhatsApp number, also configure the separate Workflow 03 using `n8n/SHARED-WHATSAPP-SETUP.md`; leave the original CSAT workflow unchanged and test before approving any callback switch.
8. Get the templates in `n8n/WHATSAPP-TEMPLATES.md` approved. Configure their exact names and language codes.
9. Test with your own contacts before enabling registration. Generate the new QR from the management screen after the final app URL is ready.

No default/shared password is shipped in this package. You choose `ADMIN_PASSWORD` privately in Vercel. Use a strong password of at least 12 characters; never add it to GitHub or paste it in chat.

The existing Google Form, CSAT app and CSAT receiving workflow have not been changed. The supplied CSAT v3 Birthday Reply Isolation export was reviewed to prepare the separate shared-number router (Workflow 03). Once configured, tested and approved, Meta's callback can point to that new workflow, which forwards CSAT traffic to the original CSAT webhook and visitor actions to Workflow 02. Keep the old callback/verify token privately for rollback.

Current approval rule: **only the selected host(s) can approve or reject**. Any selected host approval approves; all selected hosts must reject for rejection. Other fixed recipients receive arrival and outcome notifications without buttons. Someone who is both a selected host and fixed recipient gets one combined arrival request. Every response and blocked change is audited.

Use the latest n8n imports. Workflow 01 includes a current-decision check before sending; assign the Reception app secret credential to that node too. Host approval requests use six body variables and two quick-reply buttons; fixed-recipient arrival alerts use six body variables and no buttons. Outcome templates use four body variables.

Bulk host upload and download templates are in Manage. Add designation, optional department and optional photo. For uploads, connect a Public Vercel Blob store to this project for Production, confirm BLOB_STORE_ID points to it, then redeploy. Vercel handles rotating authentication automatically; no manually copied token is needed. A legacy BLOB_READ_WRITE_TOKEN remains supported when no BLOB_STORE_ID is configured. Private stores do not work with the current public photo feature; create and connect a new Public store instead. The form works with initials without Blob.
