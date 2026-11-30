from functools import wraps
from flask_jwt_extended import verify_jwt_in_request, get_jwt_identity
from flask import jsonify
from ..models import User

# PRINTHEAVEN runs with exactly one administrator. There are no staff roles.
ADMIN_ROLE = 'admin'


def get_current_user():
    user_id = get_jwt_identity()
    try:
        return User.query.get(int(user_id))
    except (TypeError, ValueError):
        return None


def admin_required(fn):
    """Allow the request only for the single active administrator.

    Token freshness (token_version) and account status are already enforced
    globally by the JWT blocklist loader in ``app/__init__.py``.
    """
    @wraps(fn)
    def wrapper(*args, **kwargs):
        verify_jwt_in_request()
        user = get_current_user()
        if not user or user.role != ADMIN_ROLE or not user.is_active:
            return jsonify({'message': 'Access denied'}), 403
        return fn(*args, **kwargs)
    return wrapper


# Kept as an alias so existing imports keep working.
super_admin_required = admin_required
