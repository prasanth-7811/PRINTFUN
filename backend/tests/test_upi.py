"""Direct UPI payments (zero fee): setup, checkout choice, UTR submission, admin verification."""
import pytest
from conftest import make_user, login
from test_checkout import ADDRESS, add
from app.models import Order


@pytest.fixture()
def sent(monkeypatch):
    out = {'email': [], 'wa_customer': [], 'wa_admin': []}
    monkeypatch.setattr('app.services.notify.send_email',
                        lambda to, subject, html, text=None: out['email'].append((to, subject, text)) or 'test')
    monkeypatch.setattr('app.utils.whatsapp.send_customer',
                        lambda phone, body, key, params: out['wa_customer'].append(body) or 'test')
    monkeypatch.setattr('app.utils.whatsapp.send_admin',
                        lambda body, key='ADMIN_ALERT', params=None, short=None: out['wa_admin'].append(body) or ['test'])
    return out


@pytest.fixture()
def setup(client, catalog):
    make_user('admin@example.com', role='admin')
    ha = login(client, 'admin@example.com', admin=True)
    make_user('c@example.com')
    hc = login(client, 'c@example.com')
    add(client, hc, catalog['adult'], {'M': 1})
    return hc, ha


def enable_upi(client, ha, upi_id='printheaven@okaxis'):
    return client.put('/api/admin/settings', headers=ha, json={'upi_id': upi_id, 'upi_payee_name': 'PRINTHEAVEN'})


def upi_order(client, hc):
    r = client.post('/api/orders', headers=hc, json={'address': ADDRESS, 'payment_method': 'upi'})
    assert r.status_code == 201, r.get_json()
    return r.get_json()


def test_upi_off_until_admin_sets_a_valid_id(client, setup):
    hc, ha = setup
    assert client.get('/api/payments/config').get_json()['upi']['enabled'] is False
    assert enable_upi(client, ha, 'not-a-upi-id').status_code == 400
    r = client.post('/api/orders', headers=hc, json={'address': ADDRESS, 'payment_method': 'upi'})
    assert r.status_code == 400 and 'not available' in r.get_json()['message']
    assert enable_upi(client, ha).status_code == 200
    cfg = client.get('/api/payments/config').get_json()['upi']
    assert cfg == {'enabled': True, 'upi_id': 'printheaven@okaxis', 'payee_name': 'PRINTHEAVEN'}
    client.put('/api/admin/settings', headers=ha, json={'upi_enabled': 'false'})
    assert client.get('/api/payments/config').get_json()['upi']['enabled'] is False


def test_upi_order_link_has_exact_amount_and_order_number(client, setup, sent):
    hc, ha = setup
    enable_upi(client, ha)
    o = upi_order(client, hc)
    assert o['payment_method'] == 'upi' and o['payment_status'] == 'pending' and o['payment_required'] is False
    link = o['upi']['link']
    assert link.startswith('upi://pay?pa=printheaven@okaxis&pn=PRINTHEAVEN')
    assert f'&am={float(o["total"]):.2f}&cu=INR' in link and o['order_number'] in link
    d = client.get(f'/api/orders/{o["id"]}/upi', headers=hc).get_json()
    assert d['amount'] == float(o['total']) and d['link'] == link


def test_utr_submit_verify_and_confirm(client, setup, sent):
    hc, ha = setup
    enable_upi(client, ha)
    o = upi_order(client, hc)
    for k in sent:
        sent[k].clear()
    assert client.post(f'/api/orders/{o["id"]}/upi', headers=hc, json={'utr': '12345'}).status_code == 400
    r = client.post(f'/api/orders/{o["id"]}/upi', headers=hc, json={'utr': '4123 4567 8901'})
    assert r.status_code == 200 and r.get_json()['payment_status'] == 'verifying'
    assert r.get_json()['payment_id'] == '412345678901'
    # never 'paid' without the admin
    assert Order.query.get(o['id']).payment_status == 'verifying'
    assert any('412345678901' in b and 'Verify' in b for b in sent['wa_admin'])
    # admin confirms with the UTR -> paid, customer told
    r = client.put(f'/api/orders/admin/{o["id"]}/payment', headers=ha,
                   json={'payment_status': 'paid', 'reference': '412345678901'})
    assert r.get_json()['payment_status'] == 'paid'
    assert any('payment' in b.lower() for b in sent['wa_customer'])
    assert client.post(f'/api/orders/{o["id"]}/upi', headers=hc, json={'utr': '412345678902'}).status_code == 409


def test_admin_rejects_wrong_utr_customer_can_retry(client, setup, sent):
    hc, ha = setup
    enable_upi(client, ha)
    o = upi_order(client, hc)
    client.post(f'/api/orders/{o["id"]}/upi', headers=hc, json={'utr': '412345678901'})
    for k in sent:
        sent[k].clear()
    r = client.put(f'/api/orders/admin/{o["id"]}/payment', headers=ha, json={'payment_status': 'pending'})
    assert r.get_json()['payment_status'] == 'pending' and not r.get_json()['payment_id']
    assert any('could not find' in b for b in sent['wa_customer'])
    r = client.post(f'/api/orders/{o["id"]}/upi', headers=hc, json={'utr': '412345678903'})
    assert r.status_code == 200 and r.get_json()['payment_status'] == 'verifying'


def test_same_utr_cannot_pay_two_orders(client, setup, catalog, sent):
    hc, ha = setup
    enable_upi(client, ha)
    o1 = upi_order(client, hc)
    add(client, hc, catalog['adult'], {'L': 1})
    o2 = upi_order(client, hc)
    assert client.post(f'/api/orders/{o1["id"]}/upi', headers=hc, json={'utr': '412345678901'}).status_code == 200
    r = client.post(f'/api/orders/{o2["id"]}/upi', headers=hc, json={'utr': '412345678901'})
    assert r.status_code == 409


def test_other_customer_cannot_submit_or_view(client, setup, sent):
    hc, ha = setup
    enable_upi(client, ha)
    o = upi_order(client, hc)
    make_user('x@example.com')
    hx = login(client, 'x@example.com')
    assert client.get(f'/api/orders/{o["id"]}/upi', headers=hx).status_code == 404
    assert client.post(f'/api/orders/{o["id"]}/upi', headers=hx, json={'utr': '412345678901'}).status_code == 404


def test_default_method_without_razorpay_is_upi_when_enabled(client, setup, sent):
    hc, ha = setup
    enable_upi(client, ha)
    r = client.post('/api/orders', headers=hc, json={'address': ADDRESS})
    assert r.get_json()['payment_method'] == 'upi'
