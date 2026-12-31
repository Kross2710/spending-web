"""Shared CSV schema and atomic transactions for the tracker and dashboard."""
import csv
import fcntl
import os
import re
import shutil
import tempfile
from contextlib import contextmanager
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

LEGACY = ('date', 'merchant', 'amount', 'currency', 'category', 'source', 'bank')
COLUMNS = (*LEGACY, 'type', 'ref')
INCOMING = frozenset({'income', 'refund', 'repayment', 'pending', 'excluded'})


def read(path):
    try:
        stream = Path(path).open(newline='', encoding='utf-8-sig')
    except FileNotFoundError:
        return []
    with stream:
        reader = csv.DictReader(stream)
        if not {'date', 'merchant', 'amount', 'currency', 'category', 'source'} <= set(reader.fieldnames or ()):
            raise ValueError('Unrecognized ledger schema')
        if set(reader.fieldnames or ()) - set(COLUMNS):
            raise ValueError('Unknown ledger columns; refusing to silently drop data')
        rows = []
        for row in reader:
            if None in row or any(v is None for v in row.values()):
                raise ValueError('Malformed ledger row')
            row = {key: row.get(key, '') for key in COLUMNS}
            row['type'] = row['type'] or 'spend'
            if row['type'] not in INCOMING | {'spend'}:
                raise ValueError('Unknown transaction type')
            rows.append(row)
        return rows


@contextmanager
def locked(path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor = os.open(path.with_name(path.name + '.lock'), os.O_CREAT | os.O_RDWR, 0o600)
    with os.fdopen(descriptor, 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield path


def write(path, rows):
    """Call under locked(); write in the same directory so the rename is atomic."""
    path = Path(path)
    with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, encoding='utf-8', newline='', delete=False) as out:
        temporary = Path(out.name)
        try:
            writer = csv.DictWriter(out, fieldnames=COLUMNS)
            writer.writeheader()
            writer.writerows(rows)
            out.flush()
            os.fsync(out.fileno())
            out.close()
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def migrate(path):
    """Preserve the pre-extension CSV once before migrating a live ledger."""
    with locked(path) as path:
        rows = read(path)
        if path.exists():
            with path.open(encoding='utf-8-sig', newline='') as stream:
                if tuple(next(csv.reader(stream))) == COLUMNS:
                    return False
            backup = path.with_name(path.name + '.pre-income')
            if not backup.exists():
                with path.open('rb') as src, os.fdopen(os.open(backup, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'wb') as dst:
                    shutil.copyfileobj(src, dst)
        write(path, rows)
        return True


def normalize_name(value):
    return ' '.join(re.sub(r'[*./,\-()&]+', ' ', value or '').lower().split())


def duplicate(left, right):
    if left['type'] in INCOMING and right['type'] in INCOMING:
        return (left['bank'], left['ref']) == (right['bank'], right['ref'])
    if left['type'] != 'spend' or right['type'] != 'spend':
        return False
    if left['ref'] and right['ref']:
        return (left['bank'], left['ref']) == (right['bank'], right['ref'])
    return (left['date'], normalize_name(left['merchant']), left['amount'], left['currency']) == (right['date'], normalize_name(right['merchant']), right['amount'], right['currency'])


def append_many(path, entries):
    entries = [{k: str(r.get(k, '')).strip() for k in COLUMNS} for r in entries]
    for row in entries:
        row['type'] = row['type'] or 'spend'
        row['currency'] = row['currency'].upper()
        if row['type'] == 'spend':
            continue
        if row['type'] not in INCOMING or row['bank'] != 'MBB' or row['currency'] != 'VND' or not row['ref']:
            raise ValueError('Incoming transaction requires MB, VND and a stable reference')
        date.fromisoformat(row['date'])
        try:
            amount = Decimal(row['amount'])
            if not amount.is_finite() or amount <= 0 or amount != amount.to_integral_value():
                raise ValueError('Incoming amount must be positive whole VND')
        except InvalidOperation as exc:
            raise ValueError('Invalid incoming amount') from exc
    with locked(path) as path:
        rows = read(path)
        added = []
        for row in entries:
            if not any(duplicate(old, row) for old in rows):
                rows.append(row)
                added.append(row)
        if added:
            write(path, rows)
        return added


def append(path, row):
    return bool(append_many(path, [row]))


def add(path, merchant, amount, row_date, category, bank, source=''):
    """Append a manually entered spend row (dashboard quick-add)."""
    merchant = str(merchant).strip()
    category = str(category).strip()
    bank = str(bank).strip()
    if not merchant or not category or not bank:
        raise ValueError('merchant, category and bank are required')
    try:
        date.fromisoformat(str(row_date))
    except ValueError as exc:
        raise ValueError('date must be YYYY-MM-DD') from exc
    try:
        amt = Decimal(str(amount))
        if not amt.is_finite() or amt <= 0 or amt != amt.to_integral_value():
            raise ValueError('amount must be a positive whole VND number')
    except InvalidOperation as exc:
        raise ValueError('amount must be a positive whole VND number') from exc
    row = {key: '' for key in COLUMNS}
    row.update({
        'date': str(row_date), 'merchant': merchant, 'amount': str(int(amt)),
        'currency': 'VND', 'category': category, 'source': str(source).strip() or 'manual',
        'bank': bank, 'type': 'spend', 'ref': '',
    })
    # Snapshot under the lock: callers pass a str path (main.LEDGER) and only
    # `locked` converts it to Path, so a backup taken earlier raised
    # AttributeError and broke POST /api/add.
    with locked(path) as path:
        _snapshot_once(path)
        rows = read(path)
        rows.append(row)
        write(path, rows)
    return row


def review(path, ref, kind):
    if kind not in INCOMING - {'pending'}:
        raise ValueError('Invalid review decision')
    with locked(path) as path:
        rows = read(path)
        hits = [r for r in rows if r['bank'] == 'MBB' and r['ref'] == ref and r['type'] == 'pending']
        if len(hits) != 1:
            raise ValueError('Expected one pending MB transaction with that reference')
        hits[0]['type'] = kind
        write(path, rows)
        return hits[0]['date'][:7]


def _snapshot_once(path):
    """Copy the live ledger once per day before the first web write."""
    backup = path.with_name(path.name + f".bak-web-{date.today():%Y-%m-%d}")
    if not backup.exists():
        with path.open('rb') as src, os.fdopen(os.open(backup, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'wb') as dst:
            shutil.copyfileobj(src, dst)


def _amount_key(value):
    try:
        return Decimal(str(value).replace(',', ''))
    except InvalidOperation:
        return None


def assign_category(path, merchant, bank, category, bucket='Chuyển khoản chung'):
    """Attribute every unattributed spend row of one recipient; snapshot first."""
    with locked(path) as path:
        rows = read(path)
        changed = 0
        for row in rows:
            if row['type'] == 'spend' and row['merchant'] == merchant and row['bank'] == bank and row['category'] == bucket:
                row['category'] = category
                changed += 1
        if changed:
            _snapshot_once(path)
            write(path, rows)
        return changed


def snapshot(path):
    """Public wrapper: one-time-per-day pre-write snapshot of the live ledger."""
    _snapshot_once(path)


def set_excluded(path, merchant, bank, row_date, amount, excluded):
    """Toggle type between spend and excluded on exact-matching rows."""
    wanted = 'excluded' if excluded else 'spend'
    current = 'spend' if excluded else 'excluded'
    key = _amount_key(amount)
    with locked(path) as path:
        rows = read(path)
        changed = 0
        for row in rows:
            if (row['type'] == current and row['merchant'] == merchant and row['bank'] == bank
                    and row['date'] == row_date and key is not None and _amount_key(row['amount']) == key):
                row['type'] = wanted
                changed += 1
        if changed:
            _snapshot_once(path)
            write(path, rows)
        return changed
