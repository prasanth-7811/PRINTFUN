# PRINTHEAVEN — Production Audit (30 Nov 2026)

Scope: full read of `backend/` (Flask), `frontend/` (React/Vite), `api/` (Vercel entry),
deployment config, and git history of the public repository. `node-backend/` (Express +
MongoDB) is **not used** by the frontend and is not deployed by `vercel.json`.

## 1. Critical findings (fixed in this change)

| # | Finding | Impact | Fix |
|---|---------|--------|-----|
| C1 | `POST /api/admin/reset` and `/api/admin/setup` had no auth, only a key committed to the **public** repo. Reset truncated all users/orders and recreated `admin@printheaven.co.in` / `admin123`. | Anyone could wipe live customers + orders and take over admin. | Endpoints removed. Admin setup is now a server-side CLI (`flask create-admin`). |
| C2 | Real admin passwords hardcoded in `backend/seed.py` (and an older `setup_db.py`) in the public repo. | Admin account takeover. | Removed from code. **Owner must rotate the live admin password** (see §6). Git history still contains them. |
| C3 | Every order was saved with `payment_status='paid'`; checkout showed "mock payment" and redirected to a fake success page on any error. | Unpaid orders looked paid; customers saw success when orders failed. | Orders start `pending`; only a verified Razorpay payment (or an admin-recorded offline payment with a reference) marks them paid. Mock fallback removed. |
| C4 | Client controlled money: `discount` on order creation, `delivery_cost` on add-to-cart. Coupons validated against a client-supplied total. | Customers could set any discount or zero courier. | New `services/pricing.py` recomputes every amount from the DB and admin settings. Client amounts are ignored. |
| C5 | `admin_required` allowed `manager/production/shipping`; the admin API could create more admins. | Violated single-admin rule. | Only `role='admin'`; user API manages customers only; CLI enforces exactly one admin. |
| C6 | `DEV_RETURN_TOKEN=true` in `.env` makes the API return OTPs and reset links in responses. | OTP/reset bypass if the env var reaches production. | Forced off in `ProductionConfig` regardless of env. |
| C7 | With no email provider, emails were printed to the server log while users were told "code sent". | Fake OTP delivery. | Production raises `MailNotConfigured`; endpoints return 503 with an honest message. |
| C8 | Customers saw a hardcoded fake order ("Rahul Sharma / BlueDart") on My Orders and Order Detail until data loaded, and forever on API error. Home and product pages showed fabricated reviews. | Fake data shown to real customers. | Removed; real loading/error/empty states; reviews come from approved DB reviews. |
| C9 | Public `GET /api/reviews` returned reviewers' email, phone, last login. | Personal-data leak. | Public reviews expose first name only. |
| C10 | Courier counted twice in the cart/checkout display (line total already included it). | Customers shown a wrong, higher total. | Line totals are goods only; one server-computed breakdown everywhere. |

## 2. Feature checklist

**Working (verified by automated tests and/or end-to-end run):**
- Accounts: registration, email-OTP verification, login, password reset/change (old sessions revoked), single admin.
- Catalogue from DB; stock-aware size selection (tracked combinations show "Only N left" / "Out of stock").
- Cart and checkout priced on the server: garment price, admin print charges, courier, GST, server-validated coupons.
- Orders: placement, history, tracking timeline, stock reserved on order and released on cancellation.
- Razorpay order/verify/webhook with signature, amount and ownership checks (mocked gateway in tests).
- **3D Design Studio** (Three.js / React Three Fiber / Drei): round neck, oversized, polo, hoodie; 360° orbit, zoom, pan;
  front/back/left/right views; garment colour; knit/piqué/fleece textures, drape folds, stitching, lighting, soft shadow;
  artwork projected as decals at true cm scale; printable boundary toggle; live updates from the 2D editor (drag, resize,
  rotate, undo/redo, reset, remove); front/back preview images saved with cart items and orders; 2D fallback without WebGL;
  "Customize in 3D" on product pages. Visually checked in headless Edge for all four garments, front/back/side.
- 2D editor now works with touch (pointer events) and scales to phone width.
- Artwork and previews upload to S3 when configured (otherwise stored inline with the order).
- Design change requests: customer submits message plus optional replacement art before production; admin applies or declines.
- Admin: live dashboard, orders with print files (previews, artwork downloads, sizes in cm), status workflow incl. Design
  Rejected, offline payment recording (reference required), payments list, coupons CRUD, settings for print charges,
  courier, GST and store details (whitelisted and validated), read-only integration status.
- Notifications: order, payment, status and design-request emails/WhatsApp, honest about delivery, never break a request.

**Known limits:**
- Garments are procedurally modelled and stylised, not photo-scanned GLB models. The hoodie hood is simplified. Swapping in
  supplier GLB models later only requires replacing the meshes in `components/studio3d/Studio3D.tsx`.
- Artwork is positioned in the 2D editor (mirrored live in 3D), not by dragging directly on the 3D garment.
- The polo placket sits inside the generic front print area. No polo-specific print area has been defined.
- Courier is charged per cart line and GST defaults to 0% (owner has not decided otherwise).
- Mobile OTP is intentionally not offered (owner decision).

## 3. External services still to configure

| Service | Status | Variables |
|---------|--------|-----------|
| Razorpay | Not configured → checkout places orders with payment *pending* | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| Resend email | `RESEND_API_KEY` empty → no OTP/order emails in production | `RESEND_API_KEY`, `MAIL_FROM` (verified domain), `ADMIN_NOTIFY_EMAIL` |
| S3-compatible storage | Not configured → uploads return 503 in production | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_S3_BUCKET`, `AWS_REGION`, optional `AWS_S3_ENDPOINT_URL`, `AWS_S3_PUBLIC_URL` |
| MSG91 SMS | Not integrated | `MSG91_AUTH_KEY`, `MSG91_OTP_TEMPLATE_ID` (DLT) |
| WhatsApp | Not configured (alerts only logged) | Twilio or Meta vars in `.env.example` |
| Required always | Production refuses to start without them | `JWT_SECRET`, `SECRET_KEY` (long random values), `DATABASE_URL`, `FLASK_ENV=production` |

Razorpay webhook URL: `https://www.printheaven.co.in/api/payments/razorpay/webhook`, events
`payment.captured`, `payment.failed`, `order.paid`, `refund.processed`.

## 4. Database changes

- New tables `payments` and `design_change_requests`.
- New nullable columns: `cart_items.front_preview/back_preview`, `order_items.front_preview/back_preview/variant_id`.
- `flask --app run.py init-db` creates missing tables and adds missing columns. It is idempotent and never alters or drops
  existing data (verified against a database with existing orders). GST for an order is stored in `orders.address_snapshot`.
- New order status value `design_rejected` (string column; no migration needed).

## 5. Tests

`cd backend && venv/Scripts/python -m pytest tests` → 54 tests on in-memory SQLite (they never read `.env`).
Covers security (removed endpoints, admin-only routes, token revocation, single-admin CLI, upload
validation, production guards), pricing, coupons, orders, Razorpay verification and webhooks,
and notification failure isolation. An end-to-end run through the built frontend's `/api` proxy
on a throwaway database passed 29/29 checks (including orders created before the migration).

**Not tested:** live Razorpay, Resend, S3, WhatsApp (no credentials); real phones (layout was measured at 390 px
in a browser, 3D was rendered with software WebGL); the production database itself (untouched).

## 6. Deployment steps

1. **Rotate the admin password now:** `cd backend && flask --app run.py set-admin-password`
   (run against production `DATABASE_URL`). Then `flask --app run.py list-admins`; if more than one
   account appears, run `demote-extra-admins --keep <email>`.
2. In Vercel → Project → Environment Variables, confirm `JWT_SECRET` and `SECRET_KEY` are long random
   values and `DEV_RETURN_TOKEN` is unset. Add the service keys from §3 as they become available.
3. **Before deploying**, run `flask --app run.py init-db` against production. The new code reads the new columns,
   so deploying first would break cart and orders until the migration runs.
4. Push to `main` (the CI workflow builds and deploys to Vercel).
5. In Razorpay, start with test keys (`rzp_test_…`); checkout shows a TEST MODE banner. Switch to live keys when ready.

Note: your local `backend/.env` points at the production Supabase database. Running the backend or
`seed.py` locally writes to live data. Use a separate `DATABASE_URL` for development.

## 7. Update — 30 Nov 2026 (post-launch)

- **Live order tracking:** customer order page and My Orders refresh automatically; public `/track-order`;
  admin new-order alerts (pop-up, chime, tab title, badge) and live orders list. Slim order payloads for polling.
- **Email verification:** 6-digit email codes only (no links). Codes are sent through **Resend** when
  `RESEND_API_KEY` is set (Supabase is a stopgap until then, or with `EMAIL_VERIFICATION_PROVIDER=supabase`).
  60 s per-account cooldown; 5 wrong attempts invalidate a code.
- **Performance:** API runs in Vercel `hnd1` (Tokyo) next to the Supabase database (was `iad1`, USA);
  catalogue loads in 3 queries instead of ~28; public catalogue responses edge-cached 15–60 s;
  product photos served as WebP (7.3 MB → 1.0 MB). Products API: ~4 s → ~0.1–0.5 s.
- **Fixed:** design-studio add-to-cart 500 (S3 bucket set without keys). Storage now requires bucket + both keys,
  and any storage failure falls back to saving artwork inside the order.
- **Policy pages** added: `/privacy-policy`, `/terms`, `/cancellation-policy`, `/shipping` (owner to review).
- **Production DB:** `init-db` applied on 30 Nov 2026 (it had not been applied before; no orders were affected).

Still open: rotate the admin password; set `RESEND_API_KEY` + `MAIL_FROM` (verified domain) in Vercel;
add Razorpay live keys after KYC; either add AWS keys or remove `AWS_S3_BUCKET` in Vercel.
