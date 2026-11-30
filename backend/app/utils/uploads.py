import os
import uuid
from flask import current_app
from werkzeug.utils import secure_filename
from PIL import Image


ALLOWED_EXTENSIONS = {'png', 'jpg', 'jpeg'}
ALLOWED_FORMATS = {'PNG': 'image/png', 'JPEG': 'image/jpeg'}
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_PIXELS = 60_000_000   # guards against decompression bombs


class StorageNotConfigured(RuntimeError):
    """Production has no persistent file storage configured."""


def allowed_file(filename):
    return '.' in filename and filename.rsplit('.', 1)[1].lower() in ALLOWED_EXTENSIONS


def save_upload(file, subfolder='designs'):
    """Validate an uploaded PNG/JPEG and store it.

    Production requires S3-compatible storage: a serverless filesystem is
    temporary, so a "saved" local file would silently disappear.
    """
    if not file or not allowed_file(file.filename or ''):
        raise ValueError('File type not allowed. Use PNG, JPG, or JPEG.')

    use_s3 = current_app.config.get('USE_S3')
    if current_app.config.get('IS_PRODUCTION') and not use_s3:
        raise StorageNotConfigured('File storage is not configured. Set the AWS_S3_* variables.')

    data = file.read()
    if len(data) > MAX_UPLOAD_BYTES:
        raise ValueError('File is too large (maximum 10 MB).')

    # Verify the content really is a PNG/JPEG, whatever the extension says.
    import io
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    try:
        with Image.open(io.BytesIO(data)) as img:
            img.verify()
        with Image.open(io.BytesIO(data)) as img:
            fmt = img.format
            width, height = img.size
    except Exception:
        raise ValueError('Invalid image file.')
    if fmt not in ALLOWED_FORMATS:
        raise ValueError('File type not allowed. Use PNG, JPG, or JPEG.')

    ext = 'png' if fmt == 'PNG' else 'jpg'
    stem = secure_filename(os.path.splitext(file.filename)[0])[:60] or 'image'
    key = f"{subfolder}/{uuid.uuid4().hex}_{stem}.{ext}"

    if use_s3:
        try:
            return upload_bytes_to_s3(data, key, ALLOWED_FORMATS[fmt]), width, height
        except Exception as exc:          # bad keys, bucket policy, network...
            current_app.logger.error('S3 upload failed: %s', exc)
            raise StorageNotConfigured('File storage is temporarily unavailable.') from exc

    path = os.path.join(current_app.config['UPLOAD_FOLDER'], *key.split('/'))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as fh:
        fh.write(data)
    return f"/uploads/{key}", width, height


def upload_bytes_to_s3(data, key, content_type):
    import boto3
    cfg = current_app.config
    kwargs = dict(aws_access_key_id=cfg['AWS_ACCESS_KEY_ID'],
                  aws_secret_access_key=cfg['AWS_SECRET_ACCESS_KEY'],
                  region_name=cfg['AWS_REGION'])
    endpoint = os.environ.get('AWS_S3_ENDPOINT_URL')   # S3-compatible (R2, Spaces, ...)
    if endpoint:
        kwargs['endpoint_url'] = endpoint
    s3 = boto3.client('s3', **kwargs)
    bucket = cfg['AWS_S3_BUCKET']
    # No ACL: make the bucket (or a CDN in front of it) publicly readable via
    # bucket policy, since many buckets disable ACLs entirely.
    s3.put_object(Bucket=bucket, Key=key, Body=data, ContentType=content_type,
                  CacheControl='public, max-age=31536000, immutable')
    public_base = os.environ.get('AWS_S3_PUBLIC_URL')
    if public_base:
        return f"{public_base.rstrip('/')}/{key}"
    return f"https://{bucket}.s3.{cfg['AWS_REGION']}.amazonaws.com/{key}"
