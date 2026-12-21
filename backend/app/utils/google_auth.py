"""'Continue with Google' — verify a Google Identity Services ID token.

The browser gets a signed ID token (JWT) from Google's button. We ask Google's
tokeninfo endpoint to validate it (Google checks the signature and expiry), then
check it was issued for OUR client ID and that Google has verified the email.

Setup: GOOGLE_CLIENT_ID = the OAuth 2.0 Web client ID from Google Cloud Console
(APIs & Services → Credentials), with https://www.printheaven.co.in as an
authorised JavaScript origin.
"""
import os
import time

TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo'
ISSUERS = ('accounts.google.com', 'https://accounts.google.com')


class GoogleAuthError(Exception):
    pass


def client_id():
    return (os.environ.get('GOOGLE_CLIENT_ID') or '').strip() or None


def is_configured():
    return bool(client_id())


def verify_credential(credential):
    """Return {'sub', 'email', 'name', 'picture'} for a valid token, else raise GoogleAuthError."""
    import requests
    cid = client_id()
    if not cid:
        raise GoogleAuthError('Google sign-in is not set up.')
    if not credential or not isinstance(credential, str) or len(credential) > 4096:
        raise GoogleAuthError('Missing Google credential.')
    try:
        r = requests.get(TOKENINFO_URL, params={'id_token': credential}, timeout=8)
    except Exception as exc:
        raise GoogleAuthError(f'Could not reach Google: {exc}') from exc
    if r.status_code != 200:
        raise GoogleAuthError('Google did not accept this sign-in. Please try again.')
    info = r.json()
    if info.get('aud') != cid:
        raise GoogleAuthError('This Google sign-in was not issued for PRINTHEAVEN.')
    if info.get('iss') not in ISSUERS:
        raise GoogleAuthError('Unexpected token issuer.')
    try:
        if int(info.get('exp', 0)) < time.time():
            raise GoogleAuthError('This Google sign-in has expired. Please try again.')
    except ValueError:
        raise GoogleAuthError('Invalid Google token.')
    if str(info.get('email_verified')).lower() != 'true' or not info.get('email'):
        raise GoogleAuthError('Your Google account email is not verified.')
    return {'sub': info.get('sub'), 'email': info['email'].strip().lower(),
            'name': (info.get('name') or '').strip(), 'picture': info.get('picture')}
