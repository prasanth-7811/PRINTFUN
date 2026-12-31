import calendar
from datetime import datetime, timedelta
from flask import Blueprint, jsonify, request
from sqlalchemy import func
from ..extensions import db
from ..models import Order, User, Product, Inventory, Design, Enquiry, Review, Setting
from ..utils.auth import admin_required

admin_bp = Blueprint('admin', __name__)


@admin_bp.route('/dashboard', methods=['GET'])
@admin_required
def dashboard():
    total_orders = Order.query.count()
    total_sales = db.session.query(func.sum(Order.total)).filter(
        Order.payment_status == 'paid').scalar() or 0

    status_counts = {}
    for status in ['placed', 'confirmed', 'design_review', 'design_approved',
                   'printing', 'quality_check', 'packed', 'shipped',
                   'out_for_delivery', 'delivered', 'cancelled']:
        status_counts[status] = Order.query.filter_by(status=status).count()

    customers = User.query.filter_by(role='customer').count()
    products_count = Product.query.count()
    designs_count = Design.query.count()
    low_stock = Inventory.query.filter(Inventory.stock > 0, Inventory.stock <= 5).count()
    out_of_stock = Inventory.query.filter_by(stock=0).count()

    # 1. Real Recent Orders
    recent_orders_query = Order.query.order_by(Order.created_at.desc()).limit(10).all()
    recent_orders = []
    for o in recent_orders_query:
        addr = o.address_snapshot or {}
        customer_name = addr.get('full_name') or addr.get('name') or (o.user.name if o.user else 'Customer')
        customer_phone = addr.get('phone') or (o.user.phone if o.user else '')
        recent_orders.append({
            'id': o.id,
            'order_number': o.order_number,
            'customer': customer_name,
            'phone': customer_phone,
            'amount': float(o.total or 0),
            'status': o.status,
            'payment_status': o.payment_status,
            'payment_method': o.payment_method,
            'item_count': len(o.items) if o.items else 0,
            'created_at': o.created_at.isoformat() if o.created_at else None,
        })

    # 2. Real Monthly Sales (last 6 calendar months)
    monthly_sales = []
    now = datetime.utcnow()
    for i in range(5, -1, -1):
        target_year = now.year
        target_month = now.month - i
        while target_month <= 0:
            target_month += 12
            target_year -= 1
        month_abbr = calendar.month_abbr[target_month]
        start_date = datetime(target_year, target_month, 1)
        if target_month == 12:
            end_date = datetime(target_year + 1, 1, 1)
        else:
            end_date = datetime(target_year, target_month + 1, 1)

        m_sales = db.session.query(func.sum(Order.total)).filter(
            Order.created_at >= start_date,
            Order.created_at < end_date,
            Order.payment_status == 'paid',
        ).scalar() or 0
        monthly_sales.append({
            'month': month_abbr,
            'sales': float(m_sales),
        })

    # 3. Real Weekly Orders (last 7 days)
    weekly_orders = []
    today = datetime.utcnow().date()
    for i in range(6, -1, -1):
        target_date = today - timedelta(days=i)
        d_start = datetime.combine(target_date, datetime.min.time())
        d_end = datetime.combine(target_date, datetime.max.time())
        d_count = Order.query.filter(
            Order.created_at >= d_start,
            Order.created_at <= d_end,
        ).count()
        weekly_orders.append({
            'day': target_date.strftime('%a'),
            'date': target_date.strftime('%d %b'),
            'orders': d_count,
        })

    return jsonify({
        'total_sales': float(total_sales),
        'total_orders': total_orders,
        'new_orders': status_counts.get('placed', 0),
        'printing': status_counts.get('printing', 0),
        'quality_check': status_counts.get('quality_check', 0),
        'packed': status_counts.get('packed', 0),
        'shipped': status_counts.get('shipped', 0),
        'delivered': status_counts.get('delivered', 0),
        'cancelled': status_counts.get('cancelled', 0),
        'customers': customers,
        'products': products_count,
        'designs': designs_count,
        'low_stock': low_stock,
        'out_of_stock': out_of_stock,
        'recent_orders': recent_orders,
        'monthly_sales': monthly_sales,
        'weekly_orders': weekly_orders,
        'is_live': True,
    })


@admin_bp.route('/customers', methods=['GET'])
@admin_required
def get_customers():
    users = User.query.filter_by(role='customer').order_by(User.created_at.desc()).all()
    result = []
    for u in users:
        orders = Order.query.filter_by(user_id=u.id).all()
        total_spent = sum(float(o.total) for o in orders if o.payment_status == 'paid')
        last_order = max((o.created_at for o in orders), default=None)
        result.append({
            **u.to_dict(),
            'orders': len(orders),
            'total_spent': total_spent,
            'last_order': last_order.isoformat() if last_order else None,
        })
    return jsonify(result)


@admin_bp.route('/inventory', methods=['GET'])
@admin_required
def get_inventory():
    items = Inventory.query.all()
    result = []
    for i in items:
        d = i.to_dict()
        d['product_name'] = i.product.name if i.product else None
        d['product_type'] = i.product.type if i.product else None
        if i.variant:
            d['variant_name'] = i.variant.name
            d['audience'] = i.variant.audience
        result.append(d)
    return jsonify(result)


@admin_bp.route('/inventory', methods=['POST'])
@admin_required
def create_inventory_row():
    data = request.get_json()
    item = Inventory(
        product_id=data['product_id'],
        variant_id=data.get('variant_id'),
        colour=data['colour'],
        size=data['size'],
        stock=data.get('stock', 0),
    )
    db.session.add(item)
    db.session.commit()
    return jsonify(item.to_dict()), 201


@admin_bp.route('/inventory/<int:item_id>', methods=['PUT'])
@admin_required
def update_inventory(item_id):
    item = Inventory.query.get_or_404(item_id)
    data = request.get_json()
    if 'stock' in data:
        item.stock = data['stock']
    db.session.commit()
    return jsonify(item.to_dict())


@admin_bp.route('/designs', methods=['GET'])
@admin_required
def get_designs():
    designs = Design.query.order_by(Design.created_at.desc()).all()
    return jsonify([d.to_dict() for d in designs])


@admin_bp.route('/designs/<int:design_id>', methods=['PUT'])
@admin_required
def update_design(design_id):
    design = Design.query.get_or_404(design_id)
    data = request.get_json()
    for field in ['name', 'category', 'image_url', 'is_trending', 'is_featured', 'is_active']:
        if field in data:
            setattr(design, field, data[field])
    db.session.commit()
    return jsonify(design.to_dict())


@admin_bp.route('/designs/<int:design_id>', methods=['DELETE'])
@admin_required
def delete_design(design_id):
    design = Design.query.get_or_404(design_id)
    design.is_active = False
    db.session.commit()
    return jsonify({'message': 'Design deactivated'})


@admin_bp.route('/designs', methods=['POST'])
@admin_required
def create_design():
    data = request.get_json()
    design = Design(
        name=data['name'],
        category=data.get('category', 'Trending'),
        image_url=data.get('image_url', ''),
        is_trending=data.get('is_trending', False),
        is_featured=data.get('is_featured', False),
        is_active=data.get('is_active', True),
    )
    db.session.add(design)
    db.session.commit()
    return jsonify(design.to_dict()), 201


@admin_bp.route('/coupons', methods=['GET'])
@admin_required
def get_coupons():
    from ..models import Coupon
    coupons = Coupon.query.order_by(Coupon.created_at.desc()).all()
    result = []
    for c in coupons:
        d = c.to_dict()
        d['id'] = c.id
        d['is_active'] = c.is_active
        d['used_count'] = c.used_count
        d['max_uses'] = c.max_uses
        result.append(d)
    return jsonify(result)


@admin_bp.route('/coupons/<int:coupon_id>', methods=['PUT'])
@admin_required
def update_coupon(coupon_id):
    from ..models import Coupon
    from datetime import datetime
    coupon = Coupon.query.get_or_404(coupon_id)
    data = request.get_json()
    for field in ['type', 'value', 'min_order', 'max_uses', 'is_active']:
        if field in data:
            setattr(coupon, field, data[field])
    if data.get('expiry'):
        coupon.expiry = datetime.fromisoformat(data['expiry'])
    db.session.commit()
    d = coupon.to_dict()
    d['id'] = coupon.id
    d['is_active'] = coupon.is_active
    d['used_count'] = coupon.used_count
    d['max_uses'] = coupon.max_uses
    return jsonify(d)


@admin_bp.route('/coupons/<int:coupon_id>', methods=['DELETE'])
@admin_required
def delete_coupon(coupon_id):
    from ..models import Coupon
    coupon = Coupon.query.get_or_404(coupon_id)
    db.session.delete(coupon)
    db.session.commit()
    return jsonify({'message': 'Deleted'})


@admin_bp.route('/reviews', methods=['GET'])
@admin_required
def get_reviews():
    reviews = Review.query.order_by(Review.created_at.desc()).all()
    result = []
    for r in reviews:
        d = r.to_dict(admin=True)
        d['is_approved'] = r.is_approved
        d['product_id'] = r.product_id
        if r.product:
            d['product_name'] = r.product.name
        result.append(d)
    return jsonify(result)


@admin_bp.route('/reviews/<int:review_id>', methods=['PUT'])
@admin_required
def moderate_review(review_id):
    review = Review.query.get_or_404(review_id)
    data = request.get_json()
    if 'is_approved' in data:
        review.is_approved = data['is_approved']
    db.session.commit()
    return jsonify(review.to_dict())


@admin_bp.route('/reviews/<int:review_id>', methods=['DELETE'])
@admin_required
def delete_review(review_id):
    review = Review.query.get_or_404(review_id)
    db.session.delete(review)
    db.session.commit()
    return jsonify({'message': 'Deleted'})


@admin_bp.route('/enquiries', methods=['GET'])
@admin_required
def get_enquiries():
    enquiries = Enquiry.query.order_by(Enquiry.created_at.desc()).all()
    return jsonify([e.to_dict() for e in enquiries])


@admin_bp.after_request
def _cache_public_settings(resp):
    from flask import request as rq
    # The storefront reads prices/charges here; cache briefly at the edge for
    # anonymous reads only (the admin panel sends a token and always gets fresh data).
    if rq.endpoint == 'admin.get_settings' and rq.method == 'GET' and 'Authorization' not in rq.headers             and resp.status_code == 200:
        resp.headers['Cache-Control'] = 'public, max-age=0, s-maxage=15, stale-while-revalidate=45'
        resp.headers['Vary'] = 'Authorization'
    else:
        resp.headers.setdefault('Cache-Control', 'no-store')
    return resp


def _is_admin_request():
    from flask_jwt_extended import verify_jwt_in_request
    from ..utils.auth import get_current_user, ADMIN_ROLE
    try:
        verify_jwt_in_request(optional=True)
        user = get_current_user()
    except Exception:
        return False
    return bool(user and user.role == ADMIN_ROLE and user.is_active)


def _public_setting(key):
    # Shop prices and public contact details only; anything else needs the admin.
    return key in MONEY_SETTINGS or key in TEXT_SETTINGS or key == 'gst_percent' or key.startswith('price_')


@admin_bp.route('/settings', methods=['GET'])
def get_settings():
    admin = _is_admin_request()
    settings = [s for s in Setting.query.all() if admin or _public_setting(s.key)]
    result = {}
    for s in settings:
        if s.type == 'json':
            import json
            try:
                result[s.key] = json.loads(s.value)
            except Exception:
                result[s.key] = s.value
        elif s.type == 'int':
            result[s.key] = int(s.value) if s.value else 0
        elif s.type == 'float':
            result[s.key] = float(s.value) if s.value else 0.0
        elif s.type == 'bool':
            result[s.key] = s.value == 'true'
        else:
            result[s.key] = s.value
    return jsonify(result)


# Only settings that the application actually uses can be written.
MONEY_SETTINGS = ('delivery_base', 'delivery_kids_round_neck', 'print_charge_logo_only',
                  'print_charge_front_print', 'print_charge_back_print',
                  'print_charge_front_logo_back', 'print_charge_full_front_back')
TEXT_SETTINGS = ('store_name', 'store_email', 'store_phone', 'store_address', 'whatsapp_number',
                 'support_email', 'support_phone', 'instagram_url', 'facebook_url', 'youtube_url',
                 'upi_id', 'upi_payee_name', 'upi_enabled', 'size_chart')

SIZE_CHART_AUDIENCES = ('adults', 'kids')


def _clean_size_chart(text):
    """One size per line: product type, adults/kids, size, chest width cm, length cm.

    Example: ``Round Neck, Adults, M, 52, 71``. Returns (clean_text, error).
    """
    out = []
    for n, line in enumerate(text.splitlines(), 1):
        line = line.strip()
        if not line:
            continue
        parts = [p.strip() for p in line.split(',')]
        if len(parts) != 5:
            return None, f'Size chart line {n}: use "Product type, Adults or Kids, Size, Chest cm, Length cm".'
        ptype, audience, size, chest, length = parts
        if audience.lower() not in SIZE_CHART_AUDIENCES:
            return None, f'Size chart line {n}: the second value must be Adults or Kids.'
        try:
            chest_v, length_v = float(chest), float(length)
        except ValueError:
            return None, f'Size chart line {n}: chest and length must be numbers in cm.'
        if not (10 <= chest_v <= 150 and 10 <= length_v <= 150) or not ptype or not size:
            return None, f'Size chart line {n}: check the product type, size and measurements.'
        out.append(f'{ptype}, {audience.capitalize()}, {size}, {chest_v:g}, {length_v:g}')
    return '\n'.join(out), None


@admin_bp.route('/settings', methods=['PUT'])
@admin_required
def update_settings():
    data = request.get_json(silent=True) or {}
    unknown = [k for k in data if k not in MONEY_SETTINGS + TEXT_SETTINGS + ('gst_percent',)]
    if unknown:
        return jsonify({'message': f'Unknown setting(s): {", ".join(sorted(unknown))}'}), 400
    rows = {}
    for key, value in data.items():
        if key in MONEY_SETTINGS or key == 'gst_percent':
            try:
                num = float(value)
            except (TypeError, ValueError):
                return jsonify({'message': f'{key} must be a number.'}), 400
            if num < 0 or num > 100000:
                return jsonify({'message': f'{key} must be between 0 and 100000.'}), 400
            if key == 'gst_percent' and num > 28:
                return jsonify({'message': 'GST percent must be between 0 and 28.'}), 400
            rows[key] = (('%g' % num), 'float' if key == 'gst_percent' or num % 1 else 'int')
        else:
            text = str(value or '').strip()[:6000 if key == 'size_chart' else 500]
            if key == 'size_chart':
                text, error = _clean_size_chart(text)
                if error:
                    return jsonify({'message': error}), 400
            if key.endswith('_url') and text and not text.startswith('https://'):
                return jsonify({'message': f'{key} must start with https://'}), 400
            if key == 'upi_id' and text:
                from ..services.upi import UPI_ID_RE
                if not UPI_ID_RE.match(text):
                    return jsonify({'message': 'Enter a valid UPI ID, e.g. printheaven@okaxis.'}), 400
            if key == 'upi_enabled':
                text = 'false' if text.lower() in ('false', '0', 'no', 'off') else 'true'
            rows[key] = (text, 'string')
    for key, (val, typ) in rows.items():
        setting = Setting.query.filter_by(key=key).first()
        if setting is None:
            db.session.add(Setting(key=key, value=val, type=typ))
        else:
            setting.value, setting.type = val, typ
    db.session.commit()
    return jsonify({'message': 'Settings saved'})


@admin_bp.route('/schema', methods=['GET'])
@admin_required
def get_schema():
    """Returns the database schema — tables, columns, relationships and constraints."""
    return jsonify({
        'database': 'PostgreSQL (Supabase)',
        'tables': {
            'users': {
                'primary_key': 'id',
                'columns': ['id', 'name', 'email', 'phone', 'password_hash', 'role',
                            'is_active', 'avatar', 'email_verified', 'phone_verified',
                            'last_login', 'token_version', 'created_at', 'updated_at'],
                'constraints': ['email UNIQUE', 'email_verified NOT NULL', 'role DEFAULT customer'],
                'relationships': ['has_many orders', 'has_many cart_items', 'has_many addresses',
                                  'has_many reviews', 'has_many auth_tokens'],
            },
            'products': {
                'primary_key': 'id',
                'columns': ['id', 'name', 'slug', 'type', 'description', 'material', 'fit',
                            'base_price', 'images', 'colours', 'sizes', 'rating', 'review_count',
                            'is_featured', 'is_new', 'is_active', 'audiences', 'gsm', 'fabric'],
                'constraints': ['slug UNIQUE', 'base_price NOT NULL'],
                'relationships': ['has_many product_variants', 'has_many inventory', 'has_many reviews'],
            },
            'product_variants': {
                'primary_key': 'id',
                'columns': ['id', 'product_id', 'name', 'slug', 'audience', 'price',
                            'fabric', 'material', 'gsm', 'colours', 'sizes', 'images', 'is_active'],
                'constraints': ['UNIQUE(product_id, slug)', 'audience IN (kids, adults)'],
                'relationships': ['belongs_to product', 'has_many inventory'],
            },
            'inventory': {
                'primary_key': 'id',
                'columns': ['id', 'product_id', 'variant_id', 'colour', 'size', 'stock'],
                'constraints': ['UNIQUE(product_id, colour, size, variant_id)', 'stock >= 0'],
                'relationships': ['belongs_to product', 'belongs_to product_variant'],
            },
            'orders': {
                'primary_key': 'id',
                'columns': ['id', 'order_number', 'user_id', 'status', 'subtotal', 'delivery',
                            'discount', 'total', 'payment_status', 'payment_method',
                            'address_snapshot', 'tracking_id', 'courier', 'created_at'],
                'constraints': ['order_number UNIQUE', 'status DEFAULT placed'],
                'relationships': ['belongs_to user', 'has_many order_items', 'has_many order_status_history'],
            },
            'order_items': {
                'primary_key': 'id',
                'columns': ['id', 'order_id', 'product_id', 'product_snapshot', 'colour',
                            'sizes', 'front_design', 'back_design', 'base_price', 'total'],
                'relationships': ['belongs_to order', 'belongs_to product'],
            },
            'auth_tokens': {
                'primary_key': 'id',
                'columns': ['id', 'user_id', 'purpose', 'token_hash', 'expires_at', 'used_at'],
                'constraints': ['token_hash UNIQUE', 'purpose IN (verify_email, reset_password, verify_phone)'],
                'relationships': ['belongs_to user'],
            },
            'addresses': {
                'primary_key': 'id',
                'columns': ['id', 'user_id', 'full_name', 'phone', 'line1', 'line2',
                            'area', 'city', 'state', 'pincode', 'gst', 'is_default'],
                'relationships': ['belongs_to user'],
            },
            'cart_items': {
                'primary_key': 'id',
                'columns': ['id', 'user_id', 'product_id', 'variant_id', 'colour', 'sizes',
                            'front_design', 'back_design', 'base_price', 'total'],
                'relationships': ['belongs_to user', 'belongs_to product'],
            },
            'reviews': {
                'primary_key': 'id',
                'columns': ['id', 'user_id', 'product_id', 'order_id', 'rating', 'text',
                            'is_verified', 'is_approved', 'created_at'],
                'constraints': ['rating BETWEEN 1 AND 5'],
                'relationships': ['belongs_to user', 'belongs_to product'],
            },
            'coupons': {
                'primary_key': 'id',
                'columns': ['id', 'code', 'type', 'value', 'min_order', 'max_uses',
                            'used_count', 'expiry', 'is_active'],
                'constraints': ['code UNIQUE', 'type IN (percentage, flat)'],
            },
        },
    })


# The former public /setup and /reset endpoints were removed: they were guarded
# only by a key committed to the public repository, and /reset wiped every
# customer and order. Use the server-side CLI instead (see app/cli.py).


@admin_bp.route('/seed', methods=['POST'])
@admin_required
def seed_products():
    from flask import current_app
    # The seed overwrites product fields and creates placeholder stock and
    # coupons, so it must never run against the live catalogue.
    if current_app.config.get('IS_PRODUCTION'):
        return jsonify({'message': 'Seeding is disabled in production. Manage the '
                                   'catalogue from the admin products page.'}), 403
    from ..models import Product, ProductVariant, Inventory, Design, Coupon, Setting
    from datetime import datetime, timedelta

    C = {
        'Royal Blue': '#2563eb', 'Maroon': '#7f1d1d', 'Navy': '#1e3a5f',
        'Olive Green': '#556b2f', 'Black': '#1a1a1a', 'White': '#f5f5f5',
        'Mustard': '#d9a020', 'Orange': '#ea580c', 'Cream': '#f5ead6',
        'Lavender': '#c8b6e2', 'Pastel Pink': '#f3c6d6', 'Pastel Mint': '#bfe8d2',
        'Light Brown': '#b08968', 'Half White': '#eee9e0',
    }

    def colour_item(name, img=None):
        item = {'name': name, 'hex': C.get(name, '#1a1a1a')}
        if img:
            item['image'] = img
        return item

    ADULT_SIZES = ['S', 'M', 'L', 'XL', '2XL']

    CATALOG = [
        {
            'name': 'Round Neck T-Shirt',
            'slug': 'round-neck-t-shirt',
            'type': 'Round Neck',
            'audiences': ['kids', 'adults'],
            'description': 'Everyday round neck tees in combed cotton and poly cotton — the blank canvas for custom prints.',
            'images': [
                '/products/round-neck.png',
                '/products/round-neck-kids.png',
                '/products/round-neck-black.png',
                '/products/round-neck-white.png',
                '/products/round-neck-navy.png',
                '/products/round-neck-royal-blue.png',
                '/products/round-neck-maroon.png',
                '/products/round-neck-olive-green.png',
            ],
            'variants': [
                {
                    'name': "Round Neck — Men's",
                    'slug': 'regular-fit-round-neck',
                    'audience': 'adults',
                    'price': 399,
                    'fabric': '100% RL Combed Cotton',
                    'material': 'Single Jersey',
                    'gsm': 180,
                    'colours': [
                        colour_item('Black', '/products/round-neck-black.png'),
                        colour_item('White', '/products/round-neck-white.png'),
                        colour_item('Navy', '/products/round-neck-navy.png'),
                        colour_item('Royal Blue', '/products/round-neck-royal-blue.png'),
                        colour_item('Maroon', '/products/round-neck-maroon.png'),
                        colour_item('Olive Green', '/products/round-neck-olive-green.png'),
                    ],
                    'sizes': ADULT_SIZES,
                    'images': [
                        '/products/round-neck.png',
                        '/products/round-neck-black.png',
                        '/products/round-neck-white.png',
                        '/products/round-neck-navy.png',
                        '/products/round-neck-royal-blue.png',
                        '/products/round-neck-maroon.png',
                        '/products/round-neck-olive-green.png',
                    ],
                },
                {
                    'name': 'Round Neck — Poly Cotton',
                    'slug': 'round-neck-poly-cotton',
                    'audience': 'adults',
                    'price': 399,
                    'fabric': 'Poly Cotton',
                    'material': 'Poly Cotton Single Jersey',
                    'gsm': 180,
                    'colours': [
                        colour_item('Black', '/products/round-neck-black.png'),
                    ],
                    'sizes': ADULT_SIZES,
                    'images': ['/products/round-neck-black.png'],
                },
                {
                    'name': 'Round Neck — Kids',
                    'slug': 'round-neck-kids',
                    'audience': 'kids',
                    'price': 299,
                    'fabric': '100% Cotton',
                    'material': 'Single Jersey',
                    'gsm': 180,
                    'colours': [
                        colour_item('Black', '/products/round-neck-kids.png'),
                        colour_item('White', '/products/round-neck-kids.png'),
                        colour_item('Navy', '/products/round-neck-kids.png'),
                    ],
                    'sizes': ['XS', 'S', 'M', 'L'],
                    'images': ['/products/round-neck-kids.png'],
                },
            ],
        },
        {
            'name': 'Polo T-Shirt',
            'slug': 'polo-t-shirt',
            'type': 'Polo',
            'audiences': ['kids', 'adults'],
            'description': 'Premium polos in pique, polyester and acid-wash finishes — smart enough for uniforms, comfy enough for daily wear.',
            'images': [
                '/products/polo.png',
                '/products/polo-navy.png',
                '/products/polo-maroon.png',
                '/products/polo-white.png',
                '/products/polo-royal-blue.png',
                '/products/polo-black.png',
                '/products/polo-poly-cotton.png',
                '/products/polo-poly-cotton-black.png',
                '/products/polo-poly-cotton-mustard.png',
                '/products/polo-poly-cotton-navy.png',
                '/products/polo-poly-cotton-orange.png',
                '/products/polo-poly-cotton-white.png',
            ],
            'variants': [
                {
                    'name': "Men's Polo T-Shirt",
                    'slug': 'premium-polo',
                    'audience': 'adults',
                    'price': 499,
                    'fabric': '100% RL Combed Cotton',
                    'material': 'Pique',
                    'gsm': 240,
                    'colours': [
                        colour_item('Navy', '/products/polo-navy.png'),
                        colour_item('Maroon', '/products/polo-maroon.png'),
                        colour_item('White', '/products/polo-white.png'),
                        colour_item('Royal Blue', '/products/polo-royal-blue.png'),
                        colour_item('Black', '/products/polo-black.png'),
                    ],
                    'sizes': ADULT_SIZES,
                    'images': [
                        '/products/polo.png',
                        '/products/polo-navy.png',
                        '/products/polo-maroon.png',
                        '/products/polo-white.png',
                        '/products/polo-royal-blue.png',
                        '/products/polo-black.png',
                    ],
                },
                {
                    'name': 'Poly Cotton Polo T-Shirt',
                    'slug': 'polyester-mars-polo',
                    'audience': 'adults',
                    'price': 399,
                    'fabric': 'Poly Cotton / 100% Polyester Mars',
                    'material': 'Polo Knit',
                    'gsm': 200,
                    'colours': [
                        colour_item('Black', '/products/polo-poly-cotton-black.png'),
                        colour_item('Mustard', '/products/polo-poly-cotton-mustard.png'),
                        colour_item('Navy', '/products/polo-poly-cotton-navy.png'),
                        colour_item('Orange', '/products/polo-poly-cotton-orange.png'),
                        colour_item('White', '/products/polo-poly-cotton-white.png'),
                    ],
                    'sizes': ADULT_SIZES,
                    'images': [
                        '/products/polo-poly-cotton.png',
                        '/products/polo-poly-cotton-black.png',
                        '/products/polo-poly-cotton-mustard.png',
                        '/products/polo-poly-cotton-navy.png',
                        '/products/polo-poly-cotton-orange.png',
                        '/products/polo-poly-cotton-white.png',
                    ],
                },
                {
                    'name': 'Polo T-Shirt — Kids',
                    'slug': 'polo-kids',
                    'audience': 'kids',
                    'price': None,
                    'fabric': None,
                    'material': None,
                    'gsm': None,
                    'colours': [],
                    'sizes': [],
                    'images': ['/products/polo.png'],
                    'coming_soon': True,
                },
            ],
        },
        {
            'name': 'Oversized T-Shirt',
            'slug': 'oversized-t-shirt',
            'type': 'Oversized',
            'audiences': ['kids', 'adults'],
            'description': 'Drop-shoulder oversized fits in French Terry, poly cotton and acid wash — built for bold, full-width prints.',
            'images': [
                '/products/oversized.png',
                '/products/oversized-black.png',
                '/products/oversized-olive-green.png',
                '/products/oversized-cream.png',
                '/products/oversized-lavender.png',
                '/products/oversized-pastel-pink.png',
                '/products/oversized-maroon.png',
                '/products/oversized-white.png',
                '/products/oversized-pastel-mint.png',
                '/products/oversized-light-brown.png',
                '/products/oversized-navy.png',
                '/products/oversized-poly-cotton-black.png',
                '/products/oversized-poly-cotton-maroon.png',
                '/products/oversized-poly-cotton-white.png',
                '/products/oversized-poly-cotton-navy.png',
                '/products/oversized-poly-cotton-half-white.png',
                '/products/acid-wash-oversized-black.png',
                '/products/acid-wash-oversized-olive-green.png',
                '/products/acid-wash-oversized-white.png',
                '/products/acid-wash-oversized-maroon.png',
            ],
            'variants': [
                {
                    'name': 'Oversized T-Shirt — French Terry',
                    'slug': 'oversized-french-terry',
                    'audience': 'adults',
                    'price': 399,
                    'fabric': '100% RL Combed Cotton',
                    'material': 'French Terry',
                    'gsm': 240,
                    'colours': [
                        colour_item('Black', '/products/oversized-black.png'),
                        colour_item('Olive Green', '/products/oversized-olive-green.png'),
                        colour_item('Cream', '/products/oversized-cream.png'),
                        colour_item('Lavender', '/products/oversized-lavender.png'),
                        colour_item('Pastel Pink', '/products/oversized-pastel-pink.png'),
                        colour_item('Maroon', '/products/oversized-maroon.png'),
                        colour_item('White', '/products/oversized-white.png'),
                        colour_item('Pastel Mint', '/products/oversized-pastel-mint.png'),
                        colour_item('Light Brown', '/products/oversized-light-brown.png'),
                        colour_item('Navy', '/products/oversized-navy.png'),
                    ],
                    'sizes': ADULT_SIZES,
                    'images': [
                        '/products/oversized.png',
                        '/products/oversized-black.png',
                        '/products/oversized-olive-green.png',
                        '/products/oversized-cream.png',
                        '/products/oversized-lavender.png',
                        '/products/oversized-pastel-pink.png',
                        '/products/oversized-maroon.png',
                        '/products/oversized-white.png',
                        '/products/oversized-pastel-mint.png',
                        '/products/oversized-light-brown.png',
                        '/products/oversized-navy.png',
                    ],
                },
                {
                    'name': 'Oversized T-Shirt — Poly Cotton',
                    'slug': 'oversized-poly-cotton',
                    'audience': 'adults',
                    'price': 399,
                    'fabric': 'Poly Cotton',
                    'material': 'French Terry',
                    'gsm': 240,
                    'colours': [
                        colour_item('Black', '/products/oversized-poly-cotton-black.png'),
                        colour_item('Maroon', '/products/oversized-poly-cotton-maroon.png'),
                        colour_item('White', '/products/oversized-poly-cotton-white.png'),
                        colour_item('Navy', '/products/oversized-poly-cotton-navy.png'),
                        colour_item('Half White', '/products/oversized-poly-cotton-half-white.png'),
                    ],
                    'sizes': ADULT_SIZES,
                    'images': [
                        '/products/oversized-poly-cotton-black.png',
                        '/products/oversized-poly-cotton-maroon.png',
                        '/products/oversized-poly-cotton-white.png',
                        '/products/oversized-poly-cotton-navy.png',
                        '/products/oversized-poly-cotton-half-white.png',
                    ],
                },
                {
                    'name': 'Acid Wash Oversized T-Shirt',
                    'slug': 'acid-wash-oversized',
                    'audience': 'adults',
                    'price': 399,
                    'fabric': '100% RL Combed Cotton',
                    'material': 'Acid Wash French Terry',
                    'gsm': 240,
                    'colours': [
                        colour_item('Black', '/products/acid-wash-oversized-black.png'),
                        colour_item('Olive Green', '/products/acid-wash-oversized-olive-green.png'),
                        colour_item('White', '/products/acid-wash-oversized-white.png'),
                        colour_item('Maroon', '/products/acid-wash-oversized-maroon.png'),
                    ],
                    'sizes': ADULT_SIZES,
                    'images': [
                        '/products/acid-wash-oversized-black.png',
                        '/products/acid-wash-oversized-olive-green.png',
                        '/products/acid-wash-oversized-white.png',
                        '/products/acid-wash-oversized-maroon.png',
                    ],
                },
                {
                    'name': 'Oversized T-Shirt — Kids',
                    'slug': 'oversized-kids',
                    'audience': 'kids',
                    'price': None,
                    'fabric': None,
                    'material': None,
                    'gsm': None,
                    'colours': [],
                    'sizes': [],
                    'images': ['/products/oversized.png'],
                    'coming_soon': True,
                },
            ],
        },
        {
            'name': 'Hoodies',
            'slug': 'hoodies',
            'type': 'Hoodies',
            'audiences': ['adults'],
            'description': 'Heavyweight 300 GSM loopknit raised hoodies for superior warmth and print quality. Adults only.',
            'images': [
                '/products/hoodie.png',
                '/products/hoodie-black.png',
                '/products/hoodie-acid-wash.png',
            ],
            'variants': [
                {
                    'name': 'Regular Hoodie',
                    'slug': 'regular-hoodie',
                    'audience': 'adults',
                    'price': 599,
                    'fabric': '100% Cotton',
                    'material': 'Loopknit Raised',
                    'gsm': 300,
                    'colours': [
                        colour_item('Black', '/products/hoodie-black.png'),
                    ],
                    'sizes': ADULT_SIZES,
                    'images': ['/products/hoodie.png', '/products/hoodie-black.png'],
                },
                {
                    'name': 'Acid Wash Hoodie',
                    'slug': 'acid-wash-hoodie',
                    'audience': 'adults',
                    'price': 599,
                    'fabric': '100% Cotton Acid Wash',
                    'material': 'Loopknit Raised',
                    'gsm': 300,
                    'colours': [
                        colour_item('Black', '/products/hoodie-acid-wash.png'),
                    ],
                    'sizes': ADULT_SIZES,
                    'images': ['/products/hoodie-acid-wash.png'],
                },
            ],
        },
    ]

    def _union_colours(variants):
        seen = {}
        for v in variants:
            for c in (v.get('colours') or []):
                if c['name'] not in seen:
                    seen[c['name']] = {'name': c['name'], 'hex': c['hex'], 'image': c.get('image')}
                elif not seen[c['name']].get('image') and c.get('image'):
                    seen[c['name']]['image'] = c.get('image')
        return list(seen.values())

    # Deactivate legacy mock products to avoid duplicates
    legacy_slugs = [
        'classic-crew-neck-tee', 'premium-oversized-tee', 'kids-crew-neck-tee',
        'polo-collar-tee', 'hoodie-sweatshirt', 'sublimation-tee',
        'classic-oversized-tee', 'premium-round-neck', 'streetwear-drop-shoulder',
        'v-neck-essential', 'polo-classic', 'full-sleeve-comfort',
        'minimal-half-sleeve', 'urban-oversized-fit',
    ]
    for leg in Product.query.filter(Product.slug.in_(legacy_slugs)).all():
        leg.is_active = False

    created = 0
    updated = 0
    for entry in CATALOG:
        product = Product.query.filter_by(slug=entry['slug']).first()
        priced = [v for v in entry['variants'] if v.get('price') is not None]
        if product is None:
            product = Product(
                name=entry['name'], slug=entry['slug'], type=entry['type'],
                description=entry['description'], images=entry['images'],
                audiences=entry['audiences'], fit='Regular Fit',
                base_price=min(v['price'] for v in priced) if priced else 399,
                gsm=max([v['gsm'] for v in entry['variants'] if v.get('gsm')], default=180),
                fabric=next((v['fabric'] for v in entry['variants'] if v.get('fabric')), '100% Cotton'),
                colours=_union_colours(entry['variants']),
                sizes=ADULT_SIZES, is_active=True, is_new=True, is_featured=True,
            )
            db.session.add(product)
            db.session.flush()
            created += 1
        else:
            product.name = entry['name']
            product.type = entry['type']
            product.description = entry['description']
            product.images = entry['images']
            product.audiences = entry['audiences']
            product.base_price = min(v['price'] for v in priced) if priced else 399
            product.gsm = max([v['gsm'] for v in entry['variants'] if v.get('gsm')], default=product.gsm)
            product.fabric = next((v['fabric'] for v in entry['variants'] if v.get('fabric')), product.fabric)
            product.colours = _union_colours(entry['variants'])
            product.is_active = True
            updated += 1

        for v in entry['variants']:
            variant = ProductVariant.query.filter_by(product_id=product.id, slug=v['slug']).first()
            if variant is None:
                variant = ProductVariant(product_id=product.id, name=v['name'], slug=v['slug'], audience=v['audience'])
                db.session.add(variant)
                db.session.flush()
            for field in ['name', 'price', 'fabric', 'material', 'gsm', 'colours', 'sizes', 'images', 'coming_soon']:
                if field in v:
                    setattr(variant, field, v[field])
            variant.is_active = True
            for colour in (variant.colours or []):
                for size in (variant.sizes or []):
                    if not Inventory.query.filter_by(product_id=product.id, variant_id=variant.id, colour=colour['name'], size=size).first():
                        db.session.add(Inventory(product_id=product.id, variant_id=variant.id, colour=colour['name'], size=size, stock=25))

    # Seed coupons
    COUPONS = [
        {'code': 'WELCOME10', 'type': 'percentage', 'value': 10, 'min_order': 499, 'expiry': datetime.utcnow() + timedelta(days=365)},
        {'code': 'FLAT100', 'type': 'flat', 'value': 100, 'min_order': 999, 'expiry': datetime.utcnow() + timedelta(days=180)},
    ]
    for c_data in COUPONS:
        if not Coupon.query.filter_by(code=c_data['code']).first():
            db.session.add(Coupon(**c_data))

    # Seed Default Settings
    DEFAULT_SETTINGS = [
        ('delivery_base', '80', 'int'),
        ('delivery_kids_round_neck', '80', 'int'),
        ('price_round_neck_kids', '299', 'int'),
        ('price_round_neck_mens', '399', 'int'),
        ('price_polo_mens', '499', 'int'),
        ('price_polo_poly_cotton', '399', 'int'),
        ('price_hoodie', '599', 'int'),
        ('print_charge_logo_only', '70', 'int'),
        ('print_charge_front_print', '100', 'int'),
        ('print_charge_back_print', '100', 'int'),
        ('print_charge_front_logo_back', '150', 'int'),
        ('print_charge_full_front_back', '200', 'int'),
        ('store_name', 'PRINTHEAVEN', 'string'),
        ('support_email', 'printheavenstudio@gmail.com', 'string'),
        ('support_phone', '9600650612', 'string'),
    ]
    for key, val, stype in DEFAULT_SETTINGS:
        setting = Setting.query.filter_by(key=key).first()
        if not setting:
            db.session.add(Setting(key=key, value=val, type=stype))
        elif not setting.value:
            setting.value = val
            setting.type = stype

    db.session.commit()
    return jsonify({'message': f'Seeded successfully', 'created': created, 'updated': updated})


@admin_bp.route('/analytics', methods=['GET'])
@admin_required
def get_analytics():
    from datetime import datetime, timedelta
    # Last 6 months sales
    monthly_sales = []
    for i in range(5, -1, -1):
        month_start = datetime.utcnow().replace(day=1) - timedelta(days=30 * i)
        month_end = month_start.replace(day=28) + timedelta(days=4)
        month_end = month_end.replace(day=1)
        sales = db.session.query(func.sum(Order.total)).filter(
            Order.created_at >= month_start,
            Order.created_at < month_end,
            Order.payment_status == 'paid'
        ).scalar() or 0
        monthly_sales.append({
            'month': month_start.strftime('%b'),
            'sales': float(sales)
        })

    # Best sellers
    from ..models import OrderItem
    best_sellers = db.session.query(
        Product.name,
        func.count(OrderItem.id).label('count')
    ).join(OrderItem, OrderItem.product_id == Product.id)\
     .group_by(Product.id, Product.name)\
     .order_by(func.count(OrderItem.id).desc())\
     .limit(5).all()

    return jsonify({
        'monthly_sales': monthly_sales,
        'best_sellers': [{'name': b[0], 'count': b[1]} for b in best_sellers],
    })


@admin_bp.route('/integrations', methods=['GET'])
@admin_required
def integrations_status():
    """Which external services are configured (never returns secret values)."""
    import os
    from flask import current_app
    from ..services import razorpay
    from ..utils.mail import email_configured
    from ..utils import whatsapp
    from ..services.notify import admin_emails
    wa = whatsapp.status()
    return jsonify({
        'payments': {**razorpay.public_config(), 'key_id': None},
        'email': {'enabled': email_configured(),
                  'provider': 'resend' if os.environ.get('RESEND_API_KEY') else
                              'brevo' if os.environ.get('BREVO_API_KEY') else
                              'smtp' if os.environ.get('SMTP_HOST') else None,
                  'from': current_app.config.get('MAIL_FROM'),
                  'admin_notify_email': ', '.join(admin_emails())},
        'storage': {'enabled': bool(current_app.config.get('USE_S3')),
                    'bucket': current_app.config.get('AWS_S3_BUCKET') or None},
        'whatsapp': {'enabled': bool(wa['business_provider'] or wa['callmebot']),
                     'customers': bool(wa['business_provider']),
                     'admin': bool(wa['business_provider'] or wa['callmebot']),
                     'provider': wa['business_provider'], 'templates': wa['templates'],
                     'callmebot': wa['callmebot'],
                     'alert_phone': ', '.join(wa['admin_numbers'])},
        'environment': 'production' if current_app.config.get('IS_PRODUCTION') else 'development',
    })


@admin_bp.route('/payments', methods=['GET'])
@admin_required
def list_payments():
    from ..models import Payment
    page = request.args.get('page', 1, type=int)
    q = Payment.query
    if request.args.get('status'):
        q = q.filter_by(status=request.args['status'])
    p = q.order_by(Payment.created_at.desc()).paginate(page=page, per_page=30, error_out=False)
    items = []
    for pay in p.items:
        d = pay.to_dict()
        d['order_number'] = pay.order.order_number if pay.order else None
        items.append(d)
    return jsonify({'items': items, 'total': p.total, 'page': page, 'pages': p.pages})


# ----------------------------------------------------------- notifications --
@admin_bp.route('/notifications/status', methods=['GET'])
@admin_required
def notification_status():
    """Which alert channels are live (no secrets)."""
    from ..utils import whatsapp
    from ..utils.mail import email_configured
    from ..services.notify import admin_emails
    import os
    provider = ('resend' if os.environ.get('RESEND_API_KEY') else 'brevo' if os.environ.get('BREVO_API_KEY')
                else 'smtp' if os.environ.get('SMTP_HOST') else None)
    return jsonify({
        'email': {'configured': email_configured(), 'provider': provider, 'admin_emails': admin_emails()},
        'whatsapp': whatsapp.status(),
    })


@admin_bp.route('/notifications/test', methods=['POST'])
@admin_required
def notification_test():
    """Send a test alert to the admin email(s) and WhatsApp number(s); report each outcome."""
    from ..services.notify import send_test
    return jsonify(send_test())
