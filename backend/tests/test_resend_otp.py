"""Email OTP delivered through Resend (the default provider). Resend API mocked."""
import re
from datetime import datetime, timedelta
from unittest import mock

import pytest
from app.extensions import db
from app.models import AuthToken
from conftest import make_user, login

ADDR = 'buyer@example.com'


@pytest.fixture()
def resend(monkeypatch):
    monkeypatch.setenv('RESEND_API_KEY', 're_test_key')
    # Supabase settings present but not chosen: Resend must still be used.
    monkeypatch.setenv('SUPABASE_URL', 'https://proj.supabase.co')
    monkeypatch.setenv('SUPABASE_ANON_KEY', 'anon')
    sent = []
    with mock.patch('resend.Emails.send', side_effect=lambda p: sent.append(p) or {'id': 'email_123'}):
        yield sent


def code_from(email):
    return re.search(r'Your code: (\d{6})', email['text']).group(1)


def register(client):
    return client.post('/api/auth/register', json={'name': 'Buyer', 'email': ADDR, 'password': 'Passw0rd!x',
                                                   'confirm_password': 'Passw0rd!x', 'accept_terms': True})


def test_signup_code_sent_through_resend_and_verifies(client, resend):
    r = register(client)
    assert r.status_code == 201 and r.get_json()['email_sent'] is True
    assert len(resend) == 1 and resend[0]['to'] == [ADDR]
    assert 'verification code' in resend[0]['subject'] and 'reset' not in resend[0]['subject']
    assert 'email_otp' not in r.get_json() or r.get_json()['email_otp'] is None   # never exposed in production config
    assert client.post('/api/auth/verify-email-otp', json={'email': ADDR, 'otp': '000000'}).status_code == 401
    ok = client.post('/api/auth/verify-email-otp', json={'email': ADDR, 'otp': code_from(resend[0])})
    assert ok.status_code == 200 and ok.get_json()['user']['email_verified'] is True


def test_resend_cooldown_per_account(client, resend):
    register(client)
    r = client.post('/api/auth/send-email-otp', json={'email': ADDR})
    assert r.status_code == 429 and r.get_json()['cooldown_seconds'] > 0
    assert len(resend) == 1                                   # no second email sent
    AuthToken.query.update({AuthToken.created_at: datetime.utcnow() - timedelta(seconds=61)})
    db.session.commit()
    r = client.post('/api/auth/send-email-otp', json={'email': ADDR})
    assert r.status_code == 200 and len(resend) == 2
    # only the newest code works
    old, new = code_from(resend[0]), code_from(resend[1])
    if old != new:
        assert client.post('/api/auth/verify-email-otp', json={'email': ADDR, 'otp': old}).status_code != 200
    assert client.post('/api/auth/verify-email-otp', json={'email': ADDR, 'otp': new}).status_code == 200


def test_too_many_wrong_codes_locks_the_code(client, resend):
    register(client)
    for _ in range(5):
        client.post('/api/auth/verify-email-otp', json={'email': ADDR, 'otp': '000000'})
    r = client.post('/api/auth/verify-email-otp', json={'email': ADDR, 'otp': code_from(resend[0])})
    assert r.status_code == 429                               # brute force blocked; must request a new code


def test_password_reset_and_login_codes_have_their_own_wording(client, resend):
    make_user('c@example.com')
    assert client.post('/api/auth/forgot-password', json={'email': 'c@example.com'}).status_code == 200
    assert 'password reset code' in resend[-1]['subject']
    r = client.post('/api/auth/reset-password-code', json={'email': 'c@example.com', 'otp': code_from(resend[-1]),
                                                           'new_password': 'NewPassw0rd!', 'confirm_password': 'NewPassw0rd!'})
    assert r.status_code == 200
    assert client.post('/api/auth/send-login-otp', json={'identifier': 'c@example.com'}).status_code == 200
    assert 'sign-in code' in resend[-1]['subject']
    r = client.post('/api/auth/verify-login-otp', json={'identifier': 'c@example.com', 'otp': code_from(resend[-1])})
    assert r.status_code == 200 and r.get_json()['token']


def test_resend_failure_is_reported_honestly(client, monkeypatch):
    monkeypatch.setenv('RESEND_API_KEY', 're_test_key')
    with mock.patch('resend.Emails.send', side_effect=Exception('domain not verified')):
        r = register(client)
    assert r.status_code == 201 and r.get_json()['email_sent'] is False
    with mock.patch('resend.Emails.send', side_effect=Exception('domain not verified')):
        make_user('c@example.com')
        r = client.post('/api/auth/send-login-otp', json={'identifier': 'c@example.com'})
    assert r.status_code == 503


def test_production_without_resend_key_says_unavailable(app, client):
    app.config['IS_PRODUCTION'] = True
    r = register(client)
    assert r.status_code == 201 and r.get_json()['email_sent'] is False


def test_provider_selection(monkeypatch):
    from app.utils import supabase_auth as sb
    monkeypatch.setenv('SUPABASE_URL', 'https://proj.supabase.co')
    monkeypatch.setenv('SUPABASE_ANON_KEY', 'anon')
    monkeypatch.delenv('EMAIL_VERIFICATION_PROVIDER', raising=False)
    monkeypatch.setenv('RESEND_API_KEY', '')
    assert sb.is_configured() is True            # no Resend key yet: Supabase keeps sign-ups working
    monkeypatch.setenv('RESEND_API_KEY', 're_live')
    assert sb.is_configured() is False           # Resend key present: Resend sends the codes
    monkeypatch.setenv('EMAIL_VERIFICATION_PROVIDER', 'supabase')
    assert sb.is_configured() is True            # explicit override
