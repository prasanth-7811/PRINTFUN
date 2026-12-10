"""Payment endpoints.

Flow (online payment enabled):
  1. POST /api/orders                      → order saved with payment_status=pending
  2. POST /api/payments/razorpay/order     → Razorpay order for the server-side total
  3. Browser opens Razorpay Checkout; customer pays
  4. POST /api/payments/razorpay/verify    → signature + amount checked → order paid
  5. POST /api/payments/razorpay/webhook   → same outcome if the browser never returns
"""
import json
from datetime import datetime
from decimal import Decimal

from flask import Blueprint, request, jsonify, current_app
from flask_jwt_extended import jwt_required, get_jwt_identity

from ..extensions import db, limiter
from ..models import Order, Payment, OrderStatusHistory, Notification
from ..services import razorpay
from ..services.notify import notify_payment_confirmed

payments_bp = Blueprint('payments', __name__)


@payments_bp.route('/config', methods=['GET'])
def payment_config():
    """Public: is online payment available, and in test or live mode."""
    from ..services import upi
    return jsonify({**razorpay.public_config(), 'upi': upi.config()})


def _mark_paid(order, payment, provider_payment, source):
    """Idempotently record a verified, captured payment."""
    amount = Decimal(provider_payment.get('amount', 0)) / 100
    if amount != Decimal(str(order.total)).quantize(Decimal('0.01')):
        payment.status = 'failed'
        payment.error = f'Amount mismatch: paid {amount}, order total {order.total}'
        current_app.logger.error('Payment amount mismatch on order %s', order.order_number)
        return False
    already_paid = order.payment_status == 'paid'
    payment.provider_payment_id = provider_payment.get('id')
    payment.status = 'paid'
    payment.method = provider_payment.get('method')
    payment.raw = provider_payment
    payment.error = None
    if not already_paid:
        order.payment_status = 'paid'
        order.payment_id = provider_payment.get('id')
        order.payment_method = provider_payment.get('method') or order.payment_method
        db.session.add(OrderStatusHistory(order_id=order.id, status=order.status,
                                          note=f'Payment received ({source}).'))
        db.session.add(Notification(user_id=order.user_id, type='payment',
                                    title='Payment received',
                                    message=f'We received ₹{order.total} for order #{order.order_number}.'))
    return not already_paid


@payments_bp.route('/razorpay/order', methods=['POST'])
@jwt_required()
@limiter.limit('20 per minute')
def create_razorpay_order():
    if not razorpay.is_configured():
        return jsonify({'message': 'Online payment is not available yet.'}), 503
    user_id = get_jwt_identity()
    data = request.get_json(silent=True) or {}
    order = Order.query.filter_by(id=data.get('order_id'), user_id=user_id).first_or_404()
    if order.payment_status == 'paid':
        return jsonify({'message': 'This order is already paid.'}), 409
    if order.status == 'cancelled':
        return jsonify({'message': 'This order was cancelled.'}), 409

    # Reuse an open gateway order for the same amount (e.g. customer closed
    # the popup and tried again) instead of creating duplicates.
    existing = (Payment.query.filter_by(order_id=order.id, status='created')
                .order_by(Payment.created_at.desc()).first())
    if existing and Decimal(str(existing.amount)) == Decimal(str(order.total)):
        rp_order_id = existing.provider_order_id
    else:
        try:
            rp = razorpay.create_order(order.total, order.order_number,
                                       notes={'order_number': order.order_number})
        except razorpay.GatewayError as exc:
            current_app.logger.error('Razorpay order creation failed: %s', exc)
            return jsonify({'message': 'Could not start the payment. Please try again.'}), 502
        rp_order_id = rp['id']
        db.session.add(Payment(order_id=order.id, provider='razorpay', mode=razorpay.mode(),
                               provider_order_id=rp_order_id, amount=order.total,
                               currency='INR', status='created', raw=rp))
        db.session.commit()

    addr = order.address_snapshot or {}
    return jsonify({
        'key_id': razorpay.public_config()['key_id'],
        'mode': razorpay.mode(),
        'razorpay_order_id': rp_order_id,
        'amount': razorpay.to_paise(order.total),
        'currency': 'INR',
        'order_number': order.order_number,
        'prefill': {'name': addr.get('full_name', ''), 'email': addr.get('email', ''),
                    'contact': addr.get('phone', '')},
    })


@payments_bp.route('/razorpay/verify', methods=['POST'])
@jwt_required()
@limiter.limit('30 per minute')
def verify_razorpay_payment():
    user_id = get_jwt_identity()
    data = request.get_json(silent=True) or {}
    rp_order_id = data.get('razorpay_order_id')
    rp_payment_id = data.get('razorpay_payment_id')
    signature = data.get('razorpay_signature')

    payment = Payment.query.filter_by(provider_order_id=rp_order_id).first()
    if payment is None or str(payment.order.user_id) != str(user_id):
        return jsonify({'message': 'Payment not found.'}), 404
    order = payment.order

    if not razorpay.verify_checkout_signature(rp_order_id, rp_payment_id, signature):
        payment.status = 'failed'
        payment.error = 'Signature verification failed'
        db.session.commit()
        return jsonify({'message': 'Payment could not be verified.', 'payment_status': 'failed'}), 400

    try:
        provider_payment = razorpay.fetch_payment(rp_payment_id)
    except razorpay.GatewayError as exc:
        # Signature is valid but we could not confirm capture; the webhook
        # will finish the job. Do not claim success.
        current_app.logger.error('Razorpay fetch failed for %s: %s', rp_payment_id, exc)
        payment.status = 'pending'
        db.session.commit()
        return jsonify({'message': 'Payment received by the gateway; confirmation is pending.',
                        'payment_status': 'pending', 'order_id': order.id}), 202

    if provider_payment.get('order_id') != rp_order_id:
        return jsonify({'message': 'Payment does not belong to this order.'}), 400

    status = provider_payment.get('status')
    if status == 'captured':
        newly_paid = _mark_paid(order, payment, provider_payment, 'checkout')
        db.session.commit()
        if order.payment_status != 'paid':
            return jsonify({'message': 'Payment amount did not match the order.',
                            'payment_status': 'failed'}), 400
        if newly_paid:
            notify_payment_confirmed(order)
        return jsonify({'message': 'Payment verified.', 'payment_status': 'paid',
                        'order_id': order.id})
    if status == 'authorized':
        payment.status = 'pending'
        payment.provider_payment_id = rp_payment_id
        db.session.commit()
        return jsonify({'message': 'Payment authorised; confirmation is pending.',
                        'payment_status': 'pending', 'order_id': order.id}), 202

    payment.status = 'failed'
    payment.error = provider_payment.get('error_description') or f'status={status}'
    db.session.commit()
    return jsonify({'message': 'Payment failed.', 'payment_status': 'failed'}), 400


@payments_bp.route('/razorpay/webhook', methods=['POST'])
def razorpay_webhook():
    body = request.get_data()
    if not razorpay.verify_webhook_signature(body, request.headers.get('X-Razorpay-Signature')):
        return jsonify({'message': 'Invalid signature'}), 400
    try:
        event = json.loads(body)
    except ValueError:
        return jsonify({'message': 'Invalid body'}), 400

    kind = event.get('event', '')
    entity = (event.get('payload', {}).get('payment', {}) or {}).get('entity') or {}
    rp_order_id = entity.get('order_id')
    payment = Payment.query.filter_by(provider_order_id=rp_order_id).first() if rp_order_id else None

    if kind in ('payment.captured', 'order.paid') and payment is not None:
        newly_paid = _mark_paid(payment.order, payment, entity, 'webhook')
        db.session.commit()
        if newly_paid:
            notify_payment_confirmed(payment.order)
    elif kind == 'payment.failed' and payment is not None and payment.status != 'paid':
        payment.status = 'failed'
        payment.provider_payment_id = payment.provider_payment_id or entity.get('id')
        payment.error = entity.get('error_description')
        db.session.commit()
    elif kind.startswith('refund.'):
        refund = (event.get('payload', {}).get('refund', {}) or {}).get('entity') or {}
        payment = Payment.query.filter_by(provider_payment_id=refund.get('payment_id')).first()
        if payment is not None and kind == 'refund.processed':
            payment.refunded_amount = Decimal(str(payment.refunded_amount or 0)) + \
                Decimal(refund.get('amount', 0)) / 100
            if payment.refunded_amount >= Decimal(str(payment.amount)):
                payment.status = 'refunded'
                payment.order.payment_status = 'refunded'
            db.session.add(OrderStatusHistory(order_id=payment.order_id,
                                              status=payment.order.status,
                                              note=f'Refund processed: ₹{Decimal(refund.get("amount", 0)) / 100}'))
            db.session.commit()
    # Always 200 for a verified event so Razorpay does not retry forever.
    return jsonify({'status': 'ok'})
