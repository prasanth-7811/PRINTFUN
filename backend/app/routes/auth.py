import re
from datetime import datetime, timedelta
from flask import Blueprint, request, jsonify, current_app
from flask_jwt_extended import (create_access_token, jwt_required,
                                get_jwt_identity, get_jwt)
from sqlalchemy import func
from ..extensions import db, limiter
from ..models import User, AuthToken
from ..utils.auth import get_current_user
from ..utils.mail import (send_verification_email, send_password_reset_email, send_otp_email,
                          MailError, MailNotConfigured)
from ..utils.supabase_otp import issue_supabase_otp, verify_supabase_otp
from ..utils.otp import normalize_phone
from ..utils import supabase_auth as sb

auth_bp = Blueprint('auth', __name__)

EMAIL_RE = re.compile(r'^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$')
PHONE_RE = re.compile(r'^[0-9+()\-\s]{7,20}$')

PASSWORD_MIN = 8
VERIFICATION_TTL_HOURS = 24
RESET_TTL_HOURS = 1
RESEND_COOLDOWN_SECONDS = 30


def _find_user_by_identifier(identifier: str):
    """Find a user by either email address or phone number (with various Indian formats)."""
    if not identifier:
        return None
    raw = identifier.strip()
    clean_p = normalize_phone(raw)
    filters = [func.lower(User.email) == raw.lower()]
    if clean_p:
        filters.extend([
            User.phone == raw,
            User.phone == clean_p,
            User.phone == f'+91{clean_p}',
            User.phone == f'+91 {clean_p}',
        ])
    return User.query.filter(db.or_(*filters)).first()


def _validate_password(password):
    """Enforce a minimum length plus at least two character classes."""
    if not password or len(password) < PASSWORD_MIN:
        return f'Password must be at least {PASSWORD_MIN} characters.'
    classes = sum([
        any(c.islower() for c in password),
        any(c.isupper() for c in password),
        any(c.isdigit() for c in password),
        any(not c.isalnum() for c in password),
    ])
    if classes < 2:
        return 'Password must contain at least two of: uppercase, lowercase, numbers, symbols.'
    return None


def _issue_token(user, include_claims=True):
    """Create a JWT bound to the user's current token_version.

    Bumping ``token_version`` (password change, reset, or logout-everywhere)
    invalidates every token issued before it.
    """
    additional = {'tv': user.token_version} if include_claims else {}
    return create_access_token(identity=str(user.id), additional_claims=additional)


def _token_ok(user, claims):
    return user is not None and claims.get('tv') == user.token_version


OTP_COOLDOWN_SECONDS = 60


def _otp_cooldown(user, purpose):
    """Seconds left before another code may be sent for this account/purpose (0 = allowed)."""
    last = (AuthToken.query.filter_by(user_id=user.id, purpose=purpose)
            .order_by(AuthToken.created_at.desc()).first())
    if last is None:
        return 0
    elapsed = (datetime.utcnow() - last.created_at).total_seconds()
    return max(0, int(OTP_COOLDOWN_SECONDS - elapsed))


def _cooldown_response(seconds):
    return jsonify({'message': f'Please wait {seconds} seconds before requesting another code.',
                    'cooldown_seconds': seconds, 'retry_after': seconds}), 429


def _sb_send(email):
    """Send a Supabase email code. Returns None on success, else an error response."""
    try:
        sb.send_email_code(email)
        return None
    except sb.SupabaseAuthError as exc:
        current_app.logger.error('Supabase OTP send failed: %s (status %s)', exc, exc.status)
        if exc.rate_limited:
            return jsonify({'message': 'Please wait a minute before requesting another code.',
                            'cooldown_seconds': 60}), 429
        return jsonify({'message': 'We could not send the verification email right now. '
                                   'Please try again in a few minutes.',
                        'email_unavailable': True}), 503


def _sb_verify(email, code):
    """(ok, error_response) for a Supabase email code."""
    try:
        if sb.verify_email_code(email, code):
            return True, None
        return False, (jsonify({'message': 'Incorrect or expired code. Request a new one if needed.',
                                'mismatch': True}), 401)
    except sb.SupabaseAuthError as exc:
        current_app.logger.error('Supabase OTP verify failed: %s', exc)
        return False, (jsonify({'message': 'Verification is temporarily unavailable. Please try again.'}), 503)


@auth_bp.route('/register', methods=['POST'])
@limiter.limit('5 per minute')
def register():
    data = request.get_json(silent=True) or {}

    name = (data.get('name') or '').strip()
    email = (data.get('email') or '').strip().lower()
    phone = (data.get('phone') or '').strip()
    password = data.get('password') or ''
    confirm = data.get('confirm_password') or data.get('confirm') or ''
    accepted = bool(data.get('accept_terms', data.get('terms', False)))

    errors = {}
    if not name or len(name) < 2:
        errors['name'] = 'Please enter your full name.'
    if not EMAIL_RE.match(email):
        errors['email'] = 'Enter a valid email address.'
    elif User.query.filter_by(email=email).first():
        errors['email'] = 'An account with this email already exists.'
    if phone and not PHONE_RE.match(phone):
        errors['phone'] = 'Enter a valid mobile number.'
    pw_error = _validate_password(password)
    if pw_error:
        errors['password'] = pw_error
    elif password != confirm:
        errors['confirm_password'] = 'Passwords do not match.'
    if not accepted:
        errors['accept_terms'] = 'You must accept the Terms & Conditions.'
    if errors:
        return jsonify({'message': 'Please fix the errors below.', 'errors': errors}), 400

    user = User(
        name=name, email=email, phone=phone,
        password_hash=User.hash_password(password),
        role='customer', email_verified=False,
    )
    db.session.add(user)
    db.session.commit()

    dev_link = None
    dev_otp = None
    mail_error = None
    if sb.is_configured():
        # Supabase Auth emails the 6-digit code and verifies it.
        if _sb_send(user.email) is not None:
            mail_error = 'Email delivery failed.'
        return jsonify({
            'message': ('Account created! Enter the 6-digit code we emailed you.' if not mail_error else
                        'Account created, but we could not send the verification email right now. '
                        'Please use "Resend code" on the next screen in a few minutes.'),
            'email_sent': mail_error is None, 'verification_required': True,
            'email': user.email, 'verified_provider': 'supabase_auth',
        }), 201

    # Issue 6-digit email OTP (stored hashed in the database)
    email_otp, _ = issue_supabase_otp(user, purpose='verify_email_otp', email=user.email)
    try:
        send_otp_email(user.email, user.name, email_otp, purpose='verify')
    except MailError as exc:
        current_app.logger.error('Registration email failed for user %s: %s', user.id, exc)
        mail_error = 'Email delivery failed.'
    if current_app.config.get('DEV_RETURN_TOKEN'):
        dev_otp = email_otp

    resp = {
        'message': ('Account created! Enter the 6-digit code we emailed you.'
                    if not mail_error else
                    'Account created, but we could not send the verification email right now. '
                    'Please use "Resend code" on the next screen in a few minutes.'),
        'email_sent': mail_error is None,
        'verification_required': True,
        'email': user.email,
        'email_otp': dev_otp,
        'verified_provider': 'supabase',
    }
    if mail_error:
        resp['mail_error'] = mail_error
    return jsonify(resp), 201


@auth_bp.route('/send-email-otp', methods=['POST'])
@limiter.limit('3 per minute')
def send_email_otp():
    """Send a 6-digit OTP code to the user's email, recorded in Supabase."""
    data = request.get_json(silent=True) or {}
    email = (data.get('email') or '').strip().lower()
    if not email:
        return jsonify({'message': 'Email address is required.'}), 400

    user = User.query.filter_by(email=email).first()
    if not user:
        return jsonify({'message': 'If an account exists with this email, a verification code has been sent.',
                        'cooldown_seconds': 60}), 200

    if user.email_verified:
        return jsonify({'message': 'This account is already verified. Please sign in.', 'already_verified': True}), 200

    if sb.is_configured():
        err = _sb_send(user.email)
        if err is not None:
            return err
        return jsonify({'message': 'A 6-digit verification code has been sent to your email.',
                        'cooldown_seconds': 60, 'verified_provider': 'supabase_auth'}), 200

    wait = _otp_cooldown(user, 'verify_email_otp')
    if wait:
        return _cooldown_response(wait)
    raw_otp, _ = issue_supabase_otp(user, purpose='verify_email_otp', email=user.email)

    try:
        send_otp_email(user.email, user.name, raw_otp, purpose='verify')
    except MailError:
        return jsonify({'message': 'Failed to send verification email. Please try again.'}), 503

    resp = {
        'message': 'A 6-digit verification code has been sent to your email.',
        'cooldown_seconds': 60,
        'verified_provider': 'supabase',
    }
    if current_app.config.get('DEV_RETURN_TOKEN'):
        resp['otp'] = raw_otp

    return jsonify(resp), 200


@auth_bp.route('/verify-email-otp', methods=['POST'])
@limiter.limit('10 per minute')
def verify_email_otp():
    """Verify 6-digit email OTP directly against Supabase."""
    data = request.get_json(silent=True) or {}
    email = (data.get('email') or '').strip().lower()
    raw_otp = (data.get('otp') or '').strip()

    if not email or not raw_otp:
        return jsonify({'message': 'Email and 6-digit verification code are required.'}), 400

    user = User.query.filter_by(email=email).first()
    if not user:
        return jsonify({'message': 'Invalid or expired verification code.'}), 400

    if sb.is_configured():
        ok, err = _sb_verify(user.email, raw_otp)
        if not ok:
            return err
        user.email_verified = True
        user.token_version = (user.token_version or 1) + 1
        db.session.commit()
        return jsonify({'message': 'EMAIL VERIFIED SUCCESSFULLY', 'verified_via_supabase': True,
                        'user': user.to_dict(), 'token': _issue_token(user)})

    result = verify_supabase_otp(user, raw_otp, purpose='verify_email_otp', channel='email')
    if not result['success']:
        resp = {'message': result['message']}
        if result.get('mismatch'):
            resp['mismatch'] = True
            resp['attempts_remaining'] = result.get('attempts_remaining')
        if result.get('expired'):
            resp['expired'] = True
        return jsonify(resp), result['status_code']

    return jsonify({
        'message': 'EMAIL VERIFIED SUCCESSFULLY VIA SUPABASE',
        'verified_via_supabase': True,
        'verification_source': result.get('verification_source'),
        'verified_at': result.get('verified_at'),
        'user': user.to_dict(),
        'token': _issue_token(user),
    })


@auth_bp.route('/verify-email', methods=['POST'])
def verify_email():
    # Verification is by 6-digit email code only; links are no longer issued.
    return jsonify({'message': 'Verification links are no longer used. Enter the 6-digit code from your email instead.', 'use_code': True}), 410

@auth_bp.route('/resend-verification', methods=['POST'])
def resend_verification():
    # Verification is by 6-digit email code only; links are no longer issued.
    return jsonify({'message': 'Use "Resend code" to get a new 6-digit verification code.', 'use_code': True}), 410

@auth_bp.route('/login', methods=['POST'])
@limiter.limit('20 per minute')
def login():
    data = request.get_json(silent=True) or {}
    identifier = (data.get('email') or data.get('identifier') or data.get('phone') or '').strip()
    password = data.get('password') or ''
    remember = bool(data.get('remember_me', False))

    if not identifier or not password:
        return jsonify({'message': 'Email or mobile number and password are required.'}), 400

    user = _find_user_by_identifier(identifier)
    # Same error for "no such user" and "wrong password" to prevent enumeration.
    if user is None or not user.check_password(password):
        return jsonify({'message': 'Incorrect email/mobile or password.'}), 401

    if not user.is_active:
        return jsonify({'message': 'Your account has been disabled. Contact support.'}), 403

    user.last_login = datetime.utcnow()
    db.session.commit()

    return jsonify({
        'token': _issue_token(user),
        'user': user.to_dict(),
    })


@auth_bp.route('/admin-login', methods=['POST'])
@limiter.limit('20 per minute')
def admin_login():
    data = request.get_json(silent=True) or {}
    identifier = (data.get('email') or data.get('identifier') or data.get('phone') or '').strip()
    password = data.get('password') or ''

    if not identifier or not password:
        return jsonify({'message': 'Email/Phone and password are required.'}), 400

    user = _find_user_by_identifier(identifier)
    if user is None or not user.check_password(password):
        return jsonify({'message': 'Incorrect email or password.'}), 401
    if not user.is_active:
        return jsonify({'message': 'Your account has been disabled.'}), 403
    if user.role != 'admin':
        return jsonify({'message': 'Access denied: Administrator privileges required.'}), 403

    user.last_login = datetime.utcnow()
    db.session.commit()

    return jsonify({
        'token': _issue_token(user),
        'user': user.to_dict(),
    })


@auth_bp.route('/send-login-otp', methods=['POST'])
@limiter.limit('6 per minute')
def send_login_otp():
    """Send a 6-digit OTP to email for passwordless sign-in."""
    data = request.get_json(silent=True) or {}
    identifier = (data.get('identifier') or data.get('email') or '').strip()
    if not identifier:
        return jsonify({'message': 'Please enter your registered email address.'}), 400

    user = _find_user_by_identifier(identifier)
    if not user:
        return jsonify({'message': 'No account found with this email. Please register first.',
                        'not_found': True}), 404

    if not user.is_active:
        return jsonify({'message': 'Your account has been disabled. Contact support.'}), 403

    if sb.is_configured():
        err = _sb_send(user.email)
        if err is not None:
            return err
        return jsonify({'message': f'A 6-digit verification code has been sent to {user.email}.',
                        'channel': 'email', 'destination_hint': user.email,
                        'cooldown_seconds': 60, 'verified_provider': 'supabase_auth'}), 200

    wait = _otp_cooldown(user, 'login_otp')
    if wait:
        return _cooldown_response(wait)
    raw_otp, _ = issue_supabase_otp(user, purpose='login_otp', email=user.email)
    try:
        send_otp_email(user.email, user.name, raw_otp, purpose='login')
    except MailError as exc:
        current_app.logger.error('Login OTP email failed for user %s: %s', user.id, exc)
        return jsonify({'message': 'We could not send the sign-in code right now. '
                                   'Please sign in with your password or try again later.',
                        'email_unavailable': True}), 503
    msg = f'A 6-digit verification code has been sent to {user.email}.'
    resp = {
        'message': msg,
        'channel': 'email',
        'destination_hint': user.email,
        'cooldown_seconds': 60,
        'verified_provider': 'supabase',
    }
    if current_app.config.get('DEV_RETURN_TOKEN'):
        resp['otp'] = raw_otp

    return jsonify(resp), 200


@auth_bp.route('/verify-login-otp', methods=['POST'])
@limiter.limit('10 per minute')
def verify_login_otp():
    """Verify 6-digit email OTP against Supabase."""
    data = request.get_json(silent=True) or {}
    identifier = (data.get('identifier') or data.get('email') or '').strip()
    raw_otp = (data.get('otp') or '').strip()

    if not identifier or not raw_otp:
        return jsonify({'message': 'Email and 6-digit OTP code are required.'}), 400

    user = _find_user_by_identifier(identifier)
    if not user:
        return jsonify({'message': 'Invalid verification code.'}), 400
    if not user.is_active:
        return jsonify({'message': 'Your account has been disabled. Contact support.'}), 403

    if sb.is_configured():
        ok, err = _sb_verify(user.email, raw_otp)
        if not ok:
            return err
        user.email_verified = True          # receiving the code proves the address
        user.last_login = datetime.utcnow()
        user.token_version = (user.token_version or 1) + 1
        db.session.commit()
        return jsonify({'message': 'Signed in successfully', 'verified_via_supabase': True,
                        'channel': 'email', 'user': user.to_dict(), 'token': _issue_token(user)}), 200

    result = verify_supabase_otp(user, raw_otp, purpose='login_otp', channel='email')
    if not result['success']:
        resp = {'message': result['message']}
        if result.get('mismatch'):
            resp['mismatch'] = True
            resp['attempts_remaining'] = result.get('attempts_remaining')
        if result.get('expired'):
            resp['expired'] = True
        return jsonify(resp), result['status_code']

    user.last_login = datetime.utcnow()
    user.token_version = (user.token_version or 1) + 1
    db.session.commit()

    return jsonify({
        'message': 'Signed in successfully via Supabase OTP',
        'verified_via_supabase': True,
        'channel': 'email',
        'user': user.to_dict(),
        'token': _issue_token(user),
    }), 200


@auth_bp.route('/logout', methods=['POST'])
@jwt_required()
def logout():
    """Sign out this session: its token stops working at once, even if a copy was kept.

    ``/logout-everywhere`` signs out every session for the account.
    """
    claims = get_jwt()
    jti, exp = claims.get('jti'), claims.get('exp')
    if jti:
        expires = datetime.utcfromtimestamp(exp) if exp else datetime.utcnow() + timedelta(days=30)
        try:
            db.session.add(AuthToken(user_id=int(claims['sub']) if str(claims.get('sub', '')).isdigit() else None,
                                     purpose=AuthToken.SIGNED_OUT, token_hash=AuthToken.signed_out_hash(jti),
                                     expires_at=expires))
            db.session.commit()
        except Exception:          # already recorded (double sign-out)
            db.session.rollback()
    return jsonify({'message': 'Logged out successfully'})


@auth_bp.route('/logout-everywhere', methods=['POST'])
@jwt_required()
def logout_everywhere():
    user = get_current_user()
    if user is None:
        return jsonify({'message': 'User not found'}), 404
    user.token_version = (user.token_version or 1) + 1
    db.session.commit()
    return jsonify({'message': 'All sessions signed out'})


@auth_bp.route('/me', methods=['GET'])
@jwt_required()
def me():
    user = get_current_user()
    claims = get_jwt()
    if user is None or not _token_ok(user, claims):
        return jsonify({'message': 'Session is no longer valid. '
                                    'Please sign in again.'}), 401
    return jsonify(user.to_dict())


@auth_bp.route('/me', methods=['PUT'])
@jwt_required()
def update_me():
    user = get_current_user()
    if user is None or not _token_ok(user, get_jwt()):
        return jsonify({'message': 'Session is no longer valid.'}), 401

    data = request.get_json(silent=True) or {}
    if data.get('name'):
        if len(data['name'].strip()) < 2:
            return jsonify({'message': 'Name is too short.'}), 400
        user.name = data['name'].strip()
    if data.get('phone') and PHONE_RE.match(data['phone'].strip()):
        user.phone = data['phone'].strip()
    db.session.commit()
    return jsonify(user.to_dict())


@auth_bp.route('/change-password', methods=['PUT'])
@jwt_required()
def change_password():
    user = get_current_user()
    if user is None or not _token_ok(user, get_jwt()):
        return jsonify({'message': 'Session is no longer valid.'}), 401

    data = request.get_json(silent=True) or {}
    if not user.has_password:
        return jsonify({'message': 'You sign in with Google, so there is no password to change.',
                        'no_password': True}), 400
    if not user.check_password(data.get('current_password') or ''):
        return jsonify({'message': 'Your current password is incorrect.'}), 400

    error = _validate_password(data.get('new_password') or '')
    if error:
        return jsonify({'message': error, 'field': 'new_password'}), 400
    if data.get('new_password') != data.get('confirm_password'):
        return jsonify({'message': 'New passwords do not match.'}), 400

    user.set_password(data['new_password'])
    db.session.commit()

    return jsonify({
        'message': 'Password updated. Please sign in again.',
        'token': _issue_token(user),
    })


@auth_bp.route('/forgot-password', methods=['POST'])
@limiter.limit('3 per minute')
def forgot_password():
    """Email a 6-digit code for resetting the password (same reply whether or not the account exists)."""
    data = request.get_json(silent=True) or {}
    email = (data.get('email') or '').strip().lower()
    if not EMAIL_RE.match(email):
        return jsonify({'message': 'Enter a valid email address.'}), 400
    generic = {'message': 'If an account exists for that email, we have sent a 6-digit '
                          'code to reset your password.', 'method': 'code'}
    user = User.query.filter_by(email=email).first()
    if user is None or not user.is_active:
        return jsonify(generic), 200
    if sb.is_configured():
        err = _sb_send(user.email)
        if err is not None and err[1] == 503:
            return err
        return jsonify(generic), 200
    wait = _otp_cooldown(user, 'reset_password_otp')
    if wait:
        return _cooldown_response(wait)
    raw_otp, _ = issue_supabase_otp(user, purpose='reset_password_otp', email=user.email)
    try:
        send_otp_email(user.email, user.name, raw_otp, purpose='reset')
    except MailNotConfigured:
        return jsonify({'message': 'Password reset email is temporarily unavailable. '
                                   'Please contact support.'}), 503
    except MailError as exc:
        current_app.logger.error('Password reset code email failed: %s', exc)
    resp = dict(generic)
    if current_app.config.get('DEV_RETURN_TOKEN'):
        resp['otp'] = raw_otp
    return jsonify(resp), 200

@auth_bp.route('/reset-password', methods=['POST'])
def reset_password():
    # Verification is by 6-digit email code only; links are no longer issued.
    return jsonify({'message': 'Reset links are no longer used. Request a 6-digit code on the Forgot Password page.', 'use_code': True}), 410

@auth_bp.route('/check-reset-token', methods=['POST'])
def check_reset_token():
    # Verification is by 6-digit email code only; links are no longer issued.
    return jsonify({'message': 'Reset links are no longer used. Request a 6-digit code on the Forgot Password page.', 'use_code': True}), 410

@auth_bp.route('/reset-password-code', methods=['POST'])
@limiter.limit('5 per minute')
def reset_password_with_code():
    """Reset a password with the 6-digit code Supabase emailed."""
    data = request.get_json(silent=True) or {}
    email = (data.get('email') or '').strip().lower()
    code = (data.get('otp') or data.get('code') or '').strip()
    new_password = data.get('new_password') or ''
    confirm = data.get('confirm_password') or ''
    if not email or not code:
        return jsonify({'message': 'Email and code are required.'}), 400
    error = _validate_password(new_password)
    if error:
        return jsonify({'message': error, 'field': 'new_password'}), 400
    if new_password != confirm:
        return jsonify({'message': 'Passwords do not match.'}), 400
    user = User.query.filter_by(email=email).first()
    if user is None or not user.is_active:
        return jsonify({'message': 'Incorrect or expired code.'}), 401
    if sb.is_configured():
        ok, err = _sb_verify(user.email, code)
        if not ok:
            return err
    else:
        result = verify_supabase_otp(user, code, purpose='reset_password_otp', channel='email')
        if not result['success']:
            return jsonify({'message': result['message']}), result['status_code']
    user.set_password(new_password)      # signs out every other session
    user.email_verified = True
    db.session.commit()
    return jsonify({'message': 'PASSWORD RESET SUCCESSFUL'})


# --------------------------------------------------------------------------
# Continue with Google / mobile number + SMS code (both sign in AND sign up)
# --------------------------------------------------------------------------
from ..utils import google_auth, sms as sms_util           # noqa: E402
from ..models.models import PHONE_EMAIL_DOMAIN               # noqa: E402

PHONE_OTP_PURPOSE = 'phone_otp'
PHONE_OTP_TTL = timedelta(minutes=10)
PHONE_OTP_MAX_ATTEMPTS = 5
PHONE_OTP_COOLDOWN = 60
PHONE_OTP_PER_HOUR = 5
MOBILE_RE = re.compile(r'^[6-9]\d{9}$')


def _signed_in(user, status=200, **extra):
    user.last_login = datetime.utcnow()
    db.session.commit()
    return jsonify({'token': _issue_token(user), 'user': user.to_dict(), **extra}), status


@auth_bp.route('/options', methods=['GET'])
def auth_options():
    """Public: which sign-in methods are switched on (no secrets)."""
    resp = jsonify({
        'google_client_id': google_auth.client_id(),
        'phone_otp': bool(sms_util.otp_provider()) or bool(current_app.config.get('DEV_RETURN_TOKEN')),
    })
    resp.headers['Cache-Control'] = 'public, s-maxage=60'
    return resp


@auth_bp.route('/google', methods=['POST'])
@limiter.limit('20 per minute')
def google_sign_in():
    """Sign in or sign up with a Google ID token. Google has verified the email."""
    data = request.get_json(silent=True) or {}
    try:
        g = google_auth.verify_credential(data.get('credential'))
    except google_auth.GoogleAuthError as exc:
        status = 503 if 'not set up' in str(exc) or 'reach Google' in str(exc) else 401
        return jsonify({'message': str(exc)}), status
    user = User.query.filter(func.lower(User.email) == g['email']).first()
    if user is not None:
        if user.role == 'admin':
            return jsonify({'message': 'Admin accounts sign in on the admin login page.'}), 403
        if not user.is_active:
            return jsonify({'message': 'Your account has been disabled. Contact support.'}), 403
        if not user.email_verified and user.has_password:
            # The email was never proven, so whoever set this password may not own
            # it. Google has now proven the owner: the old password stops working.
            user.clear_password()
        user.email_verified = True
        if g.get('picture') and (not user.avatar or 'googleusercontent.com' in user.avatar):
            user.avatar = g['picture'][:500]
        if not user.name and g.get('name'):
            user.name = g['name'][:120]
        return _signed_in(user, provider='google')
    user = User(name=(g['name'] or g['email'].split('@')[0])[:120], email=g['email'],
                password_hash=User.NO_PASSWORD,
                role='customer', email_verified=True,
                avatar=(g.get('picture') or None) and g['picture'][:500])
    db.session.add(user)
    db.session.flush()
    return _signed_in(user, status=201, provider='google', new_user=True)


def _clean_mobile(raw):
    m = normalize_phone(str(raw or ''))
    return m if MOBILE_RE.match(m) else None


def _phone_user(mobile):
    return (User.query.filter(db.or_(User.phone == mobile, User.phone == f'+91{mobile}',
                                     User.phone == f'+91 {mobile}', User.phone == f'91{mobile}',
                                     User.phone == f'0{mobile}'))
            .order_by(User.id).first())


@auth_bp.route('/phone/send', methods=['POST'])
@limiter.limit('5 per minute')
def phone_send_code():
    """Text a 6-digit code to a mobile number (works for new and existing customers)."""
    data = request.get_json(silent=True) or {}
    mobile = _clean_mobile(data.get('phone'))
    if not mobile:
        return jsonify({'message': 'Enter a valid 10-digit mobile number (starts with 6, 7, 8 or 9).'}), 400
    dev = bool(current_app.config.get('DEV_RETURN_TOKEN'))
    if not sms_util.otp_provider() and not dev:
        return jsonify({'message': 'Sign-in with mobile number is not available yet. Please use Google or email.',
                        'phone_unavailable': True}), 503
    user = _phone_user(mobile)
    if user is not None and user.role == 'admin':
        return jsonify({'message': 'Admin accounts sign in on the admin login page.'}), 403
    now = datetime.utcnow()
    recent = (AuthToken.query.filter_by(purpose=PHONE_OTP_PURPOSE, phone=mobile)
              .filter(AuthToken.created_at > now - timedelta(hours=1))
              .order_by(AuthToken.created_at.desc()).all())
    if recent:
        wait = int(PHONE_OTP_COOLDOWN - (now - recent[0].created_at).total_seconds())
        if wait > 0:
            return _cooldown_response(wait)
    if len(recent) >= PHONE_OTP_PER_HOUR:
        return jsonify({'message': 'Too many codes requested for this number. Please try again in an hour.'}), 429

    from ..utils.otp import generate_otp
    code, code_hash = generate_otp()
    # Older unused codes for this number stop working.
    AuthToken.query.filter_by(purpose=PHONE_OTP_PURPOSE, phone=mobile, used_at=None).update({'used_at': now})
    token = AuthToken(user_id=user.id if user else None, purpose=PHONE_OTP_PURPOSE,
                      token_hash=AuthToken.generate()[1], phone=mobile, phone_otp_hash=code_hash,
                      phone_otp_attempts=0, phone_otp_last_sent_at=now, expires_at=now + PHONE_OTP_TTL)
    db.session.add(token)
    try:
        provider = sms_util.send_otp_sms(mobile, code)
    except sms_util.SmsError as exc:
        db.session.rollback()
        current_app.logger.error('OTP SMS failed for ...%s: %s', mobile[-4:], exc)
        return jsonify({'message': 'We could not send the SMS right now. Please try again in a minute, '
                                   'or continue with Google or email.'}), 503
    db.session.commit()
    resp = {'message': f'We sent a 6-digit code to +91 {mobile[:5]} {mobile[5:]}.',
            'cooldown_seconds': PHONE_OTP_COOLDOWN, 'phone': mobile}
    if dev and provider == 'dev':
        resp['otp'] = code
    return jsonify(resp), 200


@auth_bp.route('/phone/verify', methods=['POST'])
@limiter.limit('10 per minute')
def phone_verify_code():
    """Check the SMS code; sign in, or create the account (name required) for a new number."""
    from ..utils.otp import verify_tp_otp
    data = request.get_json(silent=True) or {}
    mobile = _clean_mobile(data.get('phone'))
    code = re.sub(r'\D', '', str(data.get('otp') or ''))
    if not mobile or len(code) != 6:
        return jsonify({'message': 'Enter the 6-digit code we sent to your mobile.'}), 400
    now = datetime.utcnow()
    token = (AuthToken.query.filter_by(purpose=PHONE_OTP_PURPOSE, phone=mobile, used_at=None)
             .order_by(AuthToken.created_at.desc()).first())
    if token is None or token.expires_at < now:
        return jsonify({'message': 'This code has expired. Tap "Resend code" to get a new one.', 'expired': True}), 400
    if (token.phone_otp_attempts or 0) >= PHONE_OTP_MAX_ATTEMPTS:
        token.used_at = now
        db.session.commit()
        return jsonify({'message': 'Too many incorrect attempts. Please request a new code.', 'expired': True}), 429
    if not verify_tp_otp(code, token.phone_otp_hash or ''):
        token.phone_otp_attempts = (token.phone_otp_attempts or 0) + 1
        db.session.commit()
        left = max(0, PHONE_OTP_MAX_ATTEMPTS - token.phone_otp_attempts)
        return jsonify({'message': f'Incorrect code. {left} attempt{"s" if left != 1 else ""} left.',
                        'mismatch': True, 'attempts_remaining': left}), 401

    user = _phone_user(mobile)
    if user is not None:
        if user.role == 'admin':
            return jsonify({'message': 'Admin accounts sign in on the admin login page.'}), 403
        if not user.is_active:
            return jsonify({'message': 'Your account has been disabled. Contact support.'}), 403
        token.used_at = now
        user.phone_verified = True
        return _signed_in(user, provider='phone')

    # New customer: the code is correct but we need their name first (code stays valid).
    name = (data.get('name') or '').strip()
    if len(name) < 2:
        return jsonify({'message': 'Welcome! Enter your name to create your account.', 'needs_name': True}), 422
    token.used_at = now
    user = User(name=name[:120], email=f'{mobile}@{PHONE_EMAIL_DOMAIN}', phone=mobile,
                password_hash=User.NO_PASSWORD,
                role='customer', email_verified=False, phone_verified=True)
    db.session.add(user)
    db.session.flush()
    return _signed_in(user, status=201, provider='phone', new_user=True)
