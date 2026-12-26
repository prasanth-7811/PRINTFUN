"""Customer privacy controls (download my data, delete my account) and the
daily retention clean-up that Vercel Cron calls."""
import hmac
import json
from datetime import datetime
from flask import Blueprint, Response, current_app, jsonify, request
from flask_jwt_extended import jwt_required
from ..extensions import limiter
from ..models import Address, CartItem, Notification, Review, WishlistItem
from ..services.retention import delete_account, open_orders, purge_old_data
from ..utils.auth import get_current_user

account_bp = Blueprint('account', __name__)
cron_bp = Blueprint('cron', __name__)

DELETE_WORD = 'DELETE'


def _without_inline_images(value):
    """Replace embedded image data with a short note so the file stays readable."""
    if isinstance(value, dict):
        return {k: _without_inline_images(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_without_inline_images(v) for v in value]
    if isinstance(value, str) and value.startswith('data:'):
        return '[image kept with your order; ask us for a copy]'
    return value


@account_bp.route('/export', methods=['GET'])
@jwt_required()
@limiter.limit('10 per hour')
def export_data():
    user = get_current_user()
    if user is None:
        return jsonify({'message': 'Session is no longer valid.'}), 401
    uid = user.id
    data = {
        'exported_at': datetime.utcnow().isoformat() + 'Z',
        'shop': 'PRINTHEAVEN',
        'profile': {**user.to_dict(), 'created_at': user.created_at.isoformat()},
        'addresses': [a.to_dict() for a in Address.query.filter_by(user_id=uid)],
        'orders': [o.to_dict() for o in user.orders.order_by('created_at')],
        'cart': [c.to_dict() for c in CartItem.query.filter_by(user_id=uid)],
        'wishlist_product_ids': [w.product_id for w in WishlistItem.query.filter_by(user_id=uid)],
        'reviews': [r.to_dict() for r in Review.query.filter_by(user_id=uid)],
        'notifications': [n.to_dict() for n in Notification.query.filter_by(user_id=uid)],
    }
    body = json.dumps(_without_inline_images(data), indent=2, default=str)
    return Response(body, mimetype='application/json', headers={
        'Content-Disposition': 'attachment; filename="printheaven-my-data.json"',
        'Cache-Control': 'no-store',
    })


@account_bp.route('/delete', methods=['POST'])
@jwt_required()
@limiter.limit('5 per hour')
def delete_my_account():
    user = get_current_user()
    if user is None:
        return jsonify({'message': 'Session is no longer valid.'}), 401
    if user.role != 'customer':
        return jsonify({'message': 'The administrator account cannot be deleted here.'}), 403
    if ((request.get_json(silent=True) or {}).get('confirm') or '').strip().upper() != DELETE_WORD:
        return jsonify({'message': f'Type {DELETE_WORD} to confirm.'}), 400

    pending = open_orders(user)
    if pending:
        numbers = ', '.join(o.order_number for o in pending)
        return jsonify({
            'message': f'Your order {numbers} is still in progress. You can delete your account '
                       'once it is delivered or cancelled.',
            'open_orders': [o.order_number for o in pending],
        }), 409

    uid = user.id
    delete_account(user)
    current_app.logger.info('account deleted user_id=%s', uid)
    return jsonify({'message': 'Your account and personal details have been deleted.'})


@cron_bp.route('/cleanup', methods=['GET', 'POST'])
def cleanup():
    """Vercel Cron sends ``Authorization: Bearer $CRON_SECRET``. Without a
    configured secret the endpoint stays closed."""
    secret = current_app.config.get('CRON_SECRET') or ''
    sent = request.headers.get('Authorization', '')
    if not secret or not hmac.compare_digest(sent, f'Bearer {secret}'):
        return jsonify({'message': 'Not allowed.'}), 401
    counts = purge_old_data()
    current_app.logger.info('retention cleanup removed %s', counts)
    return jsonify({'removed': counts})
