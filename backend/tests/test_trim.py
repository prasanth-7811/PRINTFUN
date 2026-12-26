"""Contrast collar / cuff colour saved per variant colour."""
from tests.conftest import make_user, login


def test_variant_colour_trim_saved_and_validated(client, catalog):
    make_user('admin@example.com', role='admin')
    h = login(client, 'admin@example.com', admin=True)
    v = catalog['adult']
    r = client.put(f'/api/products/variants/{v.id}', headers=h, json={'colours': [
        {'name': 'Black', 'hex': '#000000', 'image': '/products/black.png', 'trim': '#A3E635'},
        {'name': 'White', 'hex': '#ffffff', 'trim': 'red; background:url(x)'},
        {'hex': '#123456'},
    ]})
    assert r.status_code == 200, r.get_json()
    colours = {c['name']: c for c in r.get_json()['colours']}
    assert colours['Black']['trim'] == '#a3e635'
    assert colours['Black']['image'] == '/products/black.png'
    assert 'trim' not in colours['White']
    assert set(colours) == {'Black', 'White'}
    # price and other fields still update through the shared helper
    r = client.put(f'/api/products/variants/{v.id}', headers=h, json={'price': 449})
    assert r.get_json()['price'] == 449
    assert {c['name']: c.get('trim') for c in r.get_json()['colours']}['Black'] == '#a3e635'


def test_customer_cannot_edit_variant(client, catalog):
    make_user('c@example.com')
    h = login(client, 'c@example.com')
    r = client.put(f"/api/products/variants/{catalog['adult'].id}", headers=h, json={'colours': []})
    assert r.status_code in (401, 403)
