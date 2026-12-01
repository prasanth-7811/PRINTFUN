# Order alerts: email + WhatsApp

| Event | Customer | Admin |
|---|---|---|
| Order placed | Email + WhatsApp | Email + WhatsApp (full details, link to admin page) |
| Payment received (Razorpay or marked paid) | Email + WhatsApp | Email + WhatsApp |
| Admin changes status: confirmed, design review, design approved / needs changes, printing, quality check, packed, shipped (courier + tracking), out for delivery, delivered, cancelled | Email + WhatsApp | — (you made the change) |
| Admin re-saves the same status with no new note/tracking | nothing (no spam) | — |
| Customer cancels | Email | Email + WhatsApp |
| Customer requests a design change | — | Email + WhatsApp |
| Admin applies / declines the design change | Email + WhatsApp | — |

A failed message never blocks an order, payment or status change.
Check what is live in **Admin → Settings → Integrations**, and press **Send test alert**.

## 1. Email (already works once Resend is set)

Vercel → Project → Settings → Environment Variables:

- `RESEND_API_KEY`, `MAIL_FROM` (on your verified domain)
- `ADMIN_NOTIFY_EMAIL` = your inbox(es), comma-separated (defaults to `SUPPORT_EMAIL`)

## 2. WhatsApp to you (admin): free, 2 minutes

1. On the admin phone, save CallMeBot's WhatsApp number from <https://www.callmebot.com/blog/free-api-whatsapp-messages/>
   and send it: `I allow callmebot to send me messages`
2. You receive an API key. In Vercel set:
   - `ORDER_ALERT_PHONE` = `+919600650612` (comma-separate several numbers)
   - `CALLMEBOT_APIKEY` = the key (one per number, same order)
3. Redeploy, then press **Send test alert**.

## 3. WhatsApp to customers: WhatsApp Business API

WhatsApp only lets a business message a customer first using **approved templates**.

1. In Meta Business Suite create a WhatsApp Business account and add a phone number that is **not**
   already used in the WhatsApp app. Meta's business verification may be needed.
2. In WhatsApp Manager → Message templates, create these **Utility** templates (language: English):

   **order_placed**
   > Hi {{1}}, thank you for your order {{2}} with PRINTHEAVEN. Total: {{3}}. We will check your design and update you at every step. Track your order: {{4}}

   **order_update**
   > Hi {{1}}, update on your PRINTHEAVEN order {{2}}: {{3}}. {{4}} Track your order: {{5}}

   **admin_new_order**
   > New order {{1}} from {{2}} ({{3}}). Items: {{4}}. Total: {{5}}. Payment: {{6}}.

   **admin_alert**
   > PRINTHEAVEN alert: {{1}}

3. Once approved, set in Vercel: `WHATSAPP_TOKEN` (a permanent System User token),
   `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_USE_TEMPLATES=1`, `WHATSAPP_TEMPLATE_LANG=en`.
4. Redeploy. Customers get WhatsApp on their checkout mobile number (+91 added automatically).

Meta charges a small fee per business-initiated utility conversation (see Meta's current India pricing).
Twilio works too: set `TWILIO_*` and `TWILIO_CONTENT_SID_<KEY>` for each template.
