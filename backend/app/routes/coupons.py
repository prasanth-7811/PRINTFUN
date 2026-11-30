from flask import Blueprint, request, jsonify
from flask_jwt_extended import jwt_required, get_jwt_identity
from datetime import datetime
from ..extensions import db
from ..models import Coupon
from ..utils.auth import admin_required
from ..services.pricing import quote_cart, quote_to_json

coupons_bp = Blueprint('coupons', __name__)


@coupons_bp.route('/validate', methods=['POST'])
@jwt_required()
def validate_coupon():
    """Check a coupon against the customer's current cart, priced on the server."""
    data = request.get_json(silent=True) or {}
    code = (data.get('code') or '').upper().strip()
    if not code:
        return jsonify({'message': 'Enter a coupon code.'}), 400
    quote = quote_cart(get_jwt_identity(), code)
    if quote['coupon_error']:
        return jsonify({'message': quote['coupon_error']}), 400
    coupon = quote['coupon']
    return jsonify({'code': coupon.code, 'discount': float(quote['discount']),
                    'type': coupon.type, 'value': float(coupon.value),
                    'quote': quote_to_json(quote)})


@coupons_bp.route('', methods=['GET'])
@admin_required
def list_coupons():
    coupons = Coupon.query.order_by(Coupon.created_at.desc()).all()
    return jsonify([c.to_dict() for c in coupons])


def _coupon_fields(data, partial=False):
    """Validate admin coupon input. Returns (fields, error)."""
    out = {}
    if not partial or 'code' in data:
        code = (data.get('code') or '').strip().upper()
        if not code or len(code) > 50 or not code.replace('-', '').replace('_', '').isalnum():
            return None, 'Code must be 1-50 letters/numbers.'
        out['code'] = code
    if not partial or 'type' in data:
        if data.get('type') not in ('percentage', 'flat'):
            return None, 'Type must be percentage or flat.'
        out['type'] = data['type']
    for key, required in (('value', True), ('min_order', False)):
        if key in data or (required and not partial):
            try:
                val = float(data.get(key) or 0)
            except (TypeError, ValueError):
                return None, f'{key} must be a number.'
            if val < 0:
                return None, f'{key} cannot be negative.'
            out[key] = val
    kind = out.get('type') or data.get('_existing_type')
    if kind == 'percentage' and out.get('value', 0) > 100:
        return None, 'A percentage discount cannot exceed 100.'
    if not partial and out.get('value', 0) <= 0:
        return None, 'Value must be greater than 0.'
    if 'max_uses' in data:
        mu = data.get('max_uses')
        if mu in (None, ''):
            out['max_uses'] = None
        else:
            try:
                out['max_uses'] = int(mu)
            except (TypeError, ValueError):
                return None, 'max_uses must be a whole number.'
            if out['max_uses'] < 1:
                return None, 'max_uses must be at least 1.'
    if 'expiry' in data:
        if data.get('expiry'):
            try:
                out['expiry'] = datetime.fromisoformat(str(data['expiry']))
            except ValueError:
                return None, 'Expiry must be a date (YYYY-MM-DD).'
        else:
            out['expiry'] = None
    if 'is_active' in data:
        out['is_active'] = bool(data['is_active'])
    return out, None


@coupons_bp.route('', methods=['POST'])
@admin_required
def create_coupon():
    fields, error = _coupon_fields(request.get_json(silent=True) or {})
    if error:
        return jsonify({'message': error}), 400
    if Coupon.query.filter_by(code=fields['code']).first():
        return jsonify({'message': 'A coupon with this code already exists.'}), 409
    coupon = Coupon(**fields)
    db.session.add(coupon)
    db.session.commit()
    return jsonify(coupon.to_dict()), 201


@coupons_bp.route('/<int:coupon_id>', methods=['PUT'])
@admin_required
def update_coupon(coupon_id):
    coupon = Coupon.query.get_or_404(coupon_id)
    data = dict(request.get_json(silent=True) or {})
    data.pop('code', None)              # codes are immutable once issued
    data['_existing_type'] = coupon.type
    fields, error = _coupon_fields(data, partial=True)
    if error:
        return jsonify({'message': error}), 400
    for k, v in fields.items():
        setattr(coupon, k, v)
    db.session.commit()
    return jsonify(coupon.to_dict())


@coupons_bp.route('/<int:coupon_id>', methods=['DELETE'])
@admin_required
def delete_coupon(coupon_id):
    coupon = Coupon.query.get_or_404(coupon_id)
    db.session.delete(coupon)
    db.session.commit()
    return jsonify({'message': 'Deleted'})
