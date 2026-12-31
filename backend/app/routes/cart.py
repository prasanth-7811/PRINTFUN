import json
from flask import Blueprint, request, jsonify
from flask_jwt_extended import jwt_required, get_jwt_identity
from ..extensions import db, limiter
from ..models import CartItem
from ..utils.images import clean_image_ref, ImageRefError
from ..services.pricing import (PricingError, resolve_purchasable, clean_sizes, clean_colour,
                                price_line, quote_cart, quote_items, quote_to_json,
                                DEFAULT_PRINT_CHARGES)

cart_bp = Blueprint('cart', __name__)

# Design JSON carries the artwork placements (and, until cloud storage is
# configured, the artwork itself as data URLs). Cap it so one request cannot
# fill the database.
MAX_DESIGN_BYTES = 8 * 1024 * 1024


def _clean_design(value):
    if value in (None, ''):
        return None
    if not isinstance(value, str):
        value = json.dumps(value)
    if len(value.encode('utf-8')) > MAX_DESIGN_BYTES:
        raise PricingError('Design data is too large. Please use smaller artwork files (under 5 MB each).')
    try:
        json.loads(value)
    except ValueError:
        raise PricingError('Design data is malformed.')
    return value


def _clean_preview(value):
    try:
        return clean_image_ref(value, max_bytes=1536 * 1024)
    except ImageRefError as exc:
        raise PricingError(f'Preview image: {exc}')


def _clean_dimensions(value):
    if value in (None, ''):
        return None
    if not isinstance(value, dict):
        raise PricingError('Print dimensions are malformed.')
    def num(v, lo=-1000, hi=1000):
        try:
            f = round(float(v), 2)
        except (TypeError, ValueError):
            raise PricingError('Print dimensions must be numbers.')
        if not lo <= f <= hi:
            raise PricingError('Print dimensions are out of range.')
        return f

    out = {}
    for key in ('width', 'height', 'x', 'y', 'rotation'):
        if key in value:
            out[key] = num(value[key])
    # Production reference: the print area this side uses (cm) and where it sits.
    area = value.get('area')
    if isinstance(area, dict):
        out['area'] = {k: num(area[k]) for k in ('width', 'height', 'top_from_neck', 'center_offset') if k in area}
    if value.get('zone') in ('full', 'logo'):
        out['zone'] = value['zone']
    if isinstance(value.get('garment'), str):
        out['garment'] = value['garment'][:60]
    return out


def _apply_pricing(item, product, variant, unit, sizes):
    priced = price_line(product, variant, unit, sizes, item.print_option_id)
    item.base_price = unit
    item.front_print_cost = priced['front_print_cost']
    item.back_print_cost = priced['back_print_cost']
    item.delivery_cost = priced['courier']
    # Goods only (garments + printing). Courier is shown and charged once in the
    # cart/checkout breakdown, never folded into the line total as well.
    item.total = priced['goods_total']


@cart_bp.route('', methods=['GET'])
@jwt_required()
def get_cart():
    user_id = get_jwt_identity()
    items = CartItem.query.filter_by(user_id=user_id).order_by(CartItem.id).all()
    return jsonify([i.to_dict() for i in items])


@cart_bp.route('/quote', methods=['GET', 'POST'])
@jwt_required()
def get_quote():
    """Authoritative price breakdown for the current cart (+ optional coupon)."""
    user_id = get_jwt_identity()
    data = request.get_json(silent=True) or {}
    code = data.get('coupon_code') or request.args.get('coupon_code')
    return jsonify(quote_to_json(quote_cart(user_id, code)))


MAX_GUEST_LINES = 30


def _int_or_none(value):
    try:
        return int(value) if value not in (None, '') else None
    except (TypeError, ValueError):
        return None


@cart_bp.route('/guest-quote', methods=['POST'])
@limiter.limit('60 per minute')
def guest_quote():
    """Price a cart kept in the visitor's browser (not signed in yet).

    Only product, variant, colour, sizes and print option are needed to price a
    line; artwork stays in the browser until the cart is saved after sign-in.
    Nothing is stored.
    """
    data = request.get_json(silent=True) or {}
    lines = data.get('lines')
    if not isinstance(lines, list) or len(lines) > MAX_GUEST_LINES:
        return jsonify({'message': f'Send up to {MAX_GUEST_LINES} cart lines.'}), 400
    items = []
    for raw in lines:
        raw = raw if isinstance(raw, dict) else {}
        option = raw.get('print_option_id') or 'none'
        item = CartItem(product_id=_int_or_none(raw.get('product_id')),
                        variant_id=_int_or_none(raw.get('variant_id')),
                        colour=str(raw.get('colour') or ''), sizes=raw.get('sizes') or {},
                        print_option_id=option if option in DEFAULT_PRINT_CHARGES else 'none')
        item.guest_key = str(raw.get('key') or '')[:40]
        items.append(item)
    return jsonify(quote_to_json(quote_items(items, data.get('coupon_code'))))


@cart_bp.route('', methods=['POST'])
@jwt_required()
def add_to_cart():
    user_id = get_jwt_identity()
    data = request.get_json(silent=True) or {}
    print_option_id = data.get('print_option_id') or 'none'
    if print_option_id not in DEFAULT_PRINT_CHARGES:
        return jsonify({'message': 'Unknown print option.'}), 400
    try:
        product, variant, unit = resolve_purchasable(data.get('product_id'), data.get('variant_id'))
        sizes = clean_sizes(data.get('sizes'), product, variant)
        colour, colour_hex = clean_colour(data.get('colour'), product, variant)
        item = CartItem(
            user_id=user_id,
            product_id=product.id,
            variant_id=variant.id if variant is not None else None,
            colour=colour,
            colour_hex=colour_hex or data.get('colour_hex') or '',
            sizes=sizes,
            front_design=_clean_design(data.get('front_design')),
            back_design=_clean_design(data.get('back_design')),
            front_dimensions=_clean_dimensions(data.get('front_dimensions')),
            back_dimensions=_clean_dimensions(data.get('back_dimensions')),
            print_option_id=print_option_id,
            front_preview=_clean_preview(data.get('front_preview')),
            back_preview=_clean_preview(data.get('back_preview')),
        )
        # Any price fields in the request (front_print_cost, delivery_cost, ...)
        # are ignored: amounts are always computed on the server.
        _apply_pricing(item, product, variant, unit, sizes)
    except PricingError as exc:
        return jsonify({'message': str(exc)}), 400
    db.session.add(item)
    db.session.commit()
    return jsonify(item.to_dict()), 201


@cart_bp.route('/<int:item_id>', methods=['PUT'])
@jwt_required()
def update_cart_item(item_id):
    user_id = get_jwt_identity()
    item = CartItem.query.filter_by(id=item_id, user_id=user_id).first_or_404()
    data = request.get_json(silent=True) or {}
    try:
        product, variant, unit = resolve_purchasable(item.product_id, item.variant_id)
        sizes = clean_sizes(data['sizes'], product, variant) if 'sizes' in data else \
            clean_sizes(item.sizes or {}, product, variant)
        if 'print_option_id' in data:
            if data['print_option_id'] not in DEFAULT_PRINT_CHARGES:
                raise PricingError('Unknown print option.')
            item.print_option_id = data['print_option_id']
        if 'front_design' in data:
            item.front_design = _clean_design(data['front_design'])
        if 'back_design' in data:
            item.back_design = _clean_design(data['back_design'])
        item.sizes = sizes
        _apply_pricing(item, product, variant, unit, sizes)
    except PricingError as exc:
        db.session.rollback()
        return jsonify({'message': str(exc)}), 400
    db.session.commit()
    return jsonify(item.to_dict())


@cart_bp.route('/<int:item_id>', methods=['DELETE'])
@jwt_required()
def remove_from_cart(item_id):
    user_id = get_jwt_identity()
    item = CartItem.query.filter_by(id=item_id, user_id=user_id).first_or_404()
    db.session.delete(item)
    db.session.commit()
    return jsonify({'message': 'Removed'})


@cart_bp.route('', methods=['DELETE'])
@jwt_required()
def clear_cart():
    user_id = get_jwt_identity()
    CartItem.query.filter_by(user_id=user_id).delete()
    db.session.commit()
    return jsonify({'message': 'Cart cleared'})
