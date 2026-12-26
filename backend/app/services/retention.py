"""Data retention: how long personal data is kept, and account deletion.

The privacy policy promises these periods, so change both together.

* Expired sign-in codes and reset links: removed 30 days after they expire.
* Cart items untouched for 90 days: removed.
* Notifications older than 1 year: removed.
* Contact-form messages older than 2 years: removed.
* Orders and payments are kept (tax law needs invoices for 8 years); they are
  never removed automatically.
"""
from datetime import datetime, timedelta
from ..extensions import db
from ..models import (User, AuthToken, CartItem, Notification, Enquiry, Address,
                      WishlistItem, Review, Order)

TOKEN_GRACE = timedelta(days=30)
CART_MAX_AGE = timedelta(days=90)
NOTIFICATION_MAX_AGE = timedelta(days=365)
ENQUIRY_MAX_AGE = timedelta(days=730)

# An account can be deleted once none of its orders is still being made or shipped.
FINISHED_ORDER_STATUSES = ('delivered', 'cancelled')
DELETED_EMAIL_DOMAIN = 'deleted.invalid'


def purge_old_data(now=None):
    """Delete personal data past its retention period. Returns counts per kind."""
    now = now or datetime.utcnow()
    counts = {
        'auth_tokens': AuthToken.query.filter(AuthToken.expires_at < now - TOKEN_GRACE)
                                      .delete(synchronize_session=False),
        'cart_items': CartItem.query.filter(CartItem.updated_at < now - CART_MAX_AGE)
                                    .delete(synchronize_session=False),
        'notifications': Notification.query.filter(Notification.created_at < now - NOTIFICATION_MAX_AGE)
                                           .delete(synchronize_session=False),
        'enquiries': Enquiry.query.filter(Enquiry.created_at < now - ENQUIRY_MAX_AGE)
                                  .delete(synchronize_session=False),
    }
    db.session.commit()
    return counts


def open_orders(user):
    return (Order.query.filter(Order.user_id == user.id,
                               Order.status.notin_(FINISHED_ORDER_STATUSES))
            .order_by(Order.created_at).all())


def delete_account(user):
    """Erase a customer's personal data and close the account.

    Orders stay (tax records), linked to an anonymous account; the delivery
    address copy on each order is part of the invoice and is kept with it.
    """
    uid = user.id
    for model in (Address, CartItem, WishlistItem, Notification, Review, AuthToken):
        model.query.filter_by(user_id=uid).delete(synchronize_session=False)

    user.name = 'Deleted customer'
    user.email = f'deleted-{uid}@{DELETED_EMAIL_DOMAIN}'
    user.phone = None
    user.avatar = None
    user.password_hash = '!'          # matches no password
    user.email_verified = False
    user.phone_verified = False
    user.is_active = False
    user.token_version = (user.token_version or 1) + 1   # every session ends now
    db.session.commit()
