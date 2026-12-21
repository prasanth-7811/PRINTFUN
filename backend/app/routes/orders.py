import secrets
from datetime import datetime
from flask import Blueprint, request, jsonify, current_app
from flask_jwt_extended import jwt_required, get_jwt_identity
from sqlalchemy.exc import IntegrityError
from ..extensions import db, limiter
from ..models import Order, OrderItem, OrderStatusHistory, CartItem, Notification, Coupon, User
from ..utils.auth import admin_required, get_current_user
from ..services.pricing import quote_cart
from ..services import razorpay, upi
from ..services.notify import (notify_order_placed, notify_status_change, notify_design_request,
                               notify_customer_cancelled, notify_design_request_resolved,
                               notify_payment_confirmed, notify_upi_submitted, notify_upi_rejected)
from ..services import inventory
from ..services.tracking import order_summary, order_tracking, tracking_url, KNOWN_COURIERS
from ..models import DesignChangeRequest
from ..utils.images import clean_image_ref, ImageRefError

orders_bp = Blueprint('orders', __name__)

# Admin workflow statuses, in order. Legacy values stay valid so existing
# orders keep working.
VALID_STATUSES = ('placed', 'confirmed', 'design_review', 'design_approved', 'design_rejected',
                  'printing', 'quality_check', 'packed', 'shipped',
                  'out_for_delivery', 'delivered', 'cancelled')
CUSTOMER_CANCELLABLE = ('placed', 'confirmed', 'design_review', 'design_rejected')
ADDRESS_FIELDS = ('full_name', 'phone', 'email', 'line1', 'line2', 'area', 'city', 'state',
                  'pincode', 'gst', 'company', 'instructions')
ADDRESS_REQUIRED = ('full_name', 'phone', 'line1', 'city', 'state', 'pincode')


def generate_order_number():
    """PH-YYYYMMDD-XXXXXX with a cryptographically random suffix."""
    return f"PH-{datetime.utcnow():%Y%m%d}-{secrets.token_hex(3).upper()}"


def _clean_address(address):
    if not isinstance(address, dict):
        return None, 'Delivery address is required.'
    clean = {k: str(address.get(k) or '').strip()[:300] for k in ADDRESS_FIELDS}
    missing = [f for f in ADDRESS_REQUIRED if not clean[f]]
    if missing:
        return None, f'Address missing: {", ".join(missing)}.'
    # Accept +91 / 0 prefixes and spaces, store a clean 10-digit Indian mobile.
    digits = ''.join(c for c in clean['phone'] if c.isdigit())
    if len(digits) == 12 and digits.startswith('91'):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith('0'):
        digits = digits[1:]
    if not (len(digits) == 10 and digits[0] in '6789'):
        return None, 'Enter a valid 10-digit mobile number (starts with 6, 7, 8 or 9).'
    clean['phone'] = digits
    if not (clean['pincode'].isdigit() and len(clean['pincode']) == 6 and clean['pincode'][0] != '0'):
        return None, 'Enter a valid 6-digit pincode.'
    clean['gst'] = clean['gst'].upper().replace(' ', '')
    return clean, None


@orders_bp.route('', methods=['POST'])
@jwt_required()
@limiter.limit('10 per minute')
def create_order():
    user = get_current_user()
    if user is None:
        return jsonify({'message': 'Please sign in again.'}), 401
    if not (user.email_verified or user.phone_verified):
        return jsonify({'message': 'Please verify your email address before placing an order.',
                        'verification_required': True}), 403
    data = request.get_json(silent=True) or {}

    address, error = _clean_address(data.get('address'))
    if error:
        return jsonify({'message': error}), 400

    # Lock the customer's cart rows so a double-click cannot create two
    # orders from the same cart (no-op on SQLite).
    if not CartItem.query.filter_by(user_id=user.id).with_for_update().all():
        return jsonify({'message': 'Your cart is empty.'}), 400

    # Every amount is recomputed from the database; any totals or discount the
    # browser sends are ignored.
    quote = quote_cart(user.id, data.get('coupon_code'))
    if quote['errors']:
        return jsonify({'message': 'Some items in your cart are no longer available.',
                        'errors': quote['errors']}), 409
    if data.get('coupon_code') and quote['coupon_error']:
        return jsonify({'message': quote['coupon_error']}), 400
    if not quote['lines']:
        return jsonify({'message': 'Your cart is empty.'}), 400

    try:
        inventory.reserve(quote['lines'])
    except inventory.OutOfStock as exc:
        db.session.rollback()
        return jsonify({'message': str(exc), 'out_of_stock': True}), 409

    # Payment method: the customer's choice among what is actually available.
    wanted = data.get('payment_method')
    if wanted == 'upi' and upi.is_enabled():
        method = 'upi'
    elif wanted in (None, '', 'razorpay') and razorpay.is_configured():
        method = 'razorpay'
    elif wanted in (None, '') and upi.is_enabled():
        method = 'upi'
    elif wanted in ('razorpay', 'upi'):
        db.session.rollback()
        return jsonify({'message': 'That payment method is not available right now. Please choose another.'}), 400
    else:
        method = 'manual'
    online = method == 'razorpay'
    order = Order(
        user_id=user.id,
        status='placed',
        subtotal=quote['subtotal'],
        delivery=quote['courier'],
        discount=quote['discount'],
        total=quote['total'],
        # Never 'paid' here: only a verified gateway confirmation marks an order paid.
        payment_status='pending',
        payment_method=method,
        coupon_code=quote['coupon'].code if quote['coupon'] else None,
        address_snapshot={**address, 'gst_percent': float(quote['gst_percent']),
                          'gst_amount': float(quote['gst'])},
        special_instructions=(data.get('special_instructions') or address.get('instructions') or '')[:500] or None,
    )
    for _ in range(5):
        order.order_number = generate_order_number()
        if not Order.query.filter_by(order_number=order.order_number).first():
            break
    db.session.add(order)
    db.session.flush()

    for line in quote['lines']:
        ci = line['cart_item']
        db.session.add(OrderItem(
            order_id=order.id,
            product_id=line['product'].id,
            product_snapshot={**line['product'].to_dict(),
                              'variant': line['variant'].to_dict() if line['variant'] else None},
            colour=ci.colour,
            colour_hex=ci.colour_hex,
            sizes=line['sizes'],
            front_design=ci.front_design,
            back_design=ci.back_design,
            front_dimensions=ci.front_dimensions,
            back_dimensions=ci.back_dimensions,
            base_price=line['unit_price'],
            front_print_cost=line['front_print_cost'],
            back_print_cost=line['back_print_cost'],
            print_option_id=ci.print_option_id or 'none',
            total=line['goods_total'],
            variant_id=line['variant'].id if line['variant'] is not None else None,
            front_preview=ci.front_preview,
            back_preview=ci.back_preview,
        ))

    if quote['coupon'] is not None:
        Coupon.query.filter_by(id=quote['coupon'].id).update(
            {Coupon.used_count: Coupon.used_count + 1})

    db.session.add(OrderStatusHistory(order_id=order.id, status='placed', created_by=user.id))
    CartItem.query.filter_by(user_id=user.id).delete()
    db.session.add(Notification(
        user_id=user.id, type='order', title='Order placed',
        message=(f'Your order #{order.order_number} has been placed. '
                 + ('Complete the payment to confirm it.' if online
                    else 'Our team will contact you to arrange payment.')),
    ))
    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        current_app.logger.exception('Order creation failed')
        return jsonify({'message': 'Could not place the order. Please try again.'}), 409

    notify_order_placed(order)
    result = order.to_dict()
    result['payment_required'] = online
    if method == 'upi':
        result['upi'] = {**upi.config(), 'link': upi.pay_link(order)}
    return jsonify(result), 201


@orders_bp.route('/<int:order_id>/upi', methods=['GET'])
@jwt_required()
def upi_details(order_id):
    """What the customer needs to pay this order by UPI."""
    order = Order.query.filter_by(id=order_id, user_id=get_jwt_identity()).first_or_404()
    if order.payment_method != 'upi':
        return jsonify({'message': 'This order is not paid by UPI.'}), 400
    return jsonify({**upi.config(), 'link': upi.pay_link(order), 'amount': float(order.total),
                    'order_number': order.order_number, 'payment_status': order.payment_status,
                    'utr': order.payment_id if order.payment_status in ('verifying', 'paid') else None})


@orders_bp.route('/<int:order_id>/upi', methods=['POST'])
@jwt_required()
@limiter.limit('10 per hour')
def submit_upi_reference(order_id):
    """Customer says they paid by UPI: record the UTR for the admin to verify."""
    user_id = get_jwt_identity()
    order = Order.query.filter_by(id=order_id, user_id=user_id).first_or_404()
    if order.payment_method != 'upi':
        return jsonify({'message': 'This order is not paid by UPI.'}), 400
    if order.status == 'cancelled':
        return jsonify({'message': 'This order was cancelled.'}), 400
    if order.payment_status == 'paid':
        return jsonify({'message': 'This order is already paid.'}), 409
    utr = upi.clean_utr((request.get_json(silent=True) or {}).get('utr'))
    if not utr:
        return jsonify({'message': 'Enter the 12-digit UPI reference number (UTR) from your UPI app.'}), 400
    clash = Order.query.filter(Order.payment_id == utr, Order.id != order.id).first()
    if clash:
        return jsonify({'message': 'This UPI reference number was already used for another order.'}), 409
    order.payment_status = 'verifying'
    order.payment_id = utr
    db.session.add(OrderStatusHistory(order_id=order.id, status=order.status, created_by=user_id,
                                      note=f'Customer paid by UPI, reference {utr}. Waiting for verification.'))
    db.session.add(Notification(user_id=order.user_id, type='order',
                                title=f'Payment submitted for #{order.order_number}',
                                message='We will confirm your UPI payment shortly.'))
    db.session.commit()
    notify_upi_submitted(order)
    return jsonify(order.to_dict())


@orders_bp.route('', methods=['GET'])
@jwt_required()
def get_orders():
    user_id = get_jwt_identity()
    orders = Order.query.filter_by(user_id=user_id).order_by(Order.created_at.desc()).all()
    return jsonify([order_summary(o) for o in orders])


@orders_bp.route('/<int:order_id>/tracking', methods=['GET'])
@jwt_required()
def get_order_tracking(order_id):
    """Lightweight status payload for live tracking (polled by the order page)."""
    user_id = get_jwt_identity()
    order = Order.query.filter_by(id=order_id, user_id=user_id).first_or_404()
    return jsonify(order_tracking(order))


@orders_bp.route('/track', methods=['POST'])
@limiter.limit('10 per minute')
def public_track():
    """Track without signing in: order number + the email used at checkout."""
    data = request.get_json(silent=True) or {}
    number = (data.get('order_number') or '').strip().upper().lstrip('#')
    email = (data.get('email') or '').strip().lower()
    not_found = jsonify({'message': 'No order matches that order number and email.'}), 404
    if not number or not email:
        return jsonify({'message': 'Enter your order number and email.'}), 400
    order = Order.query.filter_by(order_number=number).first()
    if order is None:
        return not_found
    emails = {((order.address_snapshot or {}).get('email') or '').lower(),
              (order.user.email.lower() if order.user else '')}
    if email not in emails:
        return not_found
    info = order_tracking(order)
    info.pop('total', None)          # keep the public view minimal
    return jsonify(info)


@orders_bp.route('/<int:order_id>', methods=['GET'])
@jwt_required()
def get_order(order_id):
    user_id = get_jwt_identity()
    order = Order.query.filter_by(id=order_id, user_id=user_id).first_or_404()
    return jsonify(order.to_dict())


@orders_bp.route('/<int:order_id>/cancel', methods=['POST'])
@jwt_required()
def cancel_order(order_id):
    user_id = get_jwt_identity()
    order = Order.query.filter_by(id=order_id, user_id=user_id).first_or_404()
    if order.status not in CUSTOMER_CANCELLABLE:
        return jsonify({'message': 'Order cannot be cancelled at this stage'}), 400
    if order.payment_status == 'paid':
        return jsonify({'message': 'This order is already paid. Please contact us to cancel it.'}), 400
    data = request.get_json(silent=True) or {}
    order.status = 'cancelled'
    inventory.release(order)
    db.session.add(OrderStatusHistory(order_id=order.id, status='cancelled',
                                      note=(data.get('reason') or '')[:500] or None,
                                      created_by=user_id))
    db.session.commit()
    notify_customer_cancelled(order, (data.get('reason') or '')[:500] or None)
    return jsonify(order.to_dict())


@orders_bp.route('/<int:order_id>/return', methods=['POST'])
@jwt_required()
def request_return(order_id):
    return jsonify({'message': 'Custom-printed merchandise is manufactured to order and is non-returnable.'}), 400


@orders_bp.route('/<int:order_id>/refund', methods=['POST'])
@jwt_required()
def request_refund(order_id):
    return jsonify({'message': 'Custom-printed merchandise is manufactured to order and is non-refundable.'}), 400


# Admin routes
@orders_bp.route('/admin/all', methods=['GET'])
@admin_required
def admin_get_orders():
    page = request.args.get('page', 1, type=int)
    status = request.args.get('status')
    payment_status = request.args.get('payment_status')
    q = Order.query
    if status:
        q = q.filter_by(status=status)
    if payment_status:
        q = q.filter_by(payment_status=payment_status)
    search = (request.args.get('search') or '').strip()
    if search:
        q = q.filter(Order.order_number.ilike(f'%{search}%'))
    pagination = q.order_by(Order.created_at.desc()).paginate(page=page, per_page=20, error_out=False)
    latest = db.session.query(db.func.max(Order.id)).scalar() or 0
    return jsonify({
        'items': [order_summary(o, admin=True) for o in pagination.items],
        'total': pagination.total, 'page': page, 'pages': pagination.pages,
        'latest_id': latest,
    })


@orders_bp.route('/admin/live', methods=['GET'])
@admin_required
def admin_live():
    """Tiny payload polled by the admin panel to surface new orders instantly."""
    since = request.args.get('since', 0, type=int)
    new = Order.query.filter(Order.id > since).order_by(Order.id.desc()).limit(20).all()
    counts = dict(db.session.query(Order.status, db.func.count(Order.id)).group_by(Order.status).all())
    return jsonify({
        'latest_id': db.session.query(db.func.max(Order.id)).scalar() or 0,
        'new_orders': [{'id': o.id, 'order_number': o.order_number, 'total': float(o.total),
                        'customer': (o.address_snapshot or {}).get('full_name'),
                        'created_at': o.created_at.isoformat()} for o in new] if since else [],
        'status_counts': counts,
        'awaiting_action': sum(counts.get(s, 0) for s in ('placed', 'design_review')),
        'open_design_requests': DesignChangeRequest.query.filter_by(status='open').count(),
    })


@orders_bp.route('/admin/couriers', methods=['GET'])
@admin_required
def admin_couriers():
    return jsonify(KNOWN_COURIERS)


@orders_bp.route('/admin/<int:order_id>', methods=['GET'])
@admin_required
def admin_get_order(order_id):
    order = Order.query.get_or_404(order_id)
    result = order.to_dict()
    result['admin_notes'] = order.admin_notes
    result['customer'] = order.user.to_dict() if order.user else None
    result['payments'] = [p.to_dict() for p in order.payments]
    result['tracking_url'] = tracking_url(order.courier, order.tracking_id)
    return jsonify(result)


@orders_bp.route('/admin/<int:order_id>', methods=['DELETE'])
@admin_required
def admin_delete_order(order_id):
    order = Order.query.get_or_404(order_id)
    if order.status != 'cancelled':
        return jsonify({'message': 'Only cancelled orders can be deleted.'}), 400
    if order.payments.count():
        return jsonify({'message': 'Orders with payment records cannot be deleted.'}), 400
    db.session.delete(order)
    db.session.commit()
    return jsonify({'message': 'Order deleted.'})


@orders_bp.route('/admin/<int:order_id>/status', methods=['PUT'])
@admin_required
def update_order_status(order_id):
    admin = get_current_user()
    order = Order.query.get_or_404(order_id)
    data = request.get_json(silent=True) or {}
    new_status = (data.get('status') or '').strip()
    if not new_status:
        return jsonify({'message': 'Status is required.'}), 400
    if new_status not in VALID_STATUSES:
        return jsonify({'message': f'Invalid status. Valid values: {", ".join(VALID_STATUSES)}.'}), 400
    if order.status == 'cancelled' and new_status != 'cancelled':
        return jsonify({'message': 'A cancelled order cannot be reopened. Ask the customer to order again.'}), 400

    if new_status == 'cancelled' and order.status != 'cancelled':
        inventory.release(order)
    before = (order.status, order.tracking_id, order.courier)
    order.status = new_status
    if data.get('tracking_id'):
        tid = str(data['tracking_id']).strip()
        if tid.startswith('http') and not tid.startswith('https://'):
            return jsonify({'message': 'Tracking links must start with https://'}), 400
        order.tracking_id = tid[:100]
    if data.get('courier'):
        order.courier = str(data['courier']).strip()[:100]
    if data.get('estimated_delivery'):
        order.estimated_delivery = str(data['estimated_delivery']).strip()[:30]
    if 'admin_notes' in data:
        order.admin_notes = (data.get('admin_notes') or '')[:2000] or None
    note = (data.get('note') or '')[:1000] or None

    db.session.add(OrderStatusHistory(order_id=order.id, status=new_status,
                                      note=note, created_by=admin.id))
    db.session.add(Notification(user_id=order.user_id, type='order',
                                title=f'Order #{order.order_number} updated',
                                message=f'Status: {new_status.replace("_", " ").title()}'
                                        + (f' — {note}' if note else '')))
    db.session.commit()
    # Tell the customer when the status, courier or tracking changed, or the admin wrote a note.
    if before != (order.status, order.tracking_id, order.courier) or note:
        notify_status_change(order, new_status, note)
    return jsonify(order.to_dict())


@orders_bp.route('/admin/<int:order_id>/payment', methods=['PUT'])
@admin_required
def admin_record_offline_payment(order_id):
    """Record a payment the admin collected outside the gateway (bank
    transfer, UPI to the shop). Requires a reference and is logged."""
    admin = get_current_user()
    order = Order.query.get_or_404(order_id)
    data = request.get_json(silent=True) or {}
    status = data.get('payment_status')
    reference = (data.get('reference') or '').strip()
    if status not in ('paid', 'pending', 'refunded', 'failed'):
        return jsonify({'message': 'payment_status must be paid, pending, refunded or failed.'}), 400
    if status == 'paid' and not reference:
        return jsonify({'message': 'Enter the transaction reference for an offline payment.'}), 400
    was_paid = order.payment_status == 'paid'
    was_verifying = order.payment_status == 'verifying'
    rejected_utr = order.payment_id if (was_verifying and status in ('pending', 'failed')) else None
    if rejected_utr:
        order.payment_id = None
    order.payment_status = status
    if reference:
        order.payment_id = reference[:100]
    db.session.add(OrderStatusHistory(order_id=order.id, status=order.status, created_by=admin.id,
                                      note=f'Payment marked {status} by admin'
                                           + (f' (ref {reference[:100]})' if reference else '')))
    db.session.commit()
    if status == 'paid' and not was_paid:
        notify_payment_confirmed(order)
    if rejected_utr:
        notify_upi_rejected(order, rejected_utr, (data.get('note') or '')[:300] or None)
    return jsonify(order.to_dict())


# --------------------------------------------------------- design changes --
DESIGN_EDITABLE = ('placed', 'confirmed', 'design_review', 'design_rejected')


@orders_bp.route('/<int:order_id>/design-requests', methods=['POST'])
@jwt_required()
@limiter.limit('10 per hour')
def create_design_request(order_id):
    """Customer asks for a change to the artwork before production starts."""
    user_id = get_jwt_identity()
    order = Order.query.filter_by(id=order_id, user_id=user_id).first_or_404()
    if order.status not in DESIGN_EDITABLE:
        return jsonify({'message': 'Design changes are only possible before production starts.'}), 400
    data = request.get_json(silent=True) or {}
    message = (data.get('message') or '').strip()
    if len(message) < 5:
        return jsonify({'message': 'Describe the change you need (at least 5 characters).'}), 400
    item_id = data.get('order_item_id')
    if item_id is not None and not any(i.id == item_id for i in order.items):
        return jsonify({'message': 'That item is not part of this order.'}), 400
    side = data.get('side')
    if side not in (None, 'front', 'back'):
        return jsonify({'message': 'side must be front or back.'}), 400
    try:
        artwork = clean_image_ref(data.get('new_artwork'))
    except ImageRefError as exc:
        return jsonify({'message': str(exc)}), 400
    if artwork and (item_id is None or side is None):
        return jsonify({'message': 'Choose the item and side for the new artwork.'}), 400
    if DesignChangeRequest.query.filter_by(order_id=order.id, status='open').count() >= 3:
        return jsonify({'message': 'You already have open change requests on this order.'}), 429

    req = DesignChangeRequest(order_id=order.id, order_item_id=item_id, user_id=user_id,
                              message=message[:2000], side=side, new_artwork=artwork)
    db.session.add(req)
    if order.status != 'design_review':
        order.status = 'design_review'
    db.session.add(OrderStatusHistory(order_id=order.id, status=order.status, created_by=user_id,
                                      note='Customer requested a design change.'))
    db.session.commit()
    notify_design_request(order, req)
    return jsonify(order.to_dict()), 201


@orders_bp.route('/admin/design-requests/<int:request_id>', methods=['PUT'])
@admin_required
def resolve_design_request(request_id):
    """Apply or decline a customer's design change request."""
    admin = get_current_user()
    req = DesignChangeRequest.query.get_or_404(request_id)
    data = request.get_json(silent=True) or {}
    status = data.get('status')
    if status not in ('applied', 'declined'):
        return jsonify({'message': 'status must be applied or declined.'}), 400
    if req.status != 'open':
        return jsonify({'message': 'This request was already resolved.'}), 409
    order = req.order
    if status == 'applied' and req.new_artwork and req.order_item_id and req.side:
        item = OrderItem.query.get(req.order_item_id)
        import json as _json
        layer = {'id': f'change-{req.id}', 'type': 'image', 'src': req.new_artwork,
                 'note': 'Replacement artwork from customer request'}
        if req.side == 'front':
            item.front_design = _json.dumps([layer])
        else:
            item.back_design = _json.dumps([layer])
    req.status = status
    req.admin_response = (data.get('response') or '')[:2000] or None
    db.session.add(OrderStatusHistory(order_id=order.id, status=order.status, created_by=admin.id,
                                      note=f'Design change request {status}.'
                                           + (f' {req.admin_response}' if req.admin_response else '')))
    db.session.add(Notification(user_id=order.user_id, type='order',
                                title=f'Design change {status}',
                                message=f'Order #{order.order_number}: your design change request was {status}.'
                                        + (f' {req.admin_response}' if req.admin_response else '')))
    db.session.commit()
    notify_design_request_resolved(order, req)
    return jsonify(order.to_dict())
