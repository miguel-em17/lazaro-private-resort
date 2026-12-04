"""Shared harness for the guest / owner / admin integration tests.

Import this module first. It:

* copies the live ``lazaro_resort.db`` into a throwaway temporary directory and
  points the Flask app at that copy (the real database is never written to);
* disables outbound mail and captures every message in ``MAIL``;
* imports ``app`` exactly once so the three test modules share one isolated
  database when they are collected together by pytest;
* provides small ``client`` / ``post`` / ``check`` helpers in the same style as
  the existing ``run_*_checks.py`` suites.

Each test module can also be executed directly (``python tests/test_*.py``).
"""
import atexit
import contextlib
import os
import pathlib
import re
import secrets
import shutil
import sqlite3
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
TMP_DIR = pathlib.Path(tempfile.mkdtemp(prefix='lazaro_integration_'))
DB_PATH = TMP_DIR / 'lazaro_resort.db'
shutil.copy2(ROOT / 'lazaro_resort.db', DB_PATH)

# Environment must be set before app is imported: app reads DB_PATH, secret key,
# mail settings and the demo gate at import time.
os.environ.update({
    'LAZARO_DB': str(DB_PATH),
    'LAZARO_AUTO_BACKUP': '0',
    'LAZARO_SAFE_BACKUP_DIR': str(TMP_DIR / 'test-safe-backups'),
    'SECRET_KEY': 'integration-test-secret-key',
    'EMAIL_PROVIDER': 'smtp',
    'MAIL_SERVER': '',
    'MAIL_USERNAME': '',
    'MAIL_PASSWORD': '',
    'MAIL_USE_TLS': 'False',
    'IDENTITY_DEMO_MODE': '0',
    'COOKIE_SECURE': '0',
})
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app as lz  # noqa: E402
import lazaro_enhancements as enhance  # noqa: E402

# No network / SMTP from any test. Status emails, booking emails and password
# reset links all go through this capture point.
MAIL = []
lz.send_email = lambda to, subject, body: (MAIL.append((to, subject, body)), True)[1]

CSRF = 'integration-csrf-token'
RESULTS = []
OWNER_EMAIL = 'integration-owner@lazaro.local'
OWNER_PASSWORD = 'IntegrationOwner123!'

# Give the copy a known owner login; the live database is untouched.
_with_db = sqlite3.connect(lz.DB_PATH)
_owners = _with_db.execute('SELECT id FROM users WHERE role=? ORDER BY id', ('Owner',)).fetchall()
if _owners:
    _with_db.execute('UPDATE users SET email=?, password_hash=?, active=1 WHERE id=?',
                     (OWNER_EMAIL, lz.generate_password_hash(OWNER_PASSWORD), _owners[0][0]))
    for _owner in _owners[1:]:
        _with_db.execute('UPDATE users SET password_hash=?, active=1 WHERE id=?',
                         (lz.generate_password_hash(OWNER_PASSWORD), _owner[0]))
else:
    _with_db.execute(
        "INSERT INTO users(name,email,password_hash,role,active,created_at) "
        "VALUES('Integration Owner',?,?,'Owner',1,?)",
        (OWNER_EMAIL, lz.generate_password_hash(OWNER_PASSWORD), lz.now()))
_with_db.commit()
_with_db.close()


@contextlib.contextmanager
def connect():
    c = sqlite3.connect(lz.DB_PATH, timeout=10)
    c.row_factory = sqlite3.Row
    try:
        yield c
    finally:
        c.close()


def day(offset=0):
    """An ISO date relative to the app's own 'today' (not the host clock)."""
    from datetime import timedelta
    base = lz.today()
    if hasattr(base, 'isoformat'):
        return (base + timedelta(days=offset)).isoformat()
    return str(base)


def ref5():
    return ''.join(secrets.choice('ABCDEFGHJKLMNPQRSTUVWXYZ23456789') for _ in range(5))


def client():
    c = lz.app.test_client()
    with c.session_transaction() as s:
        s['_csrf'] = CSRF
    return c


def post(c, url, data=None, json_body=None, **kw):
    """POST with a re-armed CSRF token (login calls session.clear())."""
    with c.session_transaction() as s:
        s['_csrf'] = CSRF
    if json_body is not None:
        return c.post(url, json=json_body, headers={'X-CSRF-Token': CSRF}, **kw)
    body = dict(data or {})
    body.setdefault('_csrf', CSRF)
    return c.post(url, data=body, **kw)


def _safe(value):
    """Windows consoles default to cp1252; keep check output ASCII-safe."""
    return str(value).encode('ascii', 'backslashreplace').decode('ascii')


def check(name, cond, extra=''):
    """Record a check and fail fast with a pytest-friendly AssertionError."""
    ok = bool(cond)
    RESULTS.append((name, ok))
    label, detail = _safe(name), ('' if ok or not extra else _safe(extra))
    print(('PASS  ' if ok else 'FAIL  ') + label + (f'   [{detail}]' if detail else ''))
    if not ok:
        raise AssertionError(label + (f' [{detail}]' if detail else ''))
    return ok


def summary():
    failed = [n for n, ok in RESULTS if not ok]
    print(f'\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed')
    return len(failed)


def run(tests):
    """Run named test functions when a module is executed directly."""
    for name, fn in tests.items():
        try:
            fn()
        except AssertionError as exc:
            print(f'ERROR in {_safe(name)}: {_safe(exc)}')
        except Exception as exc:  # keep going so the summary is still useful
            print(f'ERROR in {_safe(name)}: {_safe(repr(exc))}')
    return summary()


def login_owner():
    c = client()
    r = post(c, '/login', {'email': OWNER_EMAIL, 'password': OWNER_PASSWORD})
    check('Owner login succeeds', r.status_code == 302, r.status_code)
    return c


def login_staff(email, password):
    c = client()
    post(c, '/login', {'email': email, 'password': password})
    return c


def verified_guest(name='Juan Dela Cruz', email=None, phone='09171234567'):
    """A guest client whose session holds a consented, verified identity."""
    email = email or f'integration-{secrets.token_hex(4)}@example.com'
    key = secrets.token_hex(16)
    descriptor = lz.json.dumps([0.0] * 128)
    stamp = lz.now()
    with connect() as c:
        vid = c.execute(
            'INSERT INTO identity_verifications(verify_key,status,stage,full_name,dob,address,'
            'id_number,expiry,age,id_descriptor,selfie_descriptor,match_score,consent,'
            'created_at,updated_at,verified_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)',
            (key, 'Verified', 'verified', name, '1990-05-12', '12 Sample Street, Batangas',
             'PHL1234567890', '2029-05-12', 36, descriptor, descriptor, 0.21,
             stamp, stamp, stamp)).lastrowid
        c.commit()
    g = client()
    with g.session_transaction() as s:
        s.update(verify_id=vid, verify_key=key, verify_stage='verified')
    return g, vid, email, phone


def seed_room(name, price=2500.0, capacity=8, kind='Villa', unit='per night',
              status='Available', active=1):
    with connect() as c:
        row = c.execute('SELECT id FROM accommodations WHERE name=?', (name,)).fetchone()
        if row:
            return row['id']
        aid = c.execute(
            'INSERT INTO accommodations(name,kind,description,price,price_unit,capacity,'
            'amenities,status,active,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
            (name, kind, 'Integration fixture', price, unit, capacity, 'Pool, Wifi',
             status, active, lz.now())).lastrowid
        c.commit()
        return aid


def seed_reservation(name, email=None, phone=None, accommodation_id=None,
                     checkin_offset=40, checkout_offset=42, status='Pending',
                     amount=2500.0, payment_status='Unpaid', guests=2, message=''):
    email = email or f'guest-{secrets.token_hex(5)}@example.com'
    phone = phone or '0917' + str(secrets.randbelow(10 ** 7)).zfill(7)
    with connect() as c:
        if accommodation_id is None:
            accommodation_id = c.execute(
                'SELECT id FROM accommodations WHERE active=1 ORDER BY id LIMIT 1').fetchone()['id']
        row = c.execute('SELECT id FROM guests WHERE email=?', (email,)).fetchone()
        gid = row['id'] if row else c.execute(
            'INSERT INTO guests(name,email,phone,facebook,created_at) VALUES(?,?,?,?,?)',
            (name, email, phone, '', lz.now())).lastrowid
        ref = ref5()
        while c.execute('SELECT 1 FROM reservations WHERE reference=?', (ref,)).fetchone():
            ref = ref5()
        rid = c.execute(
            'INSERT INTO reservations(reference,guest_id,accommodation_id,checkin,checkout,'
            'guests_count,amount,status,payment_status,message,created_at,updated_at) '
            'VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
            (ref, gid, accommodation_id, day(checkin_offset), day(checkout_offset),
             guests, amount, status, payment_status, message, lz.now(), lz.now())).lastrowid
        c.commit()
        return rid, ref, gid


def reservation_row(rid):
    with connect() as c:
        row = c.execute('SELECT * FROM reservations WHERE id=?', (rid,)).fetchone()
        return dict(row) if row else None


def room_status(aid):
    with connect() as c:
        return c.execute('SELECT status FROM accommodations WHERE id=?', (aid,)).fetchone()['status']


def mail_contains(text):
    return any(text in body for _, _, body in MAIL)


def cleanup():
    shutil.rmtree(TMP_DIR, ignore_errors=True)


atexit.register(cleanup)
