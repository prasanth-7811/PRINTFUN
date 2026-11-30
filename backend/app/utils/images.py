"""Validation for image references stored with carts and orders.

Accepted:
  * our own uploads: /uploads/... (dev) or the configured S3/CDN URL
  * PNG/JPEG data URLs, size-capped (used when cloud storage is not configured)
Anything else (arbitrary external URLs, SVG, scripts) is rejected.
"""
import base64
import os
from urllib.parse import urlsplit
from flask import current_app

MAX_DATA_URL_BYTES = 3 * 1024 * 1024
DATA_PREFIXES = ('data:image/png;base64,', 'data:image/jpeg;base64,', 'data:image/jpg;base64,')


class ImageRefError(ValueError):
    pass


def _storage_hosts():
    hosts = set()
    bucket = current_app.config.get('AWS_S3_BUCKET')
    if bucket:
        hosts.add(f"{bucket}.s3.{current_app.config.get('AWS_REGION')}.amazonaws.com")
    public = os.environ.get('AWS_S3_PUBLIC_URL')
    if public:
        hosts.add(urlsplit(public).netloc)
    return hosts


def clean_image_ref(value, max_bytes=MAX_DATA_URL_BYTES):
    if value in (None, ''):
        return None
    if not isinstance(value, str):
        raise ImageRefError('Image must be a URL or data URL.')
    value = value.strip()
    if value.startswith('/uploads/') and '..' not in value:
        return value[:500]
    if value.startswith('https://'):
        if urlsplit(value).netloc in _storage_hosts():
            return value[:1000]
        raise ImageRefError('Images must be uploaded through PRINTHEAVEN.')
    if value.startswith(DATA_PREFIXES):
        payload = value.split(',', 1)[1]
        if len(payload) * 3 // 4 > max_bytes:
            raise ImageRefError(f'Image is too large (max {max_bytes // (1024 * 1024)} MB).')
        try:
            raw = base64.b64decode(payload, validate=True)
        except Exception:
            raise ImageRefError('Image data is malformed.')
        if not (raw.startswith(b'\x89PNG') or raw.startswith(b'\xff\xd8')):
            raise ImageRefError('Only PNG or JPEG images are allowed.')
        return value
    raise ImageRefError('Only PNG or JPEG images are allowed.')
