import pytest
from app import create_app
from app.extensions import db
from app.models import User
from conftest import make_user, login


def test_public_reset_and_setup_endpoints_are_gone(client):
    for path in ('/api/admin/reset', '/api/admin/setup'):
        r = client.post(path, json={'key': 'printheaven-setup-2024'})
        assert r.status_code in (404, 405), path


def test_schema_requires_admin(client):
    assert client.get('/api/admin/schema').status_code == 401
    make_user('c@example.com')
    h = login(client, 'c@example.com')
    assert client.get('/api/admin/schema', headers=h).status_code == 403


def test_only_admin_role_passes_admin_routes(client):
    make_user('admin@example.com', role='admin')
    make_user('mgr@example.com', role='manager')
    assert client.post('/api/auth/admin-login',
                       json={'email': 'mgr@example.com', 'password': 'Passw0rd!x'}).status_code == 403
    h_mgr = login(client, 'mgr@example.com')       # customer login still works
    assert client.get('/api/admin/dashboard', headers=h_mgr).status_code == 403
    h_admin = login(client, 'admin@example.com', admin=True)
    assert client.get('/api/admin/dashboard', headers=h_admin).status_code == 200


def test_password_change_revokes_old_tokens(client):
    make_user('c@example.com')
    h = login(client, 'c@example.com')
    assert client.get('/api/cart', headers=h).status_code == 200
    r = client.put('/api/auth/change-password', headers=h, json={
        'current_password': 'Passw0rd!x', 'new_password': 'NewPassw0rd!', 'confirm_password': 'NewPassw0rd!'})
    assert r.status_code == 200
    assert client.get('/api/cart', headers=h).status_code == 401   # old token now stale


def test_deactivated_user_token_rejected(client):
    u = make_user('c@example.com')
    h = login(client, 'c@example.com')
    u.is_active = False
    db.session.commit()
    assert client.get('/api/cart', headers=h).status_code == 401


def test_admin_panel_cannot_create_or_edit_admins(client):
    admin = make_user('admin@example.com', role='admin')
    h = login(client, 'admin@example.com', admin=True)
    r = client.post('/api/users', headers=h, json={
        'name': 'Second', 'email': 'two@example.com', 'password': 'Passw0rd!x', 'role': 'admin'})
    assert r.status_code == 400
    cust = make_user('c@example.com')
    assert client.put(f'/api/users/{cust.id}', headers=h, json={'role': 'admin'}).status_code == 400
    assert client.put(f'/api/users/{admin.id}', headers=h, json={'name': 'X'}).status_code == 403
    assert client.delete(f'/api/users/{admin.id}', headers=h).status_code == 403


def test_production_refuses_default_secrets():
    from flask import Flask
    from app import _check_production_secrets
    from app.config.settings import Config
    fake = Flask('x')
    fake.config.update(IS_PRODUCTION=True, INSECURE_DEFAULT_SECRETS=Config.INSECURE_DEFAULT_SECRETS,
                       SECRET_KEY='dev-secret-change-in-production',
                       JWT_SECRET_KEY='a-real-long-random-secret')
    _check_production_secrets(fake)          # default SECRET_KEY only warns (unused by the API)
    fake.config['JWT_SECRET_KEY'] = 'jwt-secret-change-in-production'
    with pytest.raises(RuntimeError, match='JWT_SECRET'):
        _check_production_secrets(fake)
    fake.config['IS_PRODUCTION'] = False
    _check_production_secrets(fake)          # development is not blocked


def test_production_never_returns_otp_and_reports_missing_email(monkeypatch, app):
    from app.config.settings import ProductionConfig
    assert ProductionConfig.DEV_RETURN_TOKEN is False
    app.config['IS_PRODUCTION'] = True
    client = app.test_client()
    make_user('c@example.com')
    r = client.post('/api/auth/send-login-otp', json={'identifier': 'c@example.com'})
    assert r.status_code == 503
    assert 'otp' not in r.get_json()
    r = client.post('/api/auth/forgot-password', json={'email': 'c@example.com'})
    assert r.status_code == 503


def test_cli_creates_exactly_one_admin(app, monkeypatch):
    monkeypatch.setenv('ADMIN_PASSWORD', 'Very-Strong-Pass-123')
    runner = app.test_cli_runner()
    r = runner.invoke(args=['create-admin', '--email', 'owner@example.com'])
    assert r.exit_code == 0, r.output
    r = runner.invoke(args=['create-admin', '--email', 'other@example.com'])
    assert r.exit_code != 0 and 'exactly one' in r.output
    assert User.query.filter_by(role='admin').count() == 1
    monkeypatch.setenv('ADMIN_PASSWORD', 'short')
    r = runner.invoke(args=['set-admin-password'])
    assert r.exit_code != 0


def test_upload_requires_storage_in_production(app):
    import io
    from PIL import Image
    app.config['IS_PRODUCTION'] = True
    client = app.test_client()
    make_user('c@example.com')
    h = login(client, 'c@example.com')
    buf = io.BytesIO()
    Image.new('RGB', (10, 10)).save(buf, 'PNG')
    buf.seek(0)
    r = client.post('/api/designs/upload', headers=h,
                    data={'file': (buf, 'a.png')}, content_type='multipart/form-data')
    assert r.status_code == 503


def test_upload_rejects_non_images(client):
    import io
    make_user('c@example.com')
    h = login(client, 'c@example.com')
    r = client.post('/api/designs/upload', headers=h,
                    data={'file': (io.BytesIO(b'<script>x</script>'), 'evil.png')},
                    content_type='multipart/form-data')
    assert r.status_code == 422
