import hashlib
import hmac
import json
from datetime import datetime, timedelta
from unittest import mock

import pytest
from app.extensions import db
from app.models import Setting, Coupon, Order, CartItem, Payment
from conftest import make_user, login

ADDRESS = {'full_name': 'Asha K', 'phone': '9876543210', 'email': 'asha@example.com',
           'line1': '12 Main Rd', 'area': 'T Nagar', 'city': 'Chennai',
           'state': 'Tamil Nadu', 'pincode': '600017'}


def add(client, h, variant, sizes, option='front_print', **extra):
    body = {'product_id': variant.product_id, 'variant_id': variant.id, 'colour': 'Black',
            'sizes': sizes, 'print_option_id': option, **extra}
    return client.post('/api/cart', headers=h, json=body)


@pytest.fixture()
def customer(client, catalog):
    make_user('c@example.com')
    return login(client, 'c@example.com')


def test_cart_ignores_client_prices(client, catalog, customer):
    r = add(client, customer, catalog['adult'], {'M': 2}, 'front_print',
            delivery_cost=0, front_print_cost=0, base_price=1, total=1)
    assert r.status_code == 201
    item = r.get_json()
    assert item['base_price'] == 399
    assert item['front_print_cost'] == 100
    assert item['delivery_cost'] == 80
    assert item['total'] == (399 + 100) * 2        # goods only, courier separate


def test_quote_breakdown_and_courier_counted_once(client, catalog, customer):
    add(client, customer, catalog['adult'], {'M': 2, 'L': 1}, 'full_front_back')
    q = client.get('/api/cart/quote', headers=customer).get_json()
    assert q['subtotal'] == (399 + 200) * 3
    assert q['courier'] == 80
    assert q['gst'] == 0
    assert q['total'] == q['subtotal'] + q['courier']


def test_admin_print_charge_and_gst_settings_apply(client, catalog, customer):
    Setting.query.filter_by(key='print_charge_front_print').first().value = '120'
    db.session.add(Setting(key='gst_percent', value='5', type='float'))
    db.session.commit()
    add(client, customer, catalog['adult'], {'S': 1}, 'front_print')
    q = client.get('/api/cart/quote', headers=customer).get_json()
    assert q['subtotal'] == 399 + 120
    assert q['gst'] == round((519 + 80) * 0.05, 2)
    assert q['total'] == round(519 + 80 + q['gst'], 2)


def test_front_logo_back_split_sums_to_setting(client, catalog, customer):
    item = add(client, customer, catalog['adult'], {'S': 1}, 'front_logo_back').get_json()
    assert item['front_print_cost'] + item['back_print_cost'] == 150


def test_kids_round_neck_price(client, catalog, customer):
    item = add(client, customer, catalog['kids'], {'6-7Y': 1}, 'logo_only').get_json()
    assert item['base_price'] == 299 and item['front_print_cost'] == 70 and item['delivery_cost'] == 80


@pytest.mark.parametrize('sizes', [{'M': -1}, {'XXXL': 1}, {}, {'M': 'abc'}, {'M': 0}])
def test_cart_rejects_bad_sizes(client, catalog, customer, sizes):
    assert add(client, customer, catalog['adult'], sizes).status_code == 400


def test_cart_rejects_unconfigured_variant_and_colour(client, catalog, customer):
    catalog['kids'].price = None
    db.session.commit()
    assert add(client, customer, catalog['kids'], {'6-7Y': 1}).status_code == 400
    r = client.post('/api/cart', headers=customer, json={
        'product_id': catalog['product'].id, 'variant_id': catalog['adult'].id,
        'colour': 'Purple', 'sizes': {'M': 1}})
    assert r.status_code == 400


def test_order_is_server_priced_and_pending(client, catalog, customer):
    add(client, customer, catalog['adult'], {'M': 2}, 'front_print')
    r = client.post('/api/orders', headers=customer,
                    json={'address': ADDRESS, 'discount': 5000, 'total': 1})
    assert r.status_code == 201, r.get_json()
    order = r.get_json()
    assert order['payment_status'] == 'pending'
    assert order['discount'] == 0
    assert order['total'] == (399 + 100) * 2 + 80
    assert order['payment_required'] is False     # gateway not configured in tests
    assert CartItem.query.count() == 0
    # A second click finds an empty cart instead of creating a duplicate order.
    assert client.post('/api/orders', headers=customer, json={'address': ADDRESS}).status_code == 400
    assert Order.query.count() == 1


def test_order_requires_verified_email(client, catalog):
    make_user('u@example.com', verified=False)
    h = login(client, 'u@example.com')
    add(client, h, catalog['adult'], {'M': 1})
    r = client.post('/api/orders', headers=h, json={'address': ADDRESS})
    assert r.status_code == 403


def test_order_validates_address(client, catalog, customer):
    add(client, customer, catalog['adult'], {'M': 1})
    bad = {**ADDRESS, 'pincode': '12'}
    assert client.post('/api/orders', headers=customer, json={'address': bad}).status_code == 400


def test_coupon_applied_server_side_and_counted(client, catalog, customer):
    db.session.add(Coupon(code='SAVE10', type='percentage', value=10, min_order=0, is_active=True))
    db.session.add(Coupon(code='OLD', type='flat', value=50, min_order=0, is_active=True,
                          expiry=datetime.utcnow() - timedelta(days=1)))
    db.session.commit()
    add(client, customer, catalog['adult'], {'M': 2}, 'front_print')
    r = client.post('/api/coupons/validate', headers=customer, json={'code': 'save10'})
    assert r.status_code == 200 and r.get_json()['discount'] == 99.8
    assert client.post('/api/coupons/validate', headers=customer, json={'code': 'OLD'}).status_code == 400
    order = client.post('/api/orders', headers=customer,
                        json={'address': ADDRESS, 'coupon_code': 'SAVE10'}).get_json()
    assert order['discount'] == 99.8
    assert order['total'] == round(998 - 99.8 + 80, 2)
    assert Coupon.query.filter_by(code='SAVE10').first().used_count == 1


def test_order_number_format(client, catalog, customer):
    add(client, customer, catalog['adult'], {'M': 1})
    num = client.post('/api/orders', headers=customer, json={'address': ADDRESS}).get_json()['order_number']
    assert num.startswith('PH-') and len(num) == len('PH-20261130-ABCDEF')


def test_admin_status_includes_design_rejected(client, catalog, customer):
    add(client, customer, catalog['adult'], {'M': 1})
    oid = client.post('/api/orders', headers=customer, json={'address': ADDRESS}).get_json()['id']
    make_user('admin@example.com', role='admin')
    ha = login(client, 'admin@example.com', admin=True)
    r = client.put(f'/api/orders/admin/{oid}/status', headers=ha, json={'status': 'design_rejected', 'note': 'Low-res art'})
    assert r.status_code == 200 and r.get_json()['status'] == 'design_rejected'
    r = client.put(f'/api/orders/admin/{oid}/payment', headers=ha, json={'payment_status': 'paid'})
    assert r.status_code == 400           # offline payment needs a reference
    r = client.put(f'/api/orders/admin/{oid}/payment', headers=ha,
                   json={'payment_status': 'paid', 'reference': 'UPI-123'})
    assert r.get_json()['payment_status'] == 'paid'


# ---------------------------------------------------------------- Razorpay --

KEY_ID, KEY_SECRET, HOOK_SECRET = 'rzp_test_abc', 'secret123', 'hooksecret'


@pytest.fixture()
def gateway(app):
    app.config.update(RAZORPAY_KEY_ID=KEY_ID, RAZORPAY_KEY_SECRET=KEY_SECRET,
                      RAZORPAY_WEBHOOK_SECRET=HOOK_SECRET)


def _sig(secret, msg):
    return hmac.new(secret.encode(), msg.encode() if isinstance(msg, str) else msg,
                    hashlib.sha256).hexdigest()


class FakeResp:
    def __init__(self, data, status=200):
        self._data, self.status_code = data, status

    def json(self):
        return self._data


def _place_and_start(client, catalog, customer):
    add(client, customer, catalog['adult'], {'M': 1}, 'front_print')
    order = client.post('/api/orders', headers=customer, json={'address': ADDRESS}).get_json()
    assert order['payment_required'] is True
    with mock.patch('app.services.razorpay.requests.request',
                    return_value=FakeResp({'id': 'order_RP1', 'amount': 57900})):
        r = client.post('/api/payments/razorpay/order', headers=customer, json={'order_id': order['id']})
    assert r.status_code == 200, r.get_json()
    assert r.get_json()['amount'] == 57900 and r.get_json()['mode'] == 'test'
    return order


def test_payment_config_reports_mode(client, gateway):
    cfg = client.get('/api/payments/config').get_json()
    assert cfg['enabled'] is True and cfg['mode'] == 'test' and 'secret' not in json.dumps(cfg)


def test_payment_config_disabled_without_keys(client):
    assert client.get('/api/payments/config').get_json()['enabled'] is False


def test_verified_payment_marks_order_paid(client, catalog, customer, gateway):
    order = _place_and_start(client, catalog, customer)
    captured = {'id': 'pay_1', 'order_id': 'order_RP1', 'status': 'captured', 'amount': 57900, 'method': 'upi'}
    with mock.patch('app.services.razorpay.requests.request', return_value=FakeResp(captured)):
        r = client.post('/api/payments/razorpay/verify', headers=customer, json={
            'razorpay_order_id': 'order_RP1', 'razorpay_payment_id': 'pay_1',
            'razorpay_signature': _sig(KEY_SECRET, 'order_RP1|pay_1')})
    assert r.status_code == 200 and r.get_json()['payment_status'] == 'paid'
    o = db.session.get(Order, order['id'])
    assert o.payment_status == 'paid' and o.payment_id == 'pay_1'
    assert Payment.query.filter_by(provider_payment_id='pay_1').count() == 1


def test_forged_signature_does_not_mark_paid(client, catalog, customer, gateway):
    order = _place_and_start(client, catalog, customer)
    r = client.post('/api/payments/razorpay/verify', headers=customer, json={
        'razorpay_order_id': 'order_RP1', 'razorpay_payment_id': 'pay_1', 'razorpay_signature': 'forged'})
    assert r.status_code == 400
    assert db.session.get(Order, order['id']).payment_status == 'pending'


def test_amount_mismatch_does_not_mark_paid(client, catalog, customer, gateway):
    order = _place_and_start(client, catalog, customer)
    cheap = {'id': 'pay_1', 'order_id': 'order_RP1', 'status': 'captured', 'amount': 100}
    with mock.patch('app.services.razorpay.requests.request', return_value=FakeResp(cheap)):
        r = client.post('/api/payments/razorpay/verify', headers=customer, json={
            'razorpay_order_id': 'order_RP1', 'razorpay_payment_id': 'pay_1',
            'razorpay_signature': _sig(KEY_SECRET, 'order_RP1|pay_1')})
    assert r.status_code == 400
    assert db.session.get(Order, order['id']).payment_status == 'pending'


def test_other_customer_cannot_verify_or_pay(client, catalog, customer, gateway):
    order = _place_and_start(client, catalog, customer)
    make_user('other@example.com')
    h2 = login(client, 'other@example.com')
    assert client.post('/api/payments/razorpay/order', headers=h2, json={'order_id': order['id']}).status_code == 404
    r = client.post('/api/payments/razorpay/verify', headers=h2, json={
        'razorpay_order_id': 'order_RP1', 'razorpay_payment_id': 'pay_1',
        'razorpay_signature': _sig(KEY_SECRET, 'order_RP1|pay_1')})
    assert r.status_code == 404


def test_webhook_requires_signature_and_is_idempotent(client, catalog, customer, gateway):
    order = _place_and_start(client, catalog, customer)
    body = json.dumps({'event': 'payment.captured', 'payload': {'payment': {'entity': {
        'id': 'pay_9', 'order_id': 'order_RP1', 'status': 'captured', 'amount': 57900, 'method': 'card'}}}})
    assert client.post('/api/payments/razorpay/webhook', data=body,
                       headers={'X-Razorpay-Signature': 'bad'}).status_code == 400
    for _ in range(2):
        r = client.post('/api/payments/razorpay/webhook', data=body,
                        headers={'X-Razorpay-Signature': _sig(HOOK_SECRET, body)})
        assert r.status_code == 200
    o = db.session.get(Order, order['id'])
    assert o.payment_status == 'paid'
    assert len([h for h in o.status_history if 'Payment received' in (h.note or '')]) == 1


def test_notification_failure_never_fails_the_order(client, catalog, customer):
    add(client, customer, catalog['adult'], {'M': 1})
    with mock.patch('app.services.notify.send_email', side_effect=RuntimeError('boom')), \
         mock.patch('app.services.notify.whatsapp.send_new_order_alert', side_effect=UnicodeEncodeError('cp1252', '₹', 0, 1, 'x')):
        r = client.post('/api/orders', headers=customer, json={'address': ADDRESS})
    assert r.status_code == 201
    assert Order.query.count() == 1


@pytest.mark.parametrize('phone,ok,stored', [
    ('9876543210', True, '9876543210'), ('+91 98765 43210', True, '9876543210'),
    ('09876543210', True, '9876543210'), ('919876543210', True, '9876543210'),
    ('12345', False, None), ('5876543210', False, None), ('98765432101', False, None),
])
def test_checkout_mobile_number(client, catalog, customer, phone, ok, stored):
    add(client, customer, catalog['adult'], {'M': 1})
    r = client.post('/api/orders', headers=customer, json={'address': {**ADDRESS, 'phone': phone}})
    assert (r.status_code == 201) is ok, r.get_json()
    if ok:
        assert r.get_json()['address']['phone'] == stored
    else:
        assert 'mobile' in r.get_json()['message']
