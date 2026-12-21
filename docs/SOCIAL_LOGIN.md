# Continue with Google / mobile number

Customers can register or sign in three ways on `/login` and `/register`:
Google, a mobile number with an SMS code, or email + password. Each button
appears only when its setting is in place; check `GET /api/auth/options`.

## Google (free)

1. Open https://console.cloud.google.com, create or choose a project.
2. APIs & Services -> OAuth consent screen: External, app name PRINTHEAVEN,
   support email, and publish the app.
3. APIs & Services -> Credentials -> Create credentials -> OAuth client ID ->
   Web application.
   - Authorised JavaScript origins: `https://www.printheaven.co.in` and
     `https://printheaven.co.in` (add `http://localhost:5173` for local testing).
   - No redirect URI is needed.
4. Copy the Client ID (ends in `.apps.googleusercontent.com`) into Vercel ->
   Project -> Settings -> Environment Variables as `GOOGLE_CLIENT_ID`, then redeploy.

A Google sign-in with an email that already has an account signs in to that
account (Google has verified the email). Admin accounts cannot use it.

## Mobile number (SMS code, paid per SMS)

Set one provider in Vercel and redeploy:

- **Fast2SMS** (quickest): sign up at https://www.fast2sms.com, add balance,
  Dev API -> copy the key into `FAST2SMS_API_KEY`. Uses Fast2SMS's OTP route,
  so you don't need your own DLT registration.
- **MSG91**: `MSG91_AUTH_KEY` and `MSG91_OTP_TEMPLATE_ID` (a DLT-approved OTP template).

Rules: 6-digit code, valid 10 minutes, 60 s between sends, 5 sends per hour per
number, 5 wrong tries then a new code is needed. A new number asks for the
customer's name and creates the account; a known number signs straight in.
Phone-only customers have no email address, so they get order updates by
WhatsApp (once WhatsApp is set up) instead of email.
