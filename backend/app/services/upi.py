"""Direct UPI payments — zero fees, money goes straight to the store's UPI ID.

Flow:
  1. Checkout: customer picks UPI → order saved with payment_method='upi', payment_status='pending'.
  2. Customer pays the exact amount to the store's UPI ID (QR code or "open UPI app" link,
     amount and order number pre-filled), then submits the 12-digit UTR.
     → payment_status='verifying', payment_id=UTR, admin alerted.
  3. Admin checks the bank/UPI app and confirms → 'paid' (customer notified),
     or marks it not received → back to 'pending' (customer notified).

Nothing here marks an order paid automatically: only the admin's confirmation does.
"""
import re
from urllib.parse import quote

from ..models import Setting

UPI_ID_RE = re.compile(r'^[A-Za-z0-9.\-_]{2,256}@[A-Za-z][A-Za-z0-9]{1,63}$')
UTR_RE = re.compile(r'^\d{12}$')


def _setting(key, default=''):
    row = Setting.query.filter_by(key=key).first()
    return (row.value if row and row.value is not None else default).strip()


def config():
    upi_id = _setting('upi_id')
    enabled = bool(upi_id and UPI_ID_RE.match(upi_id)) and _setting('upi_enabled', 'true') != 'false'
    return {
        'enabled': enabled,
        'upi_id': upi_id if enabled else None,
        'payee_name': (_setting('upi_payee_name') or _setting('store_name') or 'PRINTHEAVEN') if enabled else None,
    }


def is_enabled():
    return config()['enabled']


def clean_utr(value):
    """UTR / UPI reference number: 12 digits (spaces and dashes ignored)."""
    digits = re.sub(r'[\s-]', '', str(value or ''))
    return digits if UTR_RE.match(digits) else None


def pay_link(order):
    cfg = config()
    if not cfg['enabled']:
        return None
    return ('upi://pay?pa=' + quote(cfg['upi_id'], safe='@.') + '&pn=' + quote(cfg['payee_name'])
            + f'&am={float(order.total):.2f}&cu=INR&tn=' + quote(f'Order {order.order_number}'))
