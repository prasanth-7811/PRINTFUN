import os
from flask import Flask, jsonify, send_from_directory
from sqlalchemy import event
from .extensions import db, jwt, migrate, cors, limiter
from .config.settings import config


def _check_production_secrets(app):
    """Refuse to start in production with the placeholder secrets.

    With the default JWT secret anyone could mint an administrator token, so a
    misconfigured deployment must fail loudly instead of serving traffic.
    """
    if not app.config.get('IS_PRODUCTION'):
        return
    insecure = set(app.config.get('INSECURE_DEFAULT_SECRETS', ()))
    jwt_secret = app.config.get('JWT_SECRET_KEY')
    if not jwt_secret or jwt_secret in insecure:
        raise RuntimeError('Refusing to start in production: set a strong JWT_SECRET')
    # SECRET_KEY only signs Flask sessions, which this API does not use.
    secret = app.config.get('SECRET_KEY')
    if not secret or secret in insecure:
        app.logger.warning('SECRET_KEY is not set to a strong value; set it in the environment.')


def _register_jwt_checks():
    """Reject tokens for deleted or disabled accounts, or issued before the
    account's current token_version (password change, logout-everywhere).

    Running in the blocklist loader applies this to every @jwt_required route,
    customer and admin alike.
    """
    from .models import User

    @jwt.token_in_blocklist_loader
    def _token_revoked(_jwt_header, jwt_payload):
        try:
            user = db.session.get(User, int(jwt_payload.get('sub')))
        except (TypeError, ValueError):
            return True
        if user is None or not user.is_active:
            return True
        if jwt_payload.get('tv') != user.token_version:
            return True
        # This one session was signed out (POST /api/auth/logout).
        from .models import AuthToken
        jti = jwt_payload.get('jti')
        return bool(jti) and AuthToken.query.filter_by(
            purpose=AuthToken.SIGNED_OUT, token_hash=AuthToken.signed_out_hash(jti)).first() is not None

    @jwt.revoked_token_loader
    def _revoked_response(_jwt_header, _jwt_payload):
        return jsonify({'message': 'Session is no longer valid. Please sign in again.'}), 401


def create_app(config_name=None):
    app = Flask(__name__)
    config_name = config_name or os.environ.get('FLASK_ENV', 'development')
    app.config.from_object(config.get(config_name, config['default']))
    _check_production_secrets(app)

    os.makedirs(app.config['UPLOAD_FOLDER'], exist_ok=True)

    db.init_app(app)
    jwt.init_app(app)
    _register_jwt_checks()
    migrate.init_app(app, db)
    # The site calls its API on the same origin; only our own domains may call it cross-origin.
    origins = [o.strip() for o in (os.environ.get('CORS_ORIGINS') or '').split(',') if o.strip()] or [
        'https://www.printheaven.co.in', 'https://printheaven.co.in',
        *([] if app.config.get('IS_PRODUCTION') else [
            app.config.get('FRONTEND_URL') or 'http://localhost:5173',
            'http://localhost:5173', 'http://127.0.0.1:5173'])]
    cors.init_app(app, resources={r'/api/*': {'origins': origins}})
    # Rate limiting guards every auth endpoint against brute-force attempts.
    limiter.storage_uri = app.config.get('RATELIMIT_STORAGE_URI', 'memory://')
    limiter.enabled = bool(app.config.get('RATELIMIT_ENABLED', True))
    limiter.init_app(app)

    # Behind Supabase's PgBouncer pooler a connection is reused across
    # unrelated requests, so session-level state (prepared statements, cursors,
    # GUCs) must be cleared before it goes back. Registered once the engine
    # exists; empty unless the URI is a pooled one.
    for name, listener in (app.config.get('POOL_RESET_EVENTS') or {}).items():
        with app.app_context():
            event.listen(db.engine.pool, name, listener)

    from .routes.auth import auth_bp
    from .routes.products import products_bp
    from .routes.cart import cart_bp
    from .routes.orders import orders_bp
    from .routes.payments import payments_bp
    from .routes.designs import designs_bp
    from .routes.coupons import coupons_bp
    from .routes.reviews import reviews_bp
    from .routes.enquiries import enquiries_bp
    from .routes.admin import admin_bp
    from .routes.wishlist import wishlist_bp
    from .routes.notifications import notifications_bp
    from .routes.addresses import addresses_bp
    from .routes.users import users_bp
    from .routes.account import account_bp, cron_bp

    app.register_blueprint(auth_bp, url_prefix='/api/auth')
    app.register_blueprint(products_bp, url_prefix='/api/products')
    # Vercel rewrites /sitemap.xml to this function with the original path.
    from .routes.products import sitemap
    app.add_url_rule('/sitemap.xml', 'sitemap_root', sitemap)
    app.register_blueprint(cart_bp, url_prefix='/api/cart')
    app.register_blueprint(orders_bp, url_prefix='/api/orders')
    app.register_blueprint(payments_bp, url_prefix='/api/payments')
    app.register_blueprint(designs_bp, url_prefix='/api/designs')
    app.register_blueprint(coupons_bp, url_prefix='/api/coupons')
    app.register_blueprint(reviews_bp, url_prefix='/api/reviews')
    app.register_blueprint(enquiries_bp, url_prefix='/api/enquiries')
    app.register_blueprint(admin_bp, url_prefix='/api/admin')
    app.register_blueprint(wishlist_bp, url_prefix='/api/wishlist')
    app.register_blueprint(notifications_bp, url_prefix='/api/notifications')
    app.register_blueprint(addresses_bp, url_prefix='/api/addresses')
    app.register_blueprint(users_bp, url_prefix='/api/users')
    app.register_blueprint(account_bp, url_prefix='/api/account')
    app.register_blueprint(cron_bp, url_prefix='/api/cron')

    from .cli import register_cli
    register_cli(app)

    # Local-disk uploads (development only — production requires S3, see
    # utils/uploads.py). Served at the same /uploads/... path save_upload returns.
    @app.route('/uploads/<path:filename>')
    def serve_upload(filename):
        return send_from_directory(app.config['UPLOAD_FOLDER'], filename)

    @app.errorhandler(404)
    def not_found(e):
        return jsonify({'message': 'Resource not found'}), 404

    @app.errorhandler(400)
    def bad_request(e):
        return jsonify({'message': 'Bad request'}), 400

    @app.errorhandler(413)
    def too_large(e):
        return jsonify({'message': 'File is too large (maximum 20 MB).'}), 413

    @app.errorhandler(500)
    def server_error(e):
        return jsonify({'message': 'Internal server error'}), 500

    @app.route('/api')
    @app.route('/api/')
    @app.route('/api/health')
    def health():
        return jsonify({'status': 'ok', 'service': 'printheaven-api', 'brand': 'PRINTHEAVEN'})

    return app
