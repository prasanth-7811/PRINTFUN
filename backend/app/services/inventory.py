"""Stock reservation.

Stock is enforced for every (variant, colour, size) combination the admin has
an inventory row for. Combinations without a row are treated as untracked
(made to order) and never block a sale — the admin opts a combination into
stock control by creating its row on the Inventory page.
"""
from ..models import Inventory


class OutOfStock(ValueError):
    pass


def _row(product_id, variant_id, colour, size, lock=False):
    q = Inventory.query.filter_by(product_id=product_id, variant_id=variant_id,
                                  colour=colour, size=size)
    if lock:
        q = q.with_for_update()
    return q.first()


def reserve(lines):
    """Check and decrement stock for priced quote lines (inside the order
    transaction). Raises OutOfStock without changing anything if any line is short."""
    plan = []
    for line in lines:
        variant_id = line['variant'].id if line['variant'] is not None else None
        colour = line['cart_item'].colour
        for size, qty in line['sizes'].items():
            row = _row(line['product'].id, variant_id, colour, size, lock=True)
            if row is None:
                continue
            if row.stock < qty:
                name = line['product'].name
                left = max(row.stock, 0)
                raise OutOfStock(f'Only {left} left of {name} ({colour}, {size}).'
                                 if left else f'{name} ({colour}, {size}) is out of stock.')
            plan.append((row, qty))
    for row, qty in plan:
        row.stock -= qty


def release(order):
    """Return an order's tracked stock (on cancellation)."""
    for item in order.items:
        for size, qty in (item.sizes or {}).items():
            row = _row(item.product_id, item.variant_id, item.colour, size, lock=True)
            if row is not None and qty:
                row.stock += int(qty)
