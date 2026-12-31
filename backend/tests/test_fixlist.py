"""Website fix list (29 Dec 2026): guest cart pricing, size chart setting, sitemap."""
from app.extensions import db
from app.models import CartItem, Setting
from conftest import login, make_user


def test_guest_quote_prices_like_the_account_cart(client, app, catalog):
    adult = catalog['adult']
    line = {'key': 'g1', 'product_id': catalog['product'].id, 'variant_id': adult.id,
            'colour': 'Black', 'sizes': {'M': 2}, 'print_option_id': 'front_print'}
    r = client.post('/api/cart/guest-quote', json={'lines': [line]})
    assert r.status_code == 200, r.get_json()
    q = r.get_json()
    assert q['errors'] == []
    assert q['lines'][0]['key'] == 'g1'
    assert q['subtotal'] == (399 + 100) * 2          # garment + front print, 2 pieces

    # Same line in a signed-in cart gives the same subtotal.
    make_user()
    headers = login(client, 'cust@example.com')
    client.post('/api/cart', json={**line, 'colour_hex': '#000000'}, headers=headers)
    signed = client.post('/api/cart/quote', json={}, headers=headers).get_json()
    assert signed['subtotal'] == q['subtotal'] and signed['total'] == q['total']
    assert CartItem.query.count() == 1               # the guest quote stored nothing


def test_guest_quote_reports_bad_lines_and_limits(client, app, catalog):
    r = client.post('/api/cart/guest-quote', json={'lines': [
        {'key': 'bad', 'product_id': 'nope', 'colour': 'Black', 'sizes': {'M': 1}},
        {'key': 'kids', 'product_id': catalog['product'].id, 'variant_id': catalog['kids'].id,
         'colour': 'Black', 'sizes': {'6-7Y': 1}},
    ]})
    q = r.get_json()
    assert [e['key'] for e in q['errors']] == ['bad']
    assert [l['key'] for l in q['lines']] == ['kids']
    assert client.post('/api/cart/guest-quote', json={'lines': [{}] * 31}).status_code == 400
    assert client.post('/api/cart/guest-quote', json={}).status_code == 400


def test_size_chart_setting_is_validated_and_public(client, app):
    make_user(email='admin@example.com', role='admin')
    h = login(client, 'admin@example.com', admin=True)
    bad = client.put('/api/admin/settings', json={'size_chart': 'Round Neck, Grownups, M, 52, 71'}, headers=h)
    assert bad.status_code == 400 and 'Adults or Kids' in bad.get_json()['message']
    ok = client.put('/api/admin/settings', json={'size_chart': ' round neck , adults, M, 52, 71\n\nPolo, KIDS, 8-9Y, 38.5, 50'}, headers=h)
    assert ok.status_code == 200, ok.get_json()
    assert Setting.query.filter_by(key='size_chart').first().value == 'round neck, Adults, M, 52, 71\nPolo, Kids, 8-9Y, 38.5, 50'
    assert 'size_chart' in client.get('/api/admin/settings').get_json()      # visible to shoppers


def test_sitemap_leaves_out_the_design_library(client, app, catalog):
    xml = client.get('/sitemap.xml').get_data(as_text=True)
    assert '/design-library' not in xml and '/shop' in xml
