"""Privacy hardening: public settings allowlist, contact-form rate limit, CORS in production."""
from app.extensions import db
from app.models import Setting
from tests.conftest import make_user, login


def test_public_settings_hide_unlisted_keys(client, catalog):
    db.session.add(Setting(key='internal_note', value='secret-ish', type='string'))
    db.session.add(Setting(key='store_name', value='PRINTHEAVEN', type='string'))
    db.session.commit()
    public = client.get('/api/admin/settings').get_json()
    assert 'internal_note' not in public
    assert public['store_name'] == 'PRINTHEAVEN'
    assert public['print_charge_front_print'] == 100
    make_user('admin@example.com', role='admin')
    h = login(client, 'admin@example.com', admin=True)
    full = client.get('/api/admin/settings', headers=h).get_json()
    assert full['internal_note'] == 'secret-ish'
    # a customer token gets the public view only
    make_user('c@example.com')
    hc = login(client, 'c@example.com')
    assert 'internal_note' not in client.get('/api/admin/settings', headers=hc).get_json()


def test_production_cors_excludes_localhost(monkeypatch):
    from app import create_app
    from app.config.settings import config
    monkeypatch.delenv('CORS_ORIGINS', raising=False)
    cls = config['testing']
    monkeypatch.setattr(cls, 'IS_PRODUCTION', True, raising=False)
    app = create_app('testing')
    c = app.test_client()
    r = c.get('/api/auth/options', headers={'Origin': 'http://localhost:5173'})
    assert 'Access-Control-Allow-Origin' not in r.headers
    r = c.get('/api/auth/options', headers={'Origin': 'https://www.printheaven.co.in'})
    assert r.headers.get('Access-Control-Allow-Origin') == 'https://www.printheaven.co.in'


def test_enquiry_is_rate_limited(monkeypatch):
    from app import create_app
    from app.config.settings import config
    from app.extensions import db as _db
    monkeypatch.setattr(config['testing'], 'RATELIMIT_ENABLED', True, raising=False)
    app = create_app('testing')
    with app.app_context():
        _db.create_all()
        c = app.test_client()
        body = {'full_name': 'Asha K', 'phone': '9876543210', 'email': 'asha@example.com',
                'message': 'Need 50 printed tees for an event.'}
        codes = [c.post('/api/enquiries', json=body).status_code for _ in range(7)]
        _db.drop_all()
    from app.extensions import limiter
    limiter.enabled = False
    assert all(code in (200, 201) for code in codes[:5]), codes
    assert 429 in codes[5:], codes
