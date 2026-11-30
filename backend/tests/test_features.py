import base64
import io

import pytest
from PIL import Image
from app.extensions import db
from app.models import Inventory, Order, DesignChangeRequest
from conftest import make_user, login
from test_checkout import add, ADDRESS


def png_data_url(size=(4, 4)):
    buf = io.BytesIO()
    Image.new('RGB', size, 'red').save(buf, 'PNG')
    return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()


@pytest.fixture()
def customer(client, catalog):
    make_user('c@example.com')
    return login(client, 'c@example.com')


@pytest.fixture()
def admin(client):
    make_user('admin@example.com', role='admin')
    return login(client, 'admin@example.com', admin=True)


def stock_row(catalog, size='M', stock=3):
    row = Inventory(product_id=catalog['product'].id, variant_id=catalog['adult'].id,
                    colour='Black', size=size, stock=stock)
    db.session.add(row)
    db.session.commit()
    return row


def test_stock_reserved_on_order_and_released_on_cancel(client, catalog, customer):
    row = stock_row(catalog, stock=3)
    add(client, customer, catalog['adult'], {'M': 2})
    order = client.post('/api/orders', headers=customer, json={'address': ADDRESS}).get_json()
    assert db.session.get(Inventory, row.id).stock == 1
    r = client.post(f"/api/orders/{order['id']}/cancel", headers=customer, json={'reason': 'x'})
    assert r.status_code == 200
    assert db.session.get(Inventory, row.id).stock == 3


def test_out_of_stock_blocks_order_without_side_effects(client, catalog, customer):
    row = stock_row(catalog, stock=1)
    add(client, customer, catalog['adult'], {'M': 2})
    r = client.post('/api/orders', headers=customer, json={'address': ADDRESS})
    assert r.status_code == 409 and r.get_json()['out_of_stock'] is True
    assert 'Only 1 left' in r.get_json()['message']
    assert Order.query.count() == 0
    assert db.session.get(Inventory, row.id).stock == 1


def test_untracked_combination_does_not_block(client, catalog, customer):
    stock_row(catalog, size='S', stock=0)            # M has no row → made to order
    add(client, customer, catalog['adult'], {'M': 5})
    assert client.post('/api/orders', headers=customer, json={'address': ADDRESS}).status_code == 201


def test_admin_cancel_releases_and_cannot_reopen(client, catalog, customer, admin):
    row = stock_row(catalog, stock=5)
    add(client, customer, catalog['adult'], {'M': 2})
    oid = client.post('/api/orders', headers=customer, json={'address': ADDRESS}).get_json()['id']
    client.put(f'/api/orders/admin/{oid}/status', headers=admin, json={'status': 'cancelled'})
    assert db.session.get(Inventory, row.id).stock == 5
    r = client.put(f'/api/orders/admin/{oid}/status', headers=admin, json={'status': 'printing'})
    assert r.status_code == 400


def test_variant_exposes_stock_map(client, catalog):
    stock_row(catalog, stock=7)
    p = client.get(f"/api/products/{catalog['product'].id}").get_json()
    adult = next(v for v in p['variants'] if v['audience'] == 'adults')
    assert adult['stock'] == {'Black': {'M': 7}}


def test_previews_saved_with_cart_and_order(client, catalog, customer):
    url = png_data_url()
    item = add(client, customer, catalog['adult'], {'M': 1}, front_preview=url).get_json()
    assert item['front_preview'] == url
    order = client.post('/api/orders', headers=customer, json={'address': ADDRESS}).get_json()
    assert order['items'][0]['front_preview'] == url


@pytest.mark.parametrize('bad', ['https://evil.example/x.png', 'data:image/svg+xml;base64,PHN2Zz4=',
                                 'data:image/png;base64,bm90IGFuIGltYWdl', 'javascript:alert(1)'])
def test_previews_reject_untrusted_images(client, catalog, customer, bad):
    assert add(client, customer, catalog['adult'], {'M': 1}, front_preview=bad).status_code == 400


def test_design_change_request_flow(client, catalog, customer, admin):
    add(client, customer, catalog['adult'], {'M': 1})
    order = client.post('/api/orders', headers=customer, json={'address': ADDRESS}).get_json()
    item_id = order['items'][0]['id']
    r = client.post(f"/api/orders/{order['id']}/design-requests", headers=customer, json={
        'message': 'Please use this sharper logo', 'order_item_id': item_id,
        'side': 'front', 'new_artwork': png_data_url()})
    assert r.status_code == 201
    body = r.get_json()
    assert body['status'] == 'design_review' and body['design_requests'][0]['status'] == 'open'
    req_id = body['design_requests'][0]['id']
    r = client.put(f'/api/orders/admin/design-requests/{req_id}', headers=admin,
                   json={'status': 'applied', 'response': 'Updated, thanks'})
    assert r.status_code == 200
    item = r.get_json()['items'][0]
    assert 'change-' in item['front_design']
    assert client.put(f'/api/orders/admin/design-requests/{req_id}', headers=admin,
                      json={'status': 'declined'}).status_code == 409


def test_design_change_blocked_after_production(client, catalog, customer, admin):
    add(client, customer, catalog['adult'], {'M': 1})
    oid = client.post('/api/orders', headers=customer, json={'address': ADDRESS}).get_json()['id']
    client.put(f'/api/orders/admin/{oid}/status', headers=admin, json={'status': 'printing'})
    r = client.post(f'/api/orders/{oid}/design-requests', headers=customer, json={'message': 'change it please'})
    assert r.status_code == 400


def test_other_customer_cannot_request_change(client, catalog, customer):
    add(client, customer, catalog['adult'], {'M': 1})
    oid = client.post('/api/orders', headers=customer, json={'address': ADDRESS}).get_json()['id']
    make_user('x@example.com')
    h2 = login(client, 'x@example.com')
    assert client.post(f'/api/orders/{oid}/design-requests', headers=h2,
                       json={'message': 'hijack attempt'}).status_code == 404


def test_coupon_admin_validation(client, admin):
    assert client.post('/api/coupons', headers=admin, json={'code': 'BIG', 'type': 'percentage', 'value': 150}).status_code == 400
    assert client.post('/api/coupons', headers=admin, json={'code': 'NEG', 'type': 'flat', 'value': -5}).status_code == 400
    r = client.post('/api/coupons', headers=admin, json={'code': 'diwali', 'type': 'flat', 'value': 50,
                                                         'max_uses': 10, 'expiry': '2027-01-01'})
    assert r.status_code == 201 and r.get_json()['code'] == 'DIWALI'
    assert client.post('/api/coupons', headers=admin, json={'code': 'DIWALI', 'type': 'flat', 'value': 5}).status_code == 409
    cid = r.get_json()['id']
    r = client.put(f'/api/coupons/{cid}', headers=admin, json={'is_active': False, 'value': 75})
    assert r.get_json()['is_active'] is False and r.get_json()['value'] == 75
    assert client.get('/api/coupons', headers=admin).status_code == 200


def test_integrations_endpoint_never_leaks_secrets(app, client, admin):
    app.config.update(RAZORPAY_KEY_ID='rzp_test_x', RAZORPAY_KEY_SECRET='topsecret')
    r = client.get('/api/admin/integrations', headers=admin)
    assert r.status_code == 200 and 'topsecret' not in r.get_data(as_text=True)
    assert r.get_json()['payments']['enabled'] is True


def test_init_db_adds_missing_columns(app):
    from sqlalchemy import text, inspect
    from app.cli import add_missing_columns
    with db.engine.begin() as conn:
        conn.execute(text('ALTER TABLE cart_items DROP COLUMN front_preview'))
    added = add_missing_columns()
    assert 'cart_items.front_preview' in added
    assert 'front_preview' in {c['name'] for c in inspect(db.engine).get_columns('cart_items')}
    assert add_missing_columns() == []          # idempotent


def test_settings_whitelist_and_validation(client, admin, catalog):
    assert client.put('/api/admin/settings', headers=admin, json={'price_hoodie': 1}).status_code == 400
    assert client.put('/api/admin/settings', headers=admin, json={'gst_percent': 40}).status_code == 400
    assert client.put('/api/admin/settings', headers=admin, json={'delivery_base': -5}).status_code == 400
    assert client.put('/api/admin/settings', headers=admin, json={'instagram_url': 'javascript:x'}).status_code == 400
    r = client.put('/api/admin/settings', headers=admin, json={'delivery_base': 95, 'gst_percent': 5, 'store_name': 'PRINTHEAVEN'})
    assert r.status_code == 200
    s = client.get('/api/admin/settings').get_json()
    assert s['delivery_base'] == 95 and s['gst_percent'] == 5.0


def test_settings_write_requires_admin(client, catalog):
    make_user('c2@example.com')
    h = login(client, 'c2@example.com')
    assert client.put('/api/admin/settings', headers=h, json={'delivery_base': 0}).status_code == 403
    assert client.put('/api/admin/settings', json={'delivery_base': 0}).status_code == 401


def test_product_list_uses_constant_queries_and_caches(client, catalog, app):
    from sqlalchemy import event
    from app.extensions import db
    from app.models import Product, ProductVariant
    for i in range(5):     # more products must not mean more queries
        p = Product(name=f'P{i}', slug=f'p{i}', type='Round Neck', base_price=399, is_active=True)
        db.session.add(p); db.session.flush()
        db.session.add(ProductVariant(product_id=p.id, name='V', slug='v', audience='adults', price=399,
                                      colours=[{'name': 'Black', 'hex': '#000'}], sizes=['M']))
    db.session.commit()
    count = {'n': 0}
    def before(*a, **k): count['n'] += 1
    with app.app_context():
        event.listen(db.engine, 'before_cursor_execute', before)
        r = client.get('/api/products?per_page=50')
        event.remove(db.engine, 'before_cursor_execute', before)
    assert r.status_code == 200 and len(r.get_json()['items']) == 6
    assert count['n'] <= 4, count['n']
    assert 's-maxage' in r.headers['Cache-Control']
    assert 'adults' in [v['audience'] for v in r.get_json()['items'][0]['variants']]
    # admin view (include_inactive) is never cached
    assert 's-maxage' not in client.get('/api/products?include_inactive=1').headers.get('Cache-Control', '')


def test_settings_cache_only_for_anonymous(client, admin):
    assert 's-maxage' in client.get('/api/admin/settings').headers['Cache-Control']
    assert client.get('/api/admin/settings', headers=admin).headers['Cache-Control'] == 'no-store'
