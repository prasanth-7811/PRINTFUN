"""Order alerts: who receives what, on which channel, with which content."""
from unittest import mock

import pytest
from conftest import make_user, login
from test_checkout import ADDRESS, add
from app.utils import whatsapp


@pytest.fixture()
def sent(monkeypatch):
    """Capture every email and WhatsApp message instead of delivering it."""
    out = {'email': [], 'wa_customer': [], 'wa_admin': []}
    monkeypatch.setattr('app.services.notify.send_email',
                        lambda to, subject, html, text=None: out['email'].append((to, subject, text)) or 'test')
    monkeypatch.setattr('app.utils.whatsapp.send_customer',
                        lambda phone, body, key, params: out['wa_customer'].append((phone, body, key, params)) or 'test')
    monkeypatch.setattr('app.utils.whatsapp.send_admin',
                        lambda body, key='ADMIN_ALERT', params=None, short=None: out['wa_admin'].append((body, key, params)) or ['test'])
    monkeypatch.setenv('ADMIN_NOTIFY_EMAIL', 'owner@example.com, staff@example.com')
    return out


@pytest.fixture()
def order_and_admin(client, catalog):
    make_user('c@example.com')
    hc = login(client, 'c@example.com')
    add(client, hc, catalog['adult'], {'M': 2})
    make_user('admin@example.com', role='admin')
    ha = login(client, 'admin@example.com', admin=True)
    return hc, ha


def place(client, hc):
    r = client.post('/api/orders', headers=hc, json={'address': ADDRESS})
    assert r.status_code == 201
    return r.get_json()


def test_new_order_alerts_admin_and_customer(client, order_and_admin, sent):
    hc, _ = order_and_admin
    o = place(client, hc)
    to = [e[0] for e in sent['email']]
    assert 'asha@example.com' in to                                       # customer email
    assert 'owner@example.com' in to and 'staff@example.com' in to        # every admin email
    admin_mail = next(e for e in sent['email'] if e[0] == 'owner@example.com')
    assert o['order_number'] in admin_mail[1]
    # admin WhatsApp: full order details + template params
    body, key, params = sent['wa_admin'][0]
    assert key == 'ADMIN_NEW_ORDER' and o['order_number'] in body and '9876543210' in body
    assert 'Chennai' in body and f'/admin/orders/{o["id"]}' in body
    assert params[0] == o['order_number'] and len(params) == 6
    # customer WhatsApp
    phone, body, key, params = sent['wa_customer'][0]
    assert phone == '9876543210' and key == 'ORDER_PLACED' and params[0] == 'Asha'
    assert f'/orders/{o["id"]}' in params[3]


@pytest.mark.parametrize('status,words', [
    ('confirmed', 'confirmed'), ('printing', 'being printed'), ('packed', 'packed'),
    ('shipped', 'shipped'), ('delivered', 'delivered'), ('cancelled', 'cancelled'),
])
def test_every_status_update_reaches_the_customer(client, order_and_admin, sent, status, words):
    hc, ha = order_and_admin
    o = place(client, hc)
    for k in sent:
        sent[k].clear()
    body = {'status': status}
    if status == 'shipped':
        body.update(courier='DTDC', tracking_id='D123456789')
    r = client.put(f'/api/orders/admin/{o["id"]}/status', headers=ha, json=body)
    assert r.status_code == 200
    mail = [e for e in sent['email'] if e[0] == 'asha@example.com']
    assert len(mail) == 1 and words in mail[0][2].lower()
    assert len(sent['wa_customer']) == 1
    phone, text, key, params = sent['wa_customer'][0]
    assert key == 'ORDER_UPDATE' and words in text.lower() and params[1] == o['order_number']
    if status == 'shipped':
        assert 'DTDC' in text and 'D123456789' in text
    # the admin made this change: no echo to the admin
    assert sent['wa_admin'] == [] and not [e for e in sent['email'] if e[0] == 'owner@example.com']


def test_resaving_same_status_does_not_spam_customer(client, order_and_admin, sent):
    hc, ha = order_and_admin
    o = place(client, hc)
    client.put(f'/api/orders/admin/{o["id"]}/status', headers=ha, json={'status': 'confirmed'})
    for k in sent:
        sent[k].clear()
    client.put(f'/api/orders/admin/{o["id"]}/status', headers=ha, json={'status': 'confirmed', 'admin_notes': 'internal'})
    assert sent['wa_customer'] == [] and sent['email'] == []
    # ...but a note for the customer is sent
    client.put(f'/api/orders/admin/{o["id"]}/status', headers=ha, json={'status': 'confirmed', 'note': 'Printing tomorrow'})
    assert len(sent['wa_customer']) == 1 and 'Printing tomorrow' in sent['wa_customer'][0][1]


def test_customer_cancel_alerts_admin(client, order_and_admin, sent):
    hc, _ = order_and_admin
    o = place(client, hc)
    for k in sent:
        sent[k].clear()
    r = client.post(f'/api/orders/{o["id"]}/cancel', headers=hc, json={'reason': 'Wrong size'})
    assert r.status_code == 200
    assert any('cancelled' in b.lower() and 'Wrong size' in b for b, _k, _p in sent['wa_admin'])
    assert any(e[0] == 'owner@example.com' for e in sent['email'])
    assert any(e[0] == 'asha@example.com' for e in sent['email'])


def test_offline_payment_notifies_once(client, order_and_admin, sent):
    hc, ha = order_and_admin
    o = place(client, hc)
    for k in sent:
        sent[k].clear()
    for _ in range(2):
        client.put(f'/api/orders/admin/{o["id"]}/payment', headers=ha, json={'payment_status': 'paid', 'reference': 'UPI-1'})
    assert len(sent['wa_customer']) == 1 and 'payment' in sent['wa_customer'][0][1].lower()


def test_notification_failure_never_blocks_status_update(client, order_and_admin, monkeypatch):
    hc, ha = order_and_admin
    o = place(client, hc)
    monkeypatch.setattr('app.services.notify.send_email', mock.Mock(side_effect=RuntimeError('down')))
    monkeypatch.setattr('app.utils.whatsapp.send_customer', mock.Mock(side_effect=RuntimeError('down')))
    r = client.put(f'/api/orders/admin/{o["id"]}/status', headers=ha, json={'status': 'packed'})
    assert r.status_code == 200 and r.get_json()['status'] == 'packed'


@pytest.mark.parametrize('raw,e164', [
    ('9876543210', '+919876543210'), ('+91 98765 43210', '+919876543210'),
    ('09876543210', '+919876543210'), ('919876543210', '+919876543210'),
    ('whatsapp:+14155238886', '+14155238886'), ('', None),
])
def test_phone_normalised_for_whatsapp(raw, e164):
    assert whatsapp.normalise_phone(raw) == e164


def test_meta_template_params_have_no_newlines(monkeypatch):
    monkeypatch.setenv('WHATSAPP_TOKEN', 't'); monkeypatch.setenv('WHATSAPP_PHONE_NUMBER_ID', '1')
    monkeypatch.setenv('WHATSAPP_USE_TEMPLATES', '1')
    captured = {}

    class R:
        status_code = 200
        text = '{}'
    with mock.patch('requests.post', lambda url, json, timeout, headers: captured.update(url=url, json=json) or R()):
        assert whatsapp.send_whatsapp('9876543210', 'x', 'ORDER_UPDATE',
                                      ['Asha', 'PH-1', 'Shipped', 'Line one\nLine   two', 'https://x']) == 'meta-template'
    assert captured['json']['to'] == '919876543210'
    t = captured['json']['template']
    assert t['name'] == 'order_update'
    texts = [p['text'] for p in t['components'][0]['parameters']]
    assert texts[3] == 'Line one Line two' and all('\n' not in x for x in texts)


def test_callmebot_used_for_admin_when_set(monkeypatch):
    monkeypatch.setenv('ORDER_ALERT_PHONE', '9600650612,+919999988888')
    monkeypatch.setenv('CALLMEBOT_APIKEY', 'k1,k2')
    calls = []

    class R:
        status_code = 200
        text = 'Message queued'
    with mock.patch('requests.get', lambda url, timeout, params: calls.append(params) or R()):
        out = whatsapp.send_admin('hello')
    assert [c['phone'] for c in calls] == ['+919600650612', '+919999988888']
    assert [c['apikey'] for c in calls] == ['k1', 'k2']
    assert all('callmebot' in o for o in out)


def test_admin_can_check_and_test_alerts(client, order_and_admin, sent):
    _, ha = order_and_admin
    r = client.get('/api/admin/notifications/status', headers=ha)
    assert r.status_code == 200
    data = r.get_json()
    assert data['email']['admin_emails'] == ['owner@example.com', 'staff@example.com']
    assert 'business_provider' in data['whatsapp']
    assert all('TOKEN' not in str(v) for v in data['whatsapp'].values())
    r = client.post('/api/admin/notifications/test', headers=ha)
    assert r.status_code == 200 and len(r.get_json()['email']) == 2 and sent['wa_admin']
    hc = login(client, 'c@example.com')
    assert client.post('/api/admin/notifications/test', headers=hc).status_code in (401, 403)
