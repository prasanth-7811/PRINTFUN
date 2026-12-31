"""Continue with Google + mobile number with SMS code, for both sign-up and sign-in."""
import time
from datetime import datetime, timedelta
from unittest import mock

import pytest
from conftest import make_user, login
from test_checkout import ADDRESS, add
from app.extensions import db
from app.models import User, AuthToken

CID = 'test-client.apps.googleusercontent.com'


class FakeResp:
    def __init__(self, status, data):
        self.status_code, self._d = status, data

    def json(self):
        return self._d


def google_ok(email='asha@gmail.com', name='Asha K', aud=CID, verified='true'):
    return FakeResp(200, {'aud': aud, 'iss': 'https://accounts.google.com', 'exp': str(int(time.time()) + 600),
                          'email': email, 'email_verified': verified, 'name': name, 'sub': '123',
                          'picture': 'https://lh3.googleusercontent.com/a/x'})


@pytest.fixture(autouse=True)
def dev_codes(app, monkeypatch):
    """No SMS provider in tests: the code is returned in the response (dev mode only)."""
    for k in ('FAST2SMS_API_KEY', 'MSG91_AUTH_KEY', 'TWILIO_ACCOUNT_SID'):
        monkeypatch.delenv(k, raising=False)
    app.config['DEV_RETURN_TOKEN'] = True
    yield
    app.config['DEV_RETURN_TOKEN'] = False


@pytest.fixture()
def google(monkeypatch):
    monkeypatch.setenv('GOOGLE_CLIENT_ID', CID)
    calls = {}

    def use(resp):
        calls['resp'] = resp
    monkeypatch.setattr('requests.get', lambda url, params, timeout: calls['resp'])
    return use


# ------------------------------------------------------------------ Google --
def test_options_report_methods(client, monkeypatch):
    monkeypatch.delenv('GOOGLE_CLIENT_ID', raising=False)
    assert client.get('/api/auth/options').get_json()['google_client_id'] is None
    monkeypatch.setenv('GOOGLE_CLIENT_ID', CID)
    assert client.get('/api/auth/options').get_json()['google_client_id'] == CID


def test_google_creates_verified_account_then_signs_in(client, google):
    google(google_ok())
    r = client.post('/api/auth/google', json={'credential': 'x.y.z'})
    assert r.status_code == 201 and r.get_json()['new_user'] is True
    u = User.query.filter_by(email='asha@gmail.com').one()
    assert u.email_verified and u.name == 'Asha K' and u.role == 'customer'
    r = client.post('/api/auth/google', json={'credential': 'x.y.z'})
    assert r.status_code == 200 and r.get_json()['token'] and User.query.count() == 1


def test_google_links_existing_email_account(client, catalog, google):
    make_user('asha@gmail.com', verified=False)
    google(google_ok(email='Asha@Gmail.com'))
    r = client.post('/api/auth/google', json={'credential': 'x.y.z'})
    assert r.status_code == 200
    assert User.query.filter_by(email='asha@gmail.com').one().email_verified is True


@pytest.mark.parametrize('resp,why', [
    (google_ok(aud='someone-else'), 'wrong audience'),
    (google_ok(verified='false'), 'unverified email'),
    (FakeResp(400, {'error': 'invalid_token'}), 'rejected by Google'),
])
def test_google_rejects_bad_tokens(client, google, resp, why):
    google(resp)
    assert client.post('/api/auth/google', json={'credential': 'x.y.z'}).status_code == 401, why
    assert User.query.count() == 0


def test_google_cannot_sign_in_admin(client, catalog, google):
    make_user('owner@gmail.com', role='admin')
    google(google_ok(email='owner@gmail.com'))
    assert client.post('/api/auth/google', json={'credential': 'x.y.z'}).status_code == 403


def test_google_not_configured(client, monkeypatch):
    monkeypatch.delenv('GOOGLE_CLIENT_ID', raising=False)
    assert client.post('/api/auth/google', json={'credential': 'x'}).status_code == 503


# ------------------------------------------------------------------ Mobile --
def send(client, phone='98765 43210'):
    return client.post('/api/auth/phone/send', json={'phone': phone})


def test_new_number_signs_up_with_name(client, catalog):
    r = send(client)
    assert r.status_code == 200
    code = r.get_json()['otp']                      # dev mode only
    r = client.post('/api/auth/phone/verify', json={'phone': '9876543210', 'otp': code})
    assert r.status_code == 422 and r.get_json()['needs_name']
    r = client.post('/api/auth/phone/verify', json={'phone': '+91 98765 43210', 'otp': code, 'name': 'Ravi'})
    assert r.status_code == 201
    body = r.get_json()
    assert body['user']['phone'] == '9876543210' and body['user']['phone_verified']
    assert body['user']['email'] is None and body['user']['has_email'] is False   # placeholder hidden


def test_existing_number_signs_in_and_can_order(client, catalog):
    make_user('ravi@example.com', verified=False)
    u = User.query.filter_by(email='ravi@example.com').one()
    u.phone = '+91 9876543210'
    db.session.commit()
    code = send(client).get_json()['otp']
    r = client.post('/api/auth/phone/verify', json={'phone': '9876543210', 'otp': code})
    assert r.status_code == 200 and r.get_json()['user']['email'] == 'ravi@example.com'
    h = {'Authorization': f"Bearer {r.get_json()['token']}"}
    add(client, h, catalog['adult'], {'M': 1})
    assert client.post('/api/orders', headers=h, json={'address': ADDRESS}).status_code == 201  # phone-verified may order


def test_wrong_code_limits_and_cooldown(client, catalog):
    code = send(client).get_json()['otp']
    assert send(client).status_code == 429                               # 60 s cooldown
    wrong = '000000' if code != '000000' else '111111'
    for i in range(5):
        r = client.post('/api/auth/phone/verify', json={'phone': '9876543210', 'otp': wrong, 'name': 'X Y'})
        assert r.status_code == 401
    r = client.post('/api/auth/phone/verify', json={'phone': '9876543210', 'otp': code, 'name': 'X Y'})
    assert r.status_code == 429 and User.query.count() == 0              # locked after 5 wrong tries


def test_expired_code_and_new_code_replaces_old(client, catalog):
    first = send(client).get_json()['otp']
    AuthToken.query.update({AuthToken.created_at: datetime.utcnow() - timedelta(seconds=61)})
    db.session.commit()
    second = send(client).get_json()['otp']
    if first != second:
        assert client.post('/api/auth/phone/verify', json={'phone': '9876543210', 'otp': first, 'name': 'A B'}).status_code in (400, 401)
    AuthToken.query.update({AuthToken.expires_at: datetime.utcnow() - timedelta(seconds=1)})
    db.session.commit()
    r = client.post('/api/auth/phone/verify', json={'phone': '9876543210', 'otp': second, 'name': 'A B'})
    assert r.status_code == 400 and r.get_json()['expired']


def test_invalid_numbers_rejected(client):
    for bad in ('12345', '5876543210', 'abc'):
        assert send(client, bad).status_code == 400


def test_admin_number_cannot_use_phone_login(client, catalog):
    make_user('owner@example.com', role='admin')
    u = User.query.filter_by(email='owner@example.com').one()
    u.phone = '9876543210'
    db.session.commit()
    assert send(client).status_code == 403


def test_phone_only_accounts_never_get_email(client, catalog):
    from app.utils.mail import send_email
    with mock.patch('app.utils.mail._send_resend') as resend:
        assert send_email('9876543210@phone.printheaven.invalid', 's', '<p>x</p>') == 'skipped'
        resend.assert_not_called()


def test_sms_provider_requests(monkeypatch):
    from app.utils import sms
    seen = {}

    class R:
        status_code = 200

        def __init__(self, data):
            self._d = data

        def json(self):
            return self._d
    monkeypatch.setenv('FAST2SMS_API_KEY', 'k')
    monkeypatch.setattr('requests.post', lambda url, data=None, timeout=None, headers=None, params=None:
                        seen.update(url=url, data=data, headers=headers) or R({'return': True}))
    assert sms.send_otp_sms('9876543210', '123456') == 'fast2sms'
    assert seen['data']['route'] == 'otp' and seen['data']['variables_values'] == '123456'
    assert seen['headers']['authorization'] == 'k'
    monkeypatch.delenv('FAST2SMS_API_KEY')
    monkeypatch.setenv('MSG91_AUTH_KEY', 'a'); monkeypatch.setenv('MSG91_OTP_TEMPLATE_ID', 't')
    monkeypatch.setattr('requests.post', lambda url, timeout=None, params=None, headers=None:
                        seen.update(url=url, params=params) or R({'type': 'success'}))
    assert sms.send_otp_sms('9876543210', '123456') == 'msg91'
    assert seen['params']['mobile'] == '919876543210' and seen['params']['otp'] == '123456'


# --- Google-only accounts: no password, takeover protection, profile ----------

def test_google_new_account_has_no_password(client, google):
    with mock.patch('requests.get', return_value=google_ok(email='newp@gmail.com')):
        r = client.post('/api/auth/google', json={'credential': 'x' * 50})
    assert r.status_code == 201
    body = r.get_json()
    assert body['user']['has_password'] is False
    assert body['user']['avatar'].startswith('https://lh3.googleusercontent.com/')
    # Nothing typed can ever match: password sign-in fails.
    r = client.post('/api/auth/login', json={'email': 'newp@gmail.com', 'password': '!no-password'})
    assert r.status_code == 401
    # And there is no password to change.
    tok = body['token']
    r = client.put('/api/auth/change-password', headers={'Authorization': f'Bearer {tok}'},
                   json={'current_password': '', 'new_password': 'Abcdef1!x', 'confirm_password': 'Abcdef1!x'})
    assert r.status_code == 400 and r.get_json()['no_password'] is True


def test_google_takes_over_unverified_password_account(app, client, google):
    # Someone registered with this email but never proved they own it.
    with app.app_context():
        u = make_user(email='victim@gmail.com', password='Squat1!pass', verified=False)
        uid, old_version = u.id, u.token_version
    with mock.patch('requests.get', return_value=google_ok(email='victim@gmail.com')):
        r = client.post('/api/auth/google', json={'credential': 'x' * 50})
    assert r.status_code == 200 and r.get_json()['user']['id'] == uid
    assert r.get_json()['user']['has_password'] is False
    # The squatter's password no longer works, and their sessions are signed out.
    assert client.post('/api/auth/login', json={'email': 'victim@gmail.com', 'password': 'Squat1!pass'}).status_code == 401
    with app.app_context():
        assert db.session.get(User, uid).token_version > old_version


def test_google_links_verified_password_account_and_keeps_password(app, client, google):
    with app.app_context():
        u = make_user(email='keeper@gmail.com', password='Keep1!pass', verified=True)
        uid = u.id
    with mock.patch('requests.get', return_value=google_ok(email='keeper@gmail.com')):
        r = client.post('/api/auth/google', json={'credential': 'x' * 50})
    assert r.status_code == 200 and r.get_json()['user']['id'] == uid
    assert r.get_json()['user']['has_password'] is True
    assert client.post('/api/auth/login', json={'email': 'keeper@gmail.com', 'password': 'Keep1!pass'}).status_code == 200
    with app.app_context():
        assert User.query.filter_by(email='keeper@gmail.com').count() == 1


def test_logout_revokes_this_session_only(app, client):
    with app.app_context():
        make_user(email='out@example.com')
    a = login(client, 'out@example.com')
    b = login(client, 'out@example.com')
    assert client.get('/api/auth/me', headers=a).status_code == 200
    assert client.post('/api/auth/logout', headers=a).status_code == 200
    assert client.get('/api/auth/me', headers=a).status_code == 401      # copy of the token is dead
    assert client.get('/api/auth/me', headers=b).status_code == 200      # other device still signed in
