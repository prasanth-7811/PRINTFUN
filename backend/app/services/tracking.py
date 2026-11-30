"""Order tracking helpers: courier links, slim payloads for live polling."""
from urllib.parse import quote

# Courier tracking pages that accept the AWB/consignment number in the URL.
# For any other courier the admin can paste the full https tracking URL into
# the tracking ID field and it is used as the link directly.
COURIER_TRACKING_URLS = {
    'delhivery': 'https://www.delhivery.com/track/package/{id}',
    'shiprocket': 'https://shiprocket.co/tracking/{id}',
    'blue dart': 'https://www.bluedart.com/web/guest/trackdartresult?trackFor=0&trackNo={id}',
    'bluedart': 'https://www.bluedart.com/web/guest/trackdartresult?trackFor=0&trackNo={id}',
}
KNOWN_COURIERS = ['Delhivery', 'Shiprocket', 'Blue Dart', 'DTDC', 'India Post', 'Professional Couriers',
                  'ST Courier', 'Xpressbees', 'Ekart', 'Other']

# Statuses after which an order no longer changes on its own.
FINAL_STATUSES = ('delivered', 'cancelled')


def tracking_url(courier, tracking_id):
    tid = (tracking_id or '').strip()
    if not tid:
        return None
    if tid.startswith('https://'):
        return tid
    template = COURIER_TRACKING_URLS.get((courier or '').strip().lower())
    return template.format(id=quote(tid, safe='')) if template else None


def _product_name(item):
    snap = item.product_snapshot or {}
    return snap.get('name') or (item.product.name if item.product else 'Custom garment')


def colour_image(item):
    """Supplier photo for the colour that was bought, falling back to the first image."""
    snap = item.product_snapshot or {}
    for source in ((snap.get('variant') or {}).get('colours') or [], snap.get('colours') or []):
        for c in source:
            if isinstance(c, dict) and c.get('name') == item.colour and c.get('image'):
                return c['image']
    images = (snap.get('variant') or {}).get('images') or snap.get('images') or []
    return images[0] if images else None


def _thumb(item):
    """A small image for lists: previews only when they are URLs (never inline data)."""
    for ref in (item.front_preview, item.back_preview):
        if ref and not ref.startswith('data:'):
            return ref
    return colour_image(item)


def order_tracking(order):
    """Everything a tracking screen needs, without artwork data (cheap to poll)."""
    return {
        'id': order.id,
        'order_number': order.order_number,
        'status': order.status,
        'payment_status': order.payment_status,
        'payment_method': order.payment_method,
        'tracking_id': order.tracking_id,
        'courier': order.courier,
        'tracking_url': tracking_url(order.courier, order.tracking_id),
        'estimated_delivery': order.estimated_delivery,
        'status_history': [h.to_dict() for h in order.status_history],
        'is_final': order.status in FINAL_STATUSES,
        'total': float(order.total),
        'created_at': order.created_at.isoformat(),
        'updated_at': order.updated_at.isoformat(),
    }


def order_summary(order, admin=False):
    """Slim order for lists (no designs/previews as data)."""
    addr = order.address_snapshot or {}
    out = {
        **order_tracking(order),
        'subtotal': float(order.subtotal), 'delivery': float(order.delivery or 0),
        'discount': float(order.discount or 0),
        'items': [{
            'id': i.id,
            'product': {'name': _product_name(i), 'images': [t] if (t := _thumb(i)) else []},
            'colour': i.colour, 'colour_hex': i.colour_hex, 'sizes': i.sizes,
            'total': float(i.total or 0),
        } for i in order.items],
        'item_count': sum(sum(v for v in (i.sizes or {}).values() if v) for i in order.items),
        'open_design_requests': order.design_requests.filter_by(status='open').count(),
    }
    if admin:
        out['address'] = {k: addr.get(k) for k in ('full_name', 'phone', 'email', 'city', 'state', 'pincode')}
    return out
