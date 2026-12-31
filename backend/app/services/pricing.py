"""Server-side pricing — the single source of truth for every amount charged.

Unit prices come from the products/variants tables. Printing charges, courier
charges and GST come from admin-managed settings. Coupons are validated here.
Nothing the browser sends is trusted for an amount: the cart, the checkout
summary and the order all use ``quote_cart``.
"""
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP

from ..models import Setting, Product, ProductVariant, Coupon, CartItem

TWO_PLACES = Decimal('0.01')

# Fallbacks used only when an admin setting is missing. They match the
# published PRINTHEAVEN printing charges.
DEFAULT_PRINT_CHARGES = {
    'none': Decimal('0'),
    'logo_only': Decimal('70'),
    'front_print': Decimal('100'),
    'back_print': Decimal('100'),
    'front_logo_back': Decimal('150'),
    'full_front_back': Decimal('200'),
}
PRINT_OPTION_LABELS = {
    'none': 'No print',
    'logo_only': 'Logo only',
    'front_print': 'Front print',
    'back_print': 'Back print',
    'front_logo_back': 'Front logo + back print',
    'full_front_back': 'Full front + full back print',
}
DEFAULT_COURIER = Decimal('80')
MAX_QTY_PER_LINE = 5000


class PricingError(ValueError):
    """A request that cannot be priced (bad input or unavailable product)."""


def money(value) -> Decimal:
    return Decimal(str(value or 0)).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def _setting_decimal(key, default):
    row = Setting.query.filter_by(key=key).first()
    if row is None or row.value in (None, ''):
        return Decimal(default)
    try:
        value = Decimal(str(row.value))
    except Exception:
        return Decimal(default)
    return value if value >= 0 else Decimal(default)


def print_charges() -> dict:
    """Current printing charge (per garment) for every print option."""
    return {opt: _setting_decimal(f'print_charge_{opt}', default) if opt != 'none' else Decimal('0')
            for opt, default in DEFAULT_PRINT_CHARGES.items()}


def split_print_charge(option_id, charges=None):
    """Split an option's per-garment charge into (front, back) parts.

    The admin sets one price per option; the split only labels where the
    money goes so front_print_cost + back_print_cost always equals that price.
    """
    charges = charges or print_charges()
    if option_id not in charges:
        raise PricingError('Unknown print option.')
    total = charges[option_id]
    if option_id in ('logo_only', 'front_print'):
        return total, Decimal('0')
    if option_id == 'back_print':
        return Decimal('0'), total
    if option_id == 'front_logo_back':
        front = min(charges['logo_only'], total)
        return front, total - front
    if option_id == 'full_front_back':
        front = min(charges['front_print'], total)
        return front, total - front
    return Decimal('0'), Decimal('0')


def courier_charge(product, variant) -> Decimal:
    """Courier charge for one cart line, from admin settings."""
    if (product is not None and product.type == 'Round Neck'
            and variant is not None and variant.audience == 'kids'):
        return _setting_decimal('delivery_kids_round_neck', DEFAULT_COURIER)
    return _setting_decimal('delivery_base', DEFAULT_COURIER)


def gst_percent() -> Decimal:
    """GST rate applied at checkout. 0 until the store owner configures it."""
    return _setting_decimal('gst_percent', '0')


def resolve_purchasable(product_id, variant_id):
    """Return (product, variant, unit_price) or raise PricingError."""
    product = Product.query.get(product_id) if product_id else None
    if product is None or not product.is_active:
        raise PricingError('This product is no longer available.')
    variant = None
    if variant_id:
        variant = ProductVariant.query.get(variant_id)
        if variant is None or variant.product_id != product.id:
            raise PricingError('Invalid product variant.')
        if not variant.is_active or variant.coming_soon or not variant.configured:
            raise PricingError(f'{product.name} ({variant.name}) is not available for purchase yet. '
                               'Please contact us for pricing.')
        unit = variant.price
    else:
        if product.coming_soon:
            raise PricingError(f'{product.name} is coming soon and cannot be ordered yet.')
        # Products that have variants must be bought through a variant so the
        # price and sizes are the variant's own.
        if product.variants.count():
            raise PricingError('Please choose a product option (variant).')
        unit = product.base_price
    if unit is None or Decimal(str(unit)) <= 0:
        raise PricingError(f'{product.name} has no price configured yet.')
    return product, variant, money(unit)


def clean_sizes(sizes, product, variant):
    """Validate a {size: qty} map and return it with positive integer quantities."""
    if not isinstance(sizes, dict) or not sizes:
        raise PricingError('Choose at least one size and quantity.')
    allowed = set((variant.sizes if variant is not None else product.sizes) or [])
    cleaned = {}
    for size, qty in sizes.items():
        try:
            qty = int(qty)
        except (TypeError, ValueError):
            raise PricingError('Quantities must be whole numbers.')
        if qty < 0:
            raise PricingError('Quantities cannot be negative.')
        if qty == 0:
            continue
        if allowed and size not in allowed:
            raise PricingError(f'Size {size} is not available for this product.')
        cleaned[str(size)] = qty
    total = sum(cleaned.values())
    if total < 1:
        raise PricingError('Choose at least one size and quantity.')
    if total > MAX_QTY_PER_LINE:
        raise PricingError(f'For more than {MAX_QTY_PER_LINE} pieces please contact us for a bulk quote.')
    return cleaned


def clean_colour(colour, product, variant):
    colours = (variant.colours if variant is not None else product.colours) or []
    names = {c.get('name') for c in colours if isinstance(c, dict)}
    if not colour or (names and colour not in names):
        raise PricingError('Choose an available colour.')
    hex_value = next((c.get('hex') for c in colours
                      if isinstance(c, dict) and c.get('name') == colour), None)
    return colour, hex_value


def price_line(product, variant, unit_price, sizes, print_option_id, charges=None):
    """Price one cart line. Returns a dict of Decimals."""
    charges = charges or print_charges()
    front, back = split_print_charge(print_option_id or 'none', charges)
    qty = sum(sizes.values())
    goods = (unit_price + front + back) * qty
    return {
        'qty': qty,
        'unit_price': unit_price,
        'front_print_cost': front,
        'back_print_cost': back,
        'print_charge': front + back,
        'goods_total': money(goods),
        'courier': money(courier_charge(product, variant)),
    }


def validate_coupon(code, goods_total):
    """Return (coupon, discount) for a valid code, or raise PricingError."""
    code = (code or '').strip().upper()
    if not code:
        return None, Decimal('0')
    coupon = Coupon.query.filter_by(code=code, is_active=True).first()
    if coupon is None:
        raise PricingError('Invalid coupon code.')
    if coupon.expiry and coupon.expiry < datetime.utcnow():
        raise PricingError('This coupon has expired.')
    if coupon.max_uses and (coupon.used_count or 0) >= coupon.max_uses:
        raise PricingError('This coupon has reached its usage limit.')
    if goods_total < money(coupon.min_order):
        raise PricingError(f'Minimum order of ₹{money(coupon.min_order)} required for this coupon.')
    if coupon.type == 'percentage':
        discount = money(goods_total * money(coupon.value) / 100)
    else:
        discount = money(coupon.value)
    return coupon, min(discount, goods_total)


def quote_cart(user_id, coupon_code=None):
    """Recompute the whole cart from the database.

    Returns a dict with Decimal amounts plus ``lines`` (one per cart item) and
    ``errors`` for lines that can no longer be bought.
    """
    items = CartItem.query.filter_by(user_id=user_id).order_by(CartItem.id).all()
    return quote_items(items, coupon_code)


def quote_items(items, coupon_code=None):
    """Price a list of cart items (saved rows, or unsaved ones from a browser cart)."""
    charges = print_charges()
    lines, errors = [], []
    subtotal = courier = Decimal('0')
    for item in items:
        try:
            product, variant, unit = resolve_purchasable(item.product_id, item.variant_id)
            sizes = clean_sizes(item.sizes or {}, product, variant)
            priced = price_line(product, variant, unit, sizes, item.print_option_id, charges)
        except PricingError as exc:
            errors.append({'cart_item_id': item.id, 'key': getattr(item, 'guest_key', None),
                           'message': str(exc)})
            continue
        subtotal += priced['goods_total']
        courier += priced['courier']
        lines.append({'cart_item': item, 'product': product, 'variant': variant,
                      'sizes': sizes, **priced})

    coupon, discount = (None, Decimal('0'))
    coupon_error = None
    if coupon_code:
        try:
            coupon, discount = validate_coupon(coupon_code, subtotal)
        except PricingError as exc:
            coupon_error = str(exc)

    gst_rate = gst_percent()
    taxable = subtotal - discount + courier
    gst = money(taxable * gst_rate / 100)
    total = money(taxable + gst)
    return {
        'lines': lines, 'errors': errors,
        'subtotal': money(subtotal), 'courier': money(courier),
        'discount': money(discount), 'coupon': coupon, 'coupon_error': coupon_error,
        'gst_percent': gst_rate, 'gst': gst, 'total': total,
    }


def quote_to_json(quote):
    """Serialise a quote for the API (floats, no ORM objects)."""
    return {
        'lines': [{
            'cart_item_id': l['cart_item'].id,
            'key': getattr(l['cart_item'], 'guest_key', None),
            'product_id': l['product'].id,
            'product_name': l['product'].name,
            'variant_id': l['variant'].id if l['variant'] is not None else None,
            'variant_name': l['variant'].name if l['variant'] is not None else None,
            'colour': l['cart_item'].colour,
            'sizes': l['sizes'],
            'qty': l['qty'],
            'unit_price': float(l['unit_price']),
            'print_option_id': l['cart_item'].print_option_id or 'none',
            'print_option_label': PRINT_OPTION_LABELS.get(l['cart_item'].print_option_id or 'none'),
            'print_charge': float(l['print_charge']),
            'goods_total': float(l['goods_total']),
            'courier': float(l['courier']),
        } for l in quote['lines']],
        'errors': quote['errors'],
        'subtotal': float(quote['subtotal']),
        'courier': float(quote['courier']),
        'discount': float(quote['discount']),
        'coupon_code': quote['coupon'].code if quote['coupon'] else None,
        'coupon_error': quote['coupon_error'],
        'gst_percent': float(quote['gst_percent']),
        'gst': float(quote['gst']),
        'total': float(quote['total']),
        'currency': 'INR',
    }
