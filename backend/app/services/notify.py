"""Order notifications: email + WhatsApp, to the customer and to the store admin.

Who gets what
-------------
Customer (email + WhatsApp): order placed, payment received, every status
change (confirmed, design review, printing, packed, shipped, delivered,
cancelled ...), and the answer to a design-change request.

Admin (email + WhatsApp): new order, payment received, customer cancelled,
customer asked for a design change. Status changes the admin makes are not
echoed back to the admin.

Every send is best-effort: a failure never fails an order, payment or status
update. Each attempt is logged with the outcome the provider reported;
'dev' means it was only printed locally, not delivered.
"""
import html
import os
from flask import current_app

from ..utils.mail import send_email, MailError, _layout, _button
from ..utils import whatsapp

STATUS_LABELS = {
    'placed': 'Order Placed', 'confirmed': 'Confirmed', 'design_review': 'Design Review',
    'design_approved': 'Design Approved', 'design_rejected': 'Design Needs Changes',
    'printing': 'Printing', 'quality_check': 'Quality Check', 'packed': 'Packed',
    'shipped': 'Shipped', 'out_for_delivery': 'Out for Delivery',
    'delivered': 'Delivered', 'cancelled': 'Cancelled',
}

# What each status means for the customer (one sentence, no line breaks: also used in WhatsApp templates).
STATUS_MESSAGES = {
    'placed': 'We have received your order.',
    'confirmed': 'Your order is confirmed. Our team will now check your design for printing.',
    'design_review': 'Our design team is checking your artwork for print quality.',
    'design_approved': 'Your design is approved and is going to print.',
    'design_rejected': 'Your design needs a change before we can print it. Please see the note or reply to us.',
    'printing': 'Your order is being printed.',
    'quality_check': 'Your prints are done and are in quality check.',
    'packed': 'Your order is packed and will be handed to the courier soon.',
    'shipped': 'Your order has been shipped.',
    'out_for_delivery': 'Your order is out for delivery today.',
    'delivered': 'Your order has been delivered. We hope you love it!',
    'cancelled': 'Your order has been cancelled.',
}

ORDER_FOOTER = 'You are receiving this because you placed an order at PRINTHEAVEN.'
ADMIN_FOOTER = 'Store alert from your PRINTHEAVEN website.'

P = 'style="font-size:15px;color:#27272a;line-height:1.6;margin:0 0 12px;"'


def _log(kind, target, outcome):
    current_app.logger.info('notify %s -> %s: %s', kind, target, outcome)


def _email(kind, to_addr, subject, name, body_html, text, footer=ORDER_FOOTER):
    if not to_addr:
        return None
    try:
        outcome = send_email(to_addr, subject, _layout(html.escape(name or 'there'), body_html, footer=footer),
                             text=text)
    except MailError as exc:
        outcome = f'failed: {exc}'
    except Exception as exc:          # never let a notification break the caller
        current_app.logger.exception('Unexpected error sending %s email', kind)
        outcome = f'failed: {exc}'
    _log(kind, to_addr, outcome)
    return outcome


def admin_emails():
    raw = os.environ.get('ADMIN_NOTIFY_EMAIL') or current_app.config.get('SUPPORT_EMAIL') or ''
    return [e.strip() for e in raw.split(',') if e.strip()]


def _admin(kind, subject, body_html, text, wa_key='ADMIN_ALERT', wa_params=None):
    """Alert every admin email and WhatsApp number."""
    for addr in admin_emails():
        _email(kind, addr, subject, 'Admin', body_html, text, footer=ADMIN_FOOTER)
    short = f'{subject}\nDetails in your email or the admin panel: {_base()}/admin/orders'
    _log(f'whatsapp_{kind}', 'admin', whatsapp.send_admin(text, wa_key, wa_params, short=short))


def _base():
    return (os.environ.get('FRONTEND_URL') or current_app.config.get('FRONTEND_URL') or '').rstrip('/')


def _order_url(order):
    return f'{_base()}/orders/{order.id}'


def _admin_order_url(order):
    return f'{_base()}/admin/orders/{order.id}'


def _customer(order):
    addr = order.address_snapshot or {}
    email = addr.get('email') or (order.user.email if order.user else None)
    name = addr.get('full_name') or (order.user.name if order.user else None) or 'there'
    return addr, email, name, addr.get('phone')


def _first(name):
    return (name or '').split()[0] if (name or '').strip() else 'there'


def _money(v):
    return f'₹{float(v):,.0f}'


def _item_rows(order):
    rows = []
    for item in order.items:
        name = (item.product_snapshot or {}).get('name') or 'Custom garment'
        sizes = ', '.join(f'{k}×{v}' for k, v in (item.sizes or {}).items() if v)
        rows.append(f'{name} — {item.colour or ""} — {sizes}')
    return rows


def _qty(order):
    return sum(sum(v for v in (i.sizes or {}).values() if v) for i in order.items)


def _payment_line(order):
    if order.payment_status == 'paid':
        return 'Paid'
    return 'Pending' + (f' ({order.payment_method.upper()})' if order.payment_method else '')


def _tracking_bits(order):
    bits = []
    if order.courier:
        bits.append(f'Courier: {order.courier}')
    if order.tracking_id:
        bits.append(f'Tracking: {order.tracking_id}')
    if order.estimated_delivery:
        bits.append(f'Expected by {order.estimated_delivery}')
    return bits


# --------------------------------------------------------------- events ----

def _notify_order_placed(order):
    addr, email, name, phone = _customer(order)
    rows = _item_rows(order)
    pay = _payment_line(order)
    url = _order_url(order)

    # Customer
    _email('order_confirmation', email, f'Order #{order.order_number} received — PRINTHEAVEN', name,
           f'<p {P}>Thank you! We have received your order <b>#{order.order_number}</b>.</p>'
           '<ul style="font-size:14px;color:#27272a;">'
           + ''.join(f'<li>{html.escape(r)}</li>' for r in rows) + '</ul>'
           f'<p {P}>Total: <b>{_money(order.total)}</b> · Payment: {pay}</p>'
           + (f'<p {P}><b>Pay by UPI:</b> open your order page to scan the QR code or open your UPI app '
              'with the amount filled in, then enter the 12-digit UPI reference number.</p>'
              if order.payment_method == 'upi' and order.payment_status != 'paid' else '')
           + f'<p {P}>We will check your design and update you at every step.</p>'
           + _button(url, 'Pay & track your order' if order.payment_method == 'upi' else 'Track your order'),
           f'Order #{order.order_number} received. Total {_money(order.total)}. Payment: {pay}. Track: {url}')
    text = (f'✅ *Order received — PRINTHEAVEN*\nHi {_first(name)}, thanks for your order!\n\n'
            f'Order: {order.order_number}\n' + '\n'.join(f'• {r}' for r in rows)
            + f'\n\nTotal: {_money(order.total)}\nPayment: {pay}\n\n'
              f"We'll check your design and keep you posted.\nTrack: {url}")
    _log('whatsapp_order_placed', 'customer', whatsapp.send_customer(
        phone, text, 'ORDER_PLACED', [_first(name), order.order_number, _money(order.total), url]))

    # Admin
    place = ', '.join(p for p in (addr.get('line1'), addr.get('area'), addr.get('city'),
                                  addr.get('state'), addr.get('pincode')) if p)
    admin_text = (f'🛍️ *New order {order.order_number}*\n'
                  f'Customer: {addr.get("full_name", "")} ({addr.get("phone", "")})\n'
                  + '\n'.join(f'• {r}' for r in rows)
                  + f'\nTotal: {_money(order.total)} · Payment: {pay}\n'
                    f'Deliver to: {place}'
                  + (f'\nNote: {order.special_instructions}' if order.special_instructions else '')
                  + f'\nOpen: {_admin_order_url(order)}')
    _admin('admin_new_order', f'New order #{order.order_number} — {_money(order.total)}',
           f'<p {P}>New order <b>#{order.order_number}</b> from {html.escape(addr.get("full_name", ""))} '
           f'({html.escape(addr.get("phone", ""))}, {html.escape(email or "")}).</p>'
           '<ul style="font-size:14px;color:#27272a;">'
           + ''.join(f'<li>{html.escape(r)}</li>' for r in rows) + '</ul>'
           f'<p {P}>Total <b>{_money(order.total)}</b> · Payment: {pay}<br>Deliver to: {html.escape(place)}'
           + (f'<br>Note: {html.escape(order.special_instructions)}' if order.special_instructions else '')
           + '</p>' + _button(_admin_order_url(order), 'Open in admin'),
           admin_text, 'ADMIN_NEW_ORDER',
           [order.order_number, addr.get('full_name'), addr.get('phone'),
            f'{_qty(order)} pcs: ' + '; '.join(rows), _money(order.total), pay])


def _notify_payment_confirmed(order):
    _addr, email, name, phone = _customer(order)
    url = _order_url(order)
    msg = f'We received your payment of {_money(order.total)}.'
    _email('payment_confirmation', email, f'Payment received for order #{order.order_number}', name,
           f'<p {P}>{msg} Your order <b>#{order.order_number}</b> is now going to our design team.</p>'
           + _button(url, 'View your order'),
           f'{msg} Order #{order.order_number}. {url}')
    _log('whatsapp_payment', 'customer', whatsapp.send_customer(
        phone, f'💳 *Payment received*\nHi {_first(name)}, {msg}\nOrder: {order.order_number}\nTrack: {url}',
        'ORDER_UPDATE', [_first(name), order.order_number, 'Payment received', msg, url]))
    _admin('admin_payment', f'Payment received: #{order.order_number} {_money(order.total)}',
           f'<p {P}>Order <b>#{order.order_number}</b> is paid ({_money(order.total)}).</p>'
           + _button(_admin_order_url(order), 'Open in admin'),
           f'💳 Payment received: order {order.order_number}, {_money(order.total)}. {_admin_order_url(order)}')


def _notify_status_change(order, new_status, note=None):
    _addr, email, name, phone = _customer(order)
    label = STATUS_LABELS.get(new_status, new_status.replace('_', ' ').title())
    message = STATUS_MESSAGES.get(new_status, f'Your order status is now {label}.')
    bits = _tracking_bits(order) if new_status in ('shipped', 'out_for_delivery', 'delivered') else []
    if note:
        bits.append(f'Note from us: {note}')
    url = _order_url(order)
    tracking_link = order.tracking_id if (order.tracking_id or '').startswith('https://') else None

    _email('status_update', email, f'Order #{order.order_number}: {label}', name,
           f'<p {P}>{html.escape(message)}</p>'
           f'<p {P}>Order <b>#{order.order_number}</b> · Status: <b>{label}</b>'
           + ''.join(f'<br>{html.escape(b)}' for b in bits) + '</p>'
           + (_button(tracking_link, 'Track shipment') if tracking_link else '')
           + _button(url, 'View your order'),
           f'Order #{order.order_number}: {label}. {message} ' + ' '.join(bits) + f' {url}')
    text = (f'📦 *Order update — {label}*\nHi {_first(name)}, {message}\n'
            f'Order: {order.order_number}' + ''.join(f'\n{b}' for b in bits) + f'\nTrack: {url}')
    _log('whatsapp_status', 'customer', whatsapp.send_customer(
        phone, text, 'ORDER_UPDATE',
        [_first(name), order.order_number, label, ' '.join([message] + bits), url]))


def _notify_customer_cancelled(order, reason=None):
    addr, email, name, _phone = _customer(order)
    _email('status_update', email, f'Order #{order.order_number}: Cancelled', name,
           f'<p {P}>Your order <b>#{order.order_number}</b> has been cancelled as you requested.</p>'
           + _button(_order_url(order), 'View your order'),
           f'Order #{order.order_number} has been cancelled as you requested.')
    _admin('admin_cancelled', f'Order cancelled by customer: #{order.order_number}',
           f'<p {P}>{html.escape(addr.get("full_name", "The customer"))} cancelled order '
           f'<b>#{order.order_number}</b> ({_money(order.total)}).'
           + (f'<br>Reason: {html.escape(reason)}' if reason else '') + '</p>'
           + _button(_admin_order_url(order), 'Open in admin'),
           f'❌ Order {order.order_number} ({_money(order.total)}) was cancelled by the customer.'
           + (f' Reason: {reason}' if reason else '') + f' {_admin_order_url(order)}')


def _notify_design_request(order, req):
    addr = order.address_snapshot or {}
    _admin('admin_design_request', f'Design change requested: #{order.order_number}',
           f'<p {P}>{html.escape(addr.get("full_name", "A customer"))} asked for a design change on order '
           f'<b>#{order.order_number}</b>:</p><blockquote>{html.escape(req.message)}</blockquote>'
           + ('<p>New artwork attached in the admin panel.</p>' if req.new_artwork else '')
           + _button(_admin_order_url(order), 'Open in admin'),
           f'✏️ Design change requested on order {order.order_number}: {req.message} {_admin_order_url(order)}')


def _notify_design_request_resolved(order, req):
    _addr, email, name, phone = _customer(order)
    applied = req.status == 'applied'
    message = ('Your design change has been applied.' if applied
               else 'We could not apply your design change request.')
    if req.admin_response:
        message += f' {req.admin_response}'
    url = _order_url(order)
    _email('design_request_resolved', email, f'Design change {"applied" if applied else "update"}: #{order.order_number}',
           name, f'<p {P}>{html.escape(message)}</p>' + _button(url, 'View your order'), f'{message} {url}')
    _log('whatsapp_design_request', 'customer', whatsapp.send_customer(
        phone, f'✏️ *Design change*\nHi {_first(name)}, {message}\nOrder: {order.order_number}\nTrack: {url}',
        'ORDER_UPDATE', [_first(name), order.order_number, 'Design change ' + ('applied' if applied else 'declined'),
                         message, url]))


def _notify_upi_submitted(order):
    addr, email, name, _phone = _customer(order)
    _email('upi_submitted', email, f'Payment submitted for order #{order.order_number}', name,
           f'<p {P}>Thanks! We received your UPI reference <b>{html.escape(order.payment_id or "")}</b> for '
           f'{_money(order.total)}. We will confirm the payment shortly and then start on your order.</p>'
           + _button(_order_url(order), 'View your order'),
           f'UPI reference {order.payment_id} received for order #{order.order_number}. We will confirm it shortly.')
    _admin('admin_upi_check', f'Verify UPI payment: #{order.order_number} {_money(order.total)}',
           f'<p {P}>{html.escape(addr.get("full_name", "A customer"))} says they paid <b>{_money(order.total)}</b> by UPI '
           f'for order <b>#{order.order_number}</b>.<br>UPI reference (UTR): <b>{html.escape(order.payment_id or "")}</b></p>'
           f'<p {P}>Check your bank / UPI app for this amount and reference, then confirm it in admin.</p>'
           + _button(_admin_order_url(order), 'Verify in admin'),
           f'💰 Verify UPI payment: order {order.order_number}, {_money(order.total)}, UTR {order.payment_id}. '
           f'Check your bank app, then confirm: {_admin_order_url(order)}')


def _notify_upi_rejected(order, utr, note=None):
    _addr, email, name, phone = _customer(order)
    url = _order_url(order)
    message = (f'We could not find a UPI payment of {_money(order.total)} with reference {utr}. '
               'Please check the reference number or pay again from your order page.')
    if note:
        message += f' Note: {note}'
    _email('upi_rejected', email, f'Payment not received yet: #{order.order_number}', name,
           f'<p {P}>{html.escape(message)}</p>' + _button(url, 'Pay or update reference'), f'{message} {url}')
    _log('whatsapp_upi_rejected', 'customer', whatsapp.send_customer(
        phone, f'⚠️ *Payment not received*\nHi {_first(name)}, {message}\nOrder: {order.order_number}\n{url}',
        'ORDER_UPDATE', [_first(name), order.order_number, 'Payment not received', message, url]))


def send_test(to_email=None):
    """Admin 'send test' — returns what each channel reported."""
    text = '✅ PRINTHEAVEN test alert: order notifications are working.'
    out = {'email': [], 'whatsapp': whatsapp.send_admin(text)}
    for addr in ([to_email] if to_email else admin_emails()):
        out['email'].append(f'{addr}: ' + str(_email('test', addr, 'PRINTHEAVEN test alert', 'Admin',
                                                     f'<p {P}>Order notifications are working.</p>', text,
                                                     footer=ADMIN_FOOTER)))
    return out


# ------------------------------------------------------------- public API --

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


def notify_customer_cancelled(order, reason=None):
    _safe(_notify_customer_cancelled, order, reason)


def notify_design_request(order, req):
    _safe(_notify_design_request, order, req)


def notify_design_request_resolved(order, req):
    _safe(_notify_design_request_resolved, order, req)


def notify_upi_submitted(order):
    _safe(_notify_upi_submitted, order)


def notify_upi_rejected(order, utr, note=None):
    _safe(_notify_upi_rejected, order, utr, note)
