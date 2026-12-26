"""Server-side management commands.

These replace the old public /api/admin/setup and /api/admin/reset endpoints.
They run only on a machine that holds the database credentials, e.g.:

    flask --app run.py init-db
    ADMIN_EMAIL=owner@example.com ADMIN_PASSWORD='...' flask --app run.py create-admin
    flask --app run.py set-admin-password

PRINTHEAVEN has exactly one administrator account.
"""
import os
import getpass
import click
from .extensions import db


def _validate_admin_password(password):
    from .routes.auth import _validate_password
    error = _validate_password(password)
    if error:
        return error
    if len(password) < 12:
        return 'Admin password must be at least 12 characters.'
    return None


def _read_password(prompt_confirm=True):
    password = os.environ.get('ADMIN_PASSWORD')
    if password:
        return password
    password = getpass.getpass('Admin password: ')
    if prompt_confirm and getpass.getpass('Repeat password: ') != password:
        raise click.ClickException('Passwords do not match.')
    return password


def register_cli(app):
    @app.cli.command('init-db')
    def init_db():
        """Create missing tables and add missing nullable columns.

        Purely additive: never drops, renames or changes existing columns or data.
        """
        from . import models  # noqa: F401  (register every model)
        db.create_all()
        added = add_missing_columns()
        click.echo('Missing tables created; existing data untouched.')
        for item in added:
            click.echo(f'  added column {item}')

    @app.cli.command('create-admin')
    @click.option('--email', default=lambda: os.environ.get('ADMIN_EMAIL', ''),
                  help='Admin email (or set ADMIN_EMAIL).')
    @click.option('--name', default='PRINTHEAVEN Admin')
    @click.option('--promote-existing', is_flag=True,
                  help='Promote an existing account with this email to admin.')
    def create_admin(email, name, promote_existing):
        """Create the single administrator account."""
        from .models import User
        email = (email or '').strip().lower()
        if not email:
            raise click.ClickException('Provide --email or set ADMIN_EMAIL.')

        admins = User.query.filter_by(role='admin').all()
        others = [a for a in admins if a.email.lower() != email]
        if others:
            raise click.ClickException(
                'An administrator already exists ('
                + ', '.join(a.email for a in others)
                + '). PRINTHEAVEN allows exactly one. Run `demote-extra-admins` '
                  'first if you are replacing it.')

        user = User.query.filter(db.func.lower(User.email) == email).first()
        if user and user.role == 'admin':
            raise click.ClickException(
                f'{email} is already the administrator. Use set-admin-password to rotate its password.')
        if user and not promote_existing:
            raise click.ClickException(
                f'An account with {email} exists. Re-run with --promote-existing to make it the admin.')

        password = _read_password()
        error = _validate_admin_password(password)
        if error:
            raise click.ClickException(error)

        if user is None:
            user = User(name=name, email=email, password_hash='!')
            db.session.add(user)
        user.role = 'admin'
        user.is_active = True
        user.email_verified = True
        user.set_password(password)
        db.session.commit()
        click.echo(f'Administrator ready: {email}')

    @app.cli.command('purge-old-data')
    def purge_old_data_cmd():
        """Delete personal data past its retention period (services/retention.py)."""
        from .services.retention import purge_old_data
        for kind, n in purge_old_data().items():
            click.echo(f'{kind}: {n} removed')

    @app.cli.command('set-admin-password')
    def set_admin_password():
        """Rotate the administrator's password and sign out all its sessions."""
        from .models import User
        admins = User.query.filter_by(role='admin').all()
        if len(admins) != 1:
            raise click.ClickException(
                f'Expected exactly one administrator, found {len(admins)}. '
                'Run `list-admins` to inspect.')
        password = _read_password()
        error = _validate_admin_password(password)
        if error:
            raise click.ClickException(error)
        admins[0].set_password(password)   # also bumps token_version
        db.session.commit()
        click.echo(f'Password rotated for {admins[0].email}; existing sessions signed out.')

    @app.cli.command('list-admins')
    def list_admins():
        """List every account holding a staff/admin role."""
        from .models import User
        rows = User.query.filter(User.role != 'customer').all()
        if not rows:
            click.echo('No administrator accounts.')
        for u in rows:
            click.echo(f'{u.id}\t{u.email}\trole={u.role}\tactive={u.is_active}')

    @app.cli.command('demote-extra-admins')
    @click.option('--keep', required=True, help='Email of the one admin to keep.')
    @click.confirmation_option(prompt='Every other admin/staff account becomes a customer. Continue?')
    def demote_extra_admins(keep):
        """Enforce the single-admin rule: demote every other staff account."""
        from .models import User
        keep = keep.strip().lower()
        keeper = User.query.filter(db.func.lower(User.email) == keep,
                                   User.role == 'admin').first()
        if keeper is None:
            raise click.ClickException(f'{keep} is not an administrator.')
        changed = 0
        for u in User.query.filter(User.role != 'customer', User.id != keeper.id):
            u.role = 'customer'
            u.token_version = (u.token_version or 1) + 1
            changed += 1
        db.session.commit()
        click.echo(f'Demoted {changed} account(s). {keep} is the only administrator.')


# Columns introduced after the first production deployment. Each is nullable,
# so adding it never touches existing rows.
ADDITIVE_COLUMNS = {
    'cart_items': {'front_preview': 'TEXT', 'back_preview': 'TEXT'},
    'order_items': {'front_preview': 'TEXT', 'back_preview': 'TEXT', 'variant_id': 'INTEGER'},
}


def add_missing_columns():
    from sqlalchemy import inspect, text
    inspector = inspect(db.engine)
    added = []
    with db.engine.begin() as conn:
        for table, columns in ADDITIVE_COLUMNS.items():
            if not inspector.has_table(table):
                continue
            existing = {c['name'] for c in inspector.get_columns(table)}
            for name, sql_type in columns.items():
                if name not in existing:
                    conn.execute(text(f'ALTER TABLE {table} ADD COLUMN {name} {sql_type}'))
                    added.append(f'{table}.{name}')
    return added
