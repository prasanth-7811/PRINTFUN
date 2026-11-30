"""Razorpay integration (https://razorpay.com/docs/api/).

Online payment is enabled only when RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are
set. The key prefix tells test mode (rzp_test_) from live mode (rzp_live_).

Trust model: the browser's "payment succeeded" callback is never trusted on
its own. ``verify_checkout_signature`` checks Razorpay's HMAC signature with
the key secret, and ``fetch_payment`` confirms the amount and status with the
Razorpay API before an order is marked paid. Webhooks are verified with the
separate webhook secret.
"""
import hashlib
import hmac
from decimal import Decimal

import requests
from flask import current_app

API_BASE = 'https://api.razorpay.com/v1'
TIMEOUT = 20


class GatewayError(Exception):
    pass


def _cfg(name):
    return (current_app.config.get(name) or '').strip()


def is_configured():
    return bool(_cfg('RAZORPAY_KEY_ID') and _cfg('RAZORPAY_KEY_SECRET'))


def mode():
    """'live', 'test', or None when not configured."""
    if not is_configured():
        return None
    return 'live' if _cfg('RAZORPAY_KEY_ID').startswith('rzp_live_') else 'test'


def public_config():
    return {
        'provider': 'razorpay',
        'enabled': is_configured(),
        'mode': mode(),
        'key_id': _cfg('RAZORPAY_KEY_ID') if is_configured() else None,
        'webhook_configured': bool(_cfg('RAZORPAY_WEBHOOK_SECRET')),
    }


def to_paise(amount) -> int:
    return int((Decimal(str(amount)) * 100).quantize(Decimal('1')))


def _request(method, path, **kwargs):
    if not is_configured():
        raise GatewayError('Online payment is not configured.')
    try:
        resp = requests.request(method, f'{API_BASE}{path}',
                                auth=(_cfg('RAZORPAY_KEY_ID'), _cfg('RAZORPAY_KEY_SECRET')),
                                timeout=TIMEOUT, **kwargs)
    except requests.RequestException as exc:
        raise GatewayError(f'Could not reach Razorpay: {exc}') from exc
    if resp.status_code >= 400:
        try:
            detail = resp.json().get('error', {}).get('description')
        except ValueError:
            detail = None
        raise GatewayError(detail or f'Razorpay returned HTTP {resp.status_code}')
    return resp.json()


def create_order(amount, receipt, notes=None):
    """Create a Razorpay order for ``amount`` rupees."""
    return _request('POST', '/orders', json={
        'amount': to_paise(amount),
        'currency': 'INR',
        'receipt': receipt[:40],
        'notes': notes or {},
        'payment_capture': 1,
    })


def fetch_payment(payment_id):
    return _request('GET', f'/payments/{payment_id}')


def _hmac_hex(secret, message: bytes):
    return hmac.new(secret.encode('utf-8'), message, hashlib.sha256).hexdigest()


def verify_checkout_signature(razorpay_order_id, razorpay_payment_id, signature):
    """Signature Razorpay Checkout returns after a successful payment."""
    if not (is_configured() and razorpay_order_id and razorpay_payment_id and signature):
        return False
    expected = _hmac_hex(_cfg('RAZORPAY_KEY_SECRET'),
                         f'{razorpay_order_id}|{razorpay_payment_id}'.encode('utf-8'))
    return hmac.compare_digest(expected, signature)


def verify_webhook_signature(body: bytes, signature):
    secret = _cfg('RAZORPAY_WEBHOOK_SECRET')
    if not (secret and signature):
        return False
    return hmac.compare_digest(_hmac_hex(secret, body), signature)
