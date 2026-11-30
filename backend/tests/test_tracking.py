import pytest
from conftest import make_user, login
from test_checkout import add, ADDRESS


@pytest.fixture()
def placed(client, catalog):
    make_user('c@example.com')
    h = login(client, 'c@example.com')
    add(client, h, catalog['adult'], {'M': 1}, 'front_print',
        front_preview='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        front_design='[{"id":"x","type":"image","src":"data:image/png;base64,AAAA"}]')
    order = client.post('/api/orders', headers=h, json={'address': ADDRESS}).get_json()
    make_user('admin@example.com', role='admin')
    return h, login(client, 'admin@example.com', admin=True), order


def test_customer_tracking_is_light_and_live(client, placed):
    h, ha, order = placed
    t = client.get(f"/api/orders/{order['id']}/tracking", headers=h).get_json()
    assert t['status'] == 'placed' and t['is_final'] is False
    assert 'items' not in t and 'data:image' not in str(t)
    client.put(f"/api/orders/admin/{order['id']}/status", headers=ha, json={
        'status': 'shipped', 'courier': 'Delhivery', 'tracking_id': 'AWB123', 'note': 'Dispatched'})
    t2 = client.get(f"/api/orders/{order['id']}/tracking", headers=h).get_json()
    assert t2['status'] == 'shipped' and t2['tracking_url'] == 'https://www.delhivery.com/track/package/AWB123'
    assert t2['status_history'][-1]['note'] == 'Dispatched'


def test_tracking_link_options(client, placed):
    h, ha, order = placed
    client.put(f"/api/orders/admin/{order['id']}/status", headers=ha, json={
        'status': 'shipped', 'courier': 'ST Courier', 'tracking_id': 'https://stcourier.com/track/9'})
    assert client.get(f"/api/orders/{order['id']}/tracking", headers=h).get_json()['tracking_url'] == 'https://stcourier.com/track/9'
    r = client.put(f"/api/orders/admin/{order['id']}/status", headers=ha, json={'status': 'shipped', 'tracking_id': 'http://insecure'})
    assert r.status_code == 400


def test_lists_never_include_artwork_data(client, placed):
    h, ha, order = placed
    mine = client.get('/api/orders', headers=h).get_json()
    assert mine[0]['order_number'] == order['order_number'] and 'data:image' not in str(mine)
    admin = client.get('/api/orders/admin/all', headers=ha).get_json()
    assert admin['latest_id'] == order['id'] and 'data:image' not in str(admin)
    assert admin['items'][0]['address']['full_name'] == ADDRESS['full_name']


def test_other_customer_cannot_track(client, placed):
    _, _, order = placed
    make_user('x@example.com')
    assert client.get(f"/api/orders/{order['id']}/tracking", headers=login(client, 'x@example.com')).status_code == 404


def test_public_track_by_number_and_email(client, placed):
    _, _, order = placed
    ok = client.post('/api/orders/track', json={'order_number': '#' + order['order_number'].lower(), 'email': ADDRESS['email'].upper()})
    assert ok.status_code == 200 and ok.get_json()['status'] == 'placed' and 'total' not in ok.get_json()
    assert client.post('/api/orders/track', json={'order_number': order['order_number'], 'email': 'wrong@example.com'}).status_code == 404
    assert client.post('/api/orders/track', json={'order_number': 'PH-NOPE', 'email': ADDRESS['email']}).status_code == 404


def test_admin_live_feed(client, placed, catalog):
    h, ha, order = placed
    base = client.get('/api/orders/admin/live', headers=ha).get_json()
    assert base['latest_id'] == order['id'] and base['awaiting_action'] == 1
    add(client, h, catalog['adult'], {'L': 1})
    o2 = client.post('/api/orders', headers=h, json={'address': ADDRESS}).get_json()
    feed = client.get(f"/api/orders/admin/live?since={base['latest_id']}", headers=ha).get_json()
    assert [n['id'] for n in feed['new_orders']] == [o2['id']]
    assert client.get('/api/orders/admin/live', headers=h).status_code == 403


def test_order_item_uses_photo_of_bought_colour(client, catalog):
    from app.extensions import db
    catalog['adult'].colours = [{'name': 'Black', 'hex': '#000', 'image': '/products/black.png'},
                                {'name': 'White', 'hex': '#fff', 'image': '/products/white.png'}]
    db.session.commit()
    make_user('c@example.com')
    h = login(client, 'c@example.com')
    client.post('/api/cart', headers=h, json={'product_id': catalog['product'].id, 'variant_id': catalog['adult'].id,
                                              'colour': 'White', 'sizes': {'M': 1}})
    o = client.post('/api/orders', headers=h, json={'address': ADDRESS}).get_json()
    assert o['items'][0]['image'] == '/products/white.png'
    assert client.get('/api/orders', headers=h).get_json()[0]['items'][0]['product']['images'] == ['/products/white.png']
