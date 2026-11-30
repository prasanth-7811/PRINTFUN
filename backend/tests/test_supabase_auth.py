"""Email verification via Supabase Auth (HTTP calls mocked)."""
from unittest import mock

import pytest
from app.models import User
from conftest import make_user, login

ADDR = 'new@example.com'


class Resp:
    def __init__(self, status, body=None):
        self.status_code, self._body, self.text = status, body or {}, str(body)

    def json(self):
        return self._body


@pytest.fixture()
def supabase(monkeypatch):
    monkeypatch.setenv('SUPABASE_URL', 'https://proj.supabase.co')
    monkeypatch.setenv('SUPABASE_ANON_KEY', 'anon-key')
    monkeypatch.setenv('EMAIL_VERIFICATION_PROVIDER', 'supabase')
    calls = []
    good_code = {'value': '123456'}

    def fake_post(url, json=None, **kw):
        calls.append((url, json))
        if url.endswith('/auth/v1/otp'):
            return Resp(200, {})
        if url.endswith('/auth/v1/verify'):
            return Resp(200, {}) if json['token'] == good_code['value'] else \
                Resp(403, {'msg': 'Token has expired or is invalid'})
        return Resp(404)
    with mock.patch('app.utils.supabase_auth.requests.post', side_effect=fake_post):
        yield calls


def register(client):
    return client.post('/api/auth/register', json={
        'name': 'New User', 'email': ADDR, 'password': 'Passw0rd!x',
        'confirm_password': 'Passw0rd!x', 'accept_terms': True})


def test_register_sends_code_through_supabase(client, supabase):
    r = register(client)
    assert r.status_code == 201 and r.get_json()['email_sent'] is True
    assert supabase[-1][0].endswith('/auth/v1/otp') and supabase[-1][1]['email'] == ADDR
    assert 'email_otp' not in r.get_json()          # code never returned to the browser


def test_verify_with_supabase_code(client, supabase):
    register(client)
    r = client.post('/api/auth/verify-email-otp', json={'email': ADDR, 'otp': '000000'})
    assert r.status_code == 401 and not User.query.filter_by(email=ADDR).first().email_verified
    r = client.post('/api/auth/verify-email-otp', json={'email': ADDR, 'otp': '123456'})
    assert r.status_code == 200 and r.get_json()['user']['email_verified'] is True
    assert r.get_json()['token']


def test_resend_and_rate_limit(client, supabase):
    register(client)
    assert client.post('/api/auth/send-email-otp', json={'email': ADDR}).status_code == 200
    with mock.patch('app.utils.supabase_auth.requests.post', return_value=Resp(429, {'msg': 'rate limit'})):
        r = client.post('/api/auth/send-email-otp', json={'email': ADDR})
    assert r.status_code == 429


def test_supabase_down_is_reported_honestly(client, supabase):
    with mock.patch('app.utils.supabase_auth.requests.post', return_value=Resp(500, {'msg': 'boom'})):
        r = register(client)
    assert r.status_code == 201 and r.get_json()['email_sent'] is False


def test_login_with_code(client, supabase):
    make_user('c@example.com')
    assert client.post('/api/auth/send-login-otp', json={'identifier': 'c@example.com'}).status_code == 200
    assert client.post('/api/auth/verify-login-otp', json={'identifier': 'c@example.com', 'otp': '9'}).status_code == 401
    r = client.post('/api/auth/verify-login-otp', json={'identifier': 'c@example.com', 'otp': '123456'})
    assert r.status_code == 200 and r.get_json()['token']


def test_password_reset_with_code(client, supabase):
    make_user('c@example.com')
    h_old = login(client, 'c@example.com')
    r = client.post('/api/auth/forgot-password', json={'email': 'c@example.com'})
    assert r.status_code == 200 and r.get_json()['method'] == 'code'
    # Unknown emails get the same answer and send nothing.
    n = len(supabase)
    assert client.post('/api/auth/forgot-password', json={'email': 'nobody@example.com'}).get_json()['method'] == 'code'
    assert len(supabase) == n
    bad = client.post('/api/auth/reset-password-code', json={
        'email': 'c@example.com', 'otp': '000000', 'new_password': 'NewPassw0rd!', 'confirm_password': 'NewPassw0rd!'})
    assert bad.status_code == 401
    ok = client.post('/api/auth/reset-password-code', json={
        'email': 'c@example.com', 'otp': '123456', 'new_password': 'NewPassw0rd!', 'confirm_password': 'NewPassw0rd!'})
    assert ok.status_code == 200
    assert client.get('/api/cart', headers=h_old).status_code == 401      # old session revoked
    login(client, 'c@example.com', password='NewPassw0rd!')


def test_disabled_without_supabase_env(client):
    from app.utils import supabase_auth
    assert supabase_auth.is_configured() is False


def test_link_endpoints_retired(client):
    for path in ('/api/auth/verify-email', '/api/auth/resend-verification',
                 '/api/auth/reset-password', '/api/auth/check-reset-token'):
        r = client.post(path, json={'token': 'x', 'email': 'a@b.co'})
        assert r.status_code == 410 and r.get_json()['use_code'] is True, path


def test_register_without_supabase_sends_code_not_link(client, app):
    app.config['DEV_RETURN_TOKEN'] = True          # dev mode exposes the code for testing
    r = client.post('/api/auth/register', json={
        'name': 'App User', 'email': 'app@example.com', 'password': 'Passw0rd!x',
        'confirm_password': 'Passw0rd!x', 'accept_terms': True})
    body = r.get_json()
    assert r.status_code == 201 and 'verification_link' not in body and len(body['email_otp']) == 6
    ok = client.post('/api/auth/verify-email-otp', json={'email': 'app@example.com', 'otp': body['email_otp']})
    assert ok.status_code == 200 and ok.get_json()['user']['email_verified'] is True


def test_password_reset_code_without_supabase(client, app):
    app.config['DEV_RETURN_TOKEN'] = True
    make_user('c@example.com')
    r = client.post('/api/auth/forgot-password', json={'email': 'c@example.com'})
    assert r.status_code == 200 and r.get_json()['method'] == 'code'
    code = r.get_json()['otp']
    bad = client.post('/api/auth/reset-password-code', json={
        'email': 'c@example.com', 'otp': '000000', 'new_password': 'NewPassw0rd!', 'confirm_password': 'NewPassw0rd!'})
    assert bad.status_code in (401, 400)
    # wait out the 60 s per-account cooldown before asking for a fresh code
    from datetime import datetime, timedelta
    from app.extensions import db
    from app.models import AuthToken
    AuthToken.query.update({AuthToken.created_at: datetime.utcnow() - timedelta(seconds=61)})
    db.session.commit()
    r2 = client.post('/api/auth/forgot-password', json={'email': 'c@example.com'})
    ok = client.post('/api/auth/reset-password-code', json={
        'email': 'c@example.com', 'otp': r2.get_json()['otp'], 'new_password': 'NewPassw0rd!', 'confirm_password': 'NewPassw0rd!'})
    assert ok.status_code == 200
    login(client, 'c@example.com', password='NewPassw0rd!')
