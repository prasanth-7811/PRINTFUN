"""Order notifications (email + WhatsApp).

Every send is best-effort: a notification failure never fails an order or a
payment. Each attempt is logged with the outcome the provider actually
reported — 'dev' means it was only printed locally, not delivered.
"""
import html
import os
from flask import current_app

from ..utils.mail import send_email, MailError, _layout
from ..utils import whatsapp

STATUS_LABELS = {
    'placed': 'New Order', 'confirmed': 'Confirmed', 'design_review': 'Design Review',
    'design_approved': 'Design Approved', 'design_rejected': 'Design Rejected',
    'printing': 'Production', 'quality_check': 'Quality Check', 'packed': 'Packed',
    'shipped': 'Shipped', 'out_for_delivery': 'Out for Delivery',
    'delivered': 'Delivered', 'cancelled': 'Cancelled',
}


def _log(kind, target, outcome):
    current_app.logger.info('notify %s -> %s: %s', kind, target, outcome)


def _email(kind, to_addr, subject, name, body_html, text):
    if not to_addr:
        return None
    try:
        outcome = send_email(to_addr, subject, _layout(html.escape(name or 'there'), body_html),
                             text=text)
    except MailError as exc:
        outcome = f'failed: {exc}'
    except Exception as exc:          # never let a notification break the caller
        current_app.logger.exception('Unexpected error sending %s email', kind)
        outcome = f'failed: {exc}'
    _log(kind, to_addr, outcome)
    return outcome


def _admin_email():
    return os.environ.get('ADMIN_NOTIFY_EMAIL') or current_app.config.get('SUPPORT_EMAIL')


def _order_url(order):
    base = (os.environ.get('FRONTEND_URL') or current_app.config.get('FRONTEND_URL') or '').rstrip('/')
    return f'{base}/orders/{order.id}'


def _summary_rows(order):
    rows = []
    for item in order.items:
        name = (item.product_snapshot or {}).get('name') or 'Custom garment'
        sizes = ', '.join(f'{k}×{v}' for k, v in (item.sizes or {}).items() if v)
        rows.append(f'{html.escape(name)} — {html.escape(item.colour or "")} — {html.escape(sizes)}')
    return rows


def _notify_order_placed(order):
    addr = order.address_snapshot or {}
    rows = _summary_rows(order)
    payment_line = ('Payment: received.' if order.payment_status == 'paid'
                    else 'Payment: pending.')
    body = ('<p style="font-size:15px;color:#27272a;line-height:1.6;">'
            f'Thank you! We have received your order <b>#{order.order_number}</b>.</p>'
            '<ul style="font-size:14px;color:#27272a;">'
            + ''.join(f'<li>{r}</li>' for r in rows) + '</ul>'
            f'<p style="font-size:15px;color:#27272a;">Total: <b>₹{order.total}</b><br>{payment_line}</p>'
            f'<p><a href="{_order_url(order)}">Track your order</a></p>')
    _email('order_confirmation', addr.get('email') or (order.user.email if order.user else None),
           f'Order #{order.order_number} received — PRINTHEAVEN', addr.get('full_name'), body,
           f'Order #{order.order_number} received. Total ₹{order.total}. {payment_line}')

    _email('admin_new_order', _admin_email(), f'New order #{order.order_number} — ₹{order.total}',
           'Admin',
           f'<p>New order <b>#{order.order_number}</b> from {html.escape(addr.get("full_name", ""))} '
           f'({html.escape(addr.get("phone", ""))}). Total ₹{order.total}. {payment_line}</p>'
           '<ul>' + ''.join(f'<li>{r}</li>' for r in rows) + '</ul>',
           f'New order #{order.order_number}, total ₹{order.total}. {payment_line}')

    total_qty = sum(sum(v for v in (i.sizes or {}).values() if v) for i in order.items)
    plain_rows = [r.replace('&amp;', '&') for r in rows]
    _log('whatsapp_admin', 'store', whatsapp.send_new_order_alert(
        order.order_number, float(order.total), customer_name=addr.get('full_name'),
        customer_phone=addr.get('phone'), item_count=total_qty, item_lines=plain_rows,
        address=addr, payment_method=order.payment_method,
        notes=order.special_instructions))
    _log('whatsapp_customer', 'customer', whatsapp.send_order_confirmation(
        addr.get('phone'), order.order_number, float(order.total),
        customer_name=addr.get('full_name'), item_count=total_qty, item_lines=plain_rows))


def _notify_payment_confirmed(order):
    addr = order.address_snapshot or {}
    _email('payment_confirmation', addr.get('email') or (order.user.email if order.user else None),
           f'Payment received for order #{order.order_number}', addr.get('full_name'),
           f'<p style="font-size:15px;color:#27272a;">We received your payment of <b>₹{order.total}</b> '
           f'for order <b>#{order.order_number}</b>. Our team will now review your design.</p>'
           f'<p><a href="{_order_url(order)}">View your order</a></p>',
           f'We received ₹{order.total} for order #{order.order_number}.')
    _email('admin_payment', _admin_email(), f'Payment received: #{order.order_number} ₹{order.total}',
           'Admin', f'<p>Order <b>#{order.order_number}</b> is paid (₹{order.total}).</p>',
           f'Order #{order.order_number} paid ₹{order.total}.')


def _notify_status_change(order, new_status, note=None):
    label = STATUS_LABELS.get(new_status, new_status.replace('_', ' ').title())
    addr = order.address_snapshot or {}
    extra = ''
    if order.tracking_id:
        extra += f'<br>Tracking: {html.escape(order.courier or "")} {html.escape(order.tracking_id)}'
    if note:
        extra += f'<br>Note: {html.escape(note)}'
    _email('status_update', addr.get('email') or (order.user.email if order.user else None),
           f'Order #{order.order_number}: {label}', addr.get('full_name'),
           f'<p style="font-size:15px;color:#27272a;">Your order <b>#{order.order_number}</b> '
           f'is now <b>{label}</b>.{extra}</p><p><a href="{_order_url(order)}">View your order</a></p>',
           f'Order #{order.order_number} is now {label}.')
    _log('whatsapp_status', 'store', whatsapp.send_status_update_alert(
        order.order_number, new_status, note=note,
        tracking_id=order.tracking_id, courier=order.courier))


def _notify_design_request(order, req):
    addr = order.address_snapshot or {}
    _email('admin_design_request', _admin_email(),
           f'Design change requested: #{order.order_number}', 'Admin',
           f'<p>{html.escape(addr.get("full_name", "A customer"))} asked for a design change on order '
           f'<b>#{order.order_number}</b>:</p><blockquote>{html.escape(req.message)}</blockquote>'
           + ('<p>New artwork attached in the admin panel.</p>' if req.new_artwork else ''),
           f'Design change requested on #{order.order_number}: {req.message}')


def _safe(fn, *args, **kwargs):
    try:
        fn(*args, **kwargs)
    except Exception:
        current_app.logger.exception('Notification %s failed', fn.__name__)


def notify_order_placed(order):
    _safe(_notify_order_placed, order)


def notify_payment_confirmed(order):
    _safe(_notify_payment_confirmed, order)


def notify_status_change(order, new_status, note=None):
    _safe(_notify_status_change, order, new_status, note)


def notify_design_request(order, req):
    _safe(_notify_design_request, order, req)
