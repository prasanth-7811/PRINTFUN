"""Email verification through Supabase Auth.

Supabase sends the email containing a one-time code (POST /auth/v1/otp) and
checks the code (POST /auth/v1/verify, type=email). PRINTHEAVEN keeps its own
users table; Supabase is used only to deliver and verify the code.

Supabase dashboard requirements (Authentication):
  * Email templates → "Magic Link" and "Confirm signup" must contain {{ .Token }}
    so the email shows the 6-digit code (the default templates only send a link).
  * Providers → Email → "Email OTP Length" = 6.
  * SMTP settings → a custom SMTP server for production (Supabase's built-in
    sender only allows a few emails per hour).
"""
import os
import requests

TIMEOUT = 15


class SupabaseAuthError(Exception):
    def __init__(self, message, status=None, rate_limited=False):
        super().__init__(message)
        self.status = status
        self.rate_limited = rate_limited


def _url():
    return (os.environ.get('SUPABASE_URL') or '').rstrip('/')


def _key():
    # The OTP endpoints are public; the anon/publishable key is sufficient.
    return (os.environ.get('SUPABASE_ANON_KEY') or os.environ.get('SUPABASE_SERVICE_ROLE_KEY')
            or os.environ.get('SUPABASE_KEY') or '')


def is_configured():
    """Whether Supabase should deliver the verification codes.

    Resend is the provider: whenever RESEND_API_KEY is set, the app generates
    the code and emails it through Resend (utils/mail.py). Supabase is used only
    if explicitly chosen (EMAIL_VERIFICATION_PROVIDER=supabase) or as a stopgap
    while no Resend key is configured, so sign-ups never break.
    """
    if not (_url() and _key()):
        return False
    choice = (os.environ.get('EMAIL_VERIFICATION_PROVIDER') or '').lower()
    if choice == 'supabase':
        return True
    if choice in ('resend', 'app'):
        return False
    return not os.environ.get('RESEND_API_KEY')


def _post(path, payload):
    key = _key()
    try:
        resp = requests.post(f'{_url()}{path}', json=payload, timeout=TIMEOUT,
                             headers={'apikey': key, 'Authorization': f'Bearer {key}',
                                      'Content-Type': 'application/json'})
    except requests.RequestException as exc:
        raise SupabaseAuthError(f'Could not reach Supabase: {exc}') from exc
    if resp.status_code >= 400:
        try:
            body = resp.json()
        except ValueError:
            body = {}
        msg = body.get('msg') or body.get('error_description') or body.get('message') or resp.text[:200]
        raise SupabaseAuthError(msg, status=resp.status_code, rate_limited=resp.status_code == 429)
    return resp


def send_email_code(email):
    """Ask Supabase to email a one-time code. Raises SupabaseAuthError."""
    _post('/auth/v1/otp', {'email': email, 'create_user': True})


def verify_email_code(email, code):
    """True if Supabase accepts the code for this email."""
    code = ''.join(ch for ch in (code or '') if ch.isdigit())
    if not code:
        return False
    try:
        _post('/auth/v1/verify', {'email': email, 'token': code, 'type': 'email'})
        return True
    except SupabaseAuthError as exc:
        if exc.status in (400, 401, 403, 404, 422):
            return False          # wrong or expired code
        raise
