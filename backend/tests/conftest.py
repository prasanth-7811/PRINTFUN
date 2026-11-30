import os
import sys

# Never let tests read the developer's .env (it points at the live database).
os.environ['DATABASE_URL'] = 'sqlite://'
for key in ('RESEND_API_KEY', 'BREVO_API_KEY', 'SMTP_HOST', 'AWS_S3_BUCKET',
            'TWILIO_ACCOUNT_SID', 'WHATSAPP_TOKEN', 'MSG91_AUTH_KEY',
            'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_KEY'):
    os.environ[key] = ''
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest
from app import create_app
from app.extensions import db as _db
from app.models import User, Product, ProductVariant, Setting


@pytest.fixture()
def app():
    app = create_app('testing')
    with app.app_context():
        _db.create_all()
        yield app
        _db.session.remove()
        _db.drop_all()


@pytest.fixture()
def client(app):
    return app.test_client()


def make_user(email='cust@example.com', role='customer', verified=True, password='Passw0rd!x'):
    u = User(name='Test User', email=email, password_hash='!', role=role, email_verified=verified)
    u.set_password(password)
    _db.session.add(u)
    _db.session.commit()
    return u


def login(client, email, password='Passw0rd!x', admin=False):
    path = '/api/auth/admin-login' if admin else '/api/auth/login'
    r = client.post(path, json={'email': email, 'password': password})
    assert r.status_code == 200, r.get_json()
    return {'Authorization': f"Bearer {r.get_json()['token']}"}


@pytest.fixture()
def catalog(app):
    """One round-neck product with an adult variant (₹399) and a kids variant (₹299)."""
    colours = [{'name': 'Black', 'hex': '#000000'}, {'name': 'White', 'hex': '#ffffff'}]
    p = Product(name='Round Neck T-Shirt', slug='round-neck', type='Round Neck',
                base_price=299, colours=colours, sizes=['S', 'M', 'L'], is_active=True)
    _db.session.add(p)
    _db.session.flush()
    adult = ProductVariant(product_id=p.id, name="Men's", slug='mens', audience='adults',
                           price=399, colours=colours, sizes=['S', 'M', 'L'])
    kids = ProductVariant(product_id=p.id, name='Kids', slug='kids', audience='kids',
                          price=299, colours=colours, sizes=['6-7Y', '8-9Y'])
    _db.session.add_all([adult, kids])
    for key, val in [('delivery_base', '80'), ('delivery_kids_round_neck', '80'),
                     ('print_charge_logo_only', '70'), ('print_charge_front_print', '100'),
                     ('print_charge_back_print', '100'), ('print_charge_front_logo_back', '150'),
                     ('print_charge_full_front_back', '200')]:
        _db.session.add(Setting(key=key, value=val, type='int'))
    _db.session.commit()
    return {'product': p, 'adult': adult, 'kids': kids}
