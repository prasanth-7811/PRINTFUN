from datetime import datetime, timedelta

from app.extensions import db
from app.models import (Address, AuthToken, CartItem, Enquiry, Notification, Order, User,
                        WishlistItem)
from app.services.retention import purge_old_data
from conftest import login, make_user


def _order(user, status, number):
    o = Order(order_number=number, user_id=user.id, status=status, subtotal=399, total=479,
              address_snapshot={'full_name': 'Asha', 'city': 'Chennai'})
    db.session.add(o)
    db.session.commit()
    return o


def _address(user):
    db.session.add(Address(user_id=user.id, full_name='Asha', phone='9876543210', line1='1 Main St',
                           area='T Nagar', city='Chennai', state='Tamil Nadu', pincode='600017'))
    db.session.commit()


def test_export_contains_my_data_without_inline_images(client, app, catalog):
    user = make_user()
    _address(user)
    o = _order(user, 'delivered', 'PH-1')
    o.special_instructions = 'data:image/png;base64,AAAA'
    db.session.commit()
    other = make_user(email='other@example.com')
    _address(other)

    r = client.get('/api/account/export', headers=login(client, 'cust@example.com'))
    assert r.status_code == 200
    assert 'attachment' in r.headers['Content-Disposition']
    data = r.get_json(force=True)
    assert data['profile']['email'] == 'cust@example.com'
    assert len(data['addresses']) == 1
    assert [x['order_number'] for x in data['orders']] == ['PH-1']
    assert 'base64' not in r.get_data(as_text=True)


def test_export_needs_sign_in(client):
    assert client.get('/api/account/export').status_code == 401


def test_delete_account_erases_personal_data_and_keeps_orders(client, app, catalog):
    user = make_user()
    uid = user.id
    _address(user)
    _order(user, 'delivered', 'PH-2')
    db.session.add(Notification(user_id=uid, title='t', message='m'))
    db.session.add(WishlistItem(user_id=uid, product_id=catalog['product'].id))
    db.session.commit()
    headers = login(client, 'cust@example.com')

    assert client.post('/api/account/delete', json={'confirm': 'nope'}, headers=headers).status_code == 400
    r = client.post('/api/account/delete', json={'confirm': 'delete'}, headers=headers)
    assert r.status_code == 200, r.get_json()

    u = db.session.get(User, uid)
    assert u.name == 'Deleted customer' and u.phone is None and not u.is_active
    assert 'cust@example.com' not in u.email
    assert Address.query.filter_by(user_id=uid).count() == 0
    assert Notification.query.filter_by(user_id=uid).count() == 0
    assert WishlistItem.query.filter_by(user_id=uid).count() == 0
    assert Order.query.filter_by(user_id=uid).count() == 1          # tax record kept
    # The old session is dead and the old password no longer works.
    assert client.get('/api/auth/me', headers=headers).status_code == 401
    assert client.post('/api/auth/login', json={'email': 'cust@example.com',
                                                'password': 'Passw0rd!x'}).status_code != 200
    # The email is free to sign up again.
    assert User.query.filter_by(email='cust@example.com').first() is None


def test_delete_waits_for_open_orders(client, app, catalog):
    user = make_user()
    _order(user, 'printing', 'PH-3')
    r = client.post('/api/account/delete', json={'confirm': 'DELETE'},
                    headers=login(client, 'cust@example.com'))
    assert r.status_code == 409
    assert r.get_json()['open_orders'] == ['PH-3']
    assert db.session.get(User, user.id).is_active


def test_admin_cannot_delete_itself(client, app):
    make_user(email='admin@example.com', role='admin')
    r = client.post('/api/account/delete', json={'confirm': 'DELETE'},
                    headers=login(client, 'admin@example.com', admin=True))
    assert r.status_code == 403


def test_purge_removes_only_expired_data(app, catalog):
    user = make_user()
    now = datetime.utcnow()
    old, new = now - timedelta(days=800), now - timedelta(days=1)
    db.session.add_all([
        AuthToken(user_id=user.id, purpose='reset_password', token_hash='old', expires_at=now - timedelta(days=31)),
        AuthToken(user_id=user.id, purpose='reset_password', token_hash='new', expires_at=now + timedelta(hours=1)),
        Notification(user_id=user.id, title='old', message='m', created_at=old),
        Notification(user_id=user.id, title='new', message='m', created_at=new),
        Enquiry(full_name='A', phone='1', email='a@x.in', message='old', created_at=old),
        Enquiry(full_name='B', phone='2', email='b@x.in', message='new', created_at=new),
    ])
    for when in (old, new):
        db.session.add(CartItem(user_id=user.id, product_id=catalog['product'].id, colour='Black',
                                sizes={'M': 1}, base_price=399, total=399,
                                created_at=when, updated_at=when))
    db.session.commit()

    counts = purge_old_data()
    assert counts == {'auth_tokens': 1, 'cart_items': 1, 'notifications': 1, 'enquiries': 1}
    assert AuthToken.query.count() == CartItem.query.count() == Notification.query.count() == Enquiry.query.count() == 1


def test_cron_endpoint_needs_the_secret(client, app):
    assert client.get('/api/cron/cleanup').status_code == 401          # no secret configured
    app.config['CRON_SECRET'] = 's3cret-value'
    assert client.get('/api/cron/cleanup', headers={'Authorization': 'Bearer wrong'}).status_code == 401
    r = client.get('/api/cron/cleanup', headers={'Authorization': 'Bearer s3cret-value'})
    assert r.status_code == 200 and 'removed' in r.get_json()


def test_callmebot_alert_has_no_customer_details(app, monkeypatch):
    from app.utils import whatsapp
    from app.services import notify
    sent = []
    monkeypatch.setattr(whatsapp, 'callmebot_keys', lambda: ['key'])
    monkeypatch.setattr(whatsapp, 'get_alert_phones', lambda: ['+919000000001'])
    monkeypatch.setattr(whatsapp, '_send_callmebot', lambda phone, body, key: sent.append(body) or 'callmebot')
    monkeypatch.setattr(notify, 'admin_emails', lambda: [])
    with app.test_request_context():
        notify._admin('admin_new_order', 'New order #PH-9 — ₹479', '<p>html</p>',
                      'New order PH-9\nCustomer: Asha (9876543210)\nDeliver to: 1 Main St, Chennai')
    assert len(sent) == 1
    assert 'PH-9' in sent[0] and '₹479' in sent[0]
    assert 'Asha' not in sent[0] and '9876543210' not in sent[0] and 'Main St' not in sent[0]
