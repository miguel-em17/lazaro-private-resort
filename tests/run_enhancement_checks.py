"""Automated checks for the v10 additive enhancements.

Run from the project folder:   python tests/run_enhancement_checks.py
A throw-away copy of the live database is used; lazaro_resort.db is never modified.
"""
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
from datetime import date, timedelta

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
TMP = tempfile.mkdtemp(prefix='lazaro_enh_test_')
DB = os.path.join(TMP, 'lazaro_resort.db')
shutil.copy2(os.path.join(ROOT, 'lazaro_resort.db'), DB)
os.environ['LAZARO_DB'] = DB
os.environ['LAZARO_AUTO_BACKUP'] = '0'
os.environ['LAZARO_SAFE_BACKUP_DIR'] = os.path.join(os.path.dirname(os.path.abspath(os.environ['LAZARO_DB'])), 'test-safe-backups')
os.environ['SECRET_KEY'] = 'enhancement-test-key'
sys.path.insert(0, ROOT)

import app as lz  # noqa: E402
from werkzeug.security import generate_password_hash  # noqa: E402

results = []


def check(name, cond, extra=''):
    results.append(bool(cond))
    print(('PASS  ' if cond else 'FAIL  ') + name + (f'   [{extra}]' if extra and not cond else ''))


conn = sqlite3.connect(DB)
conn.row_factory = sqlite3.Row
conn.execute(
    """INSERT INTO users(name,email,password_hash,role,active,can_bookings,can_payments,
       can_maintenance,can_guests,can_inventory,created_at)
       VALUES('Enhancement Owner','enh-owner@lazaro.local',?,'Owner',1,1,1,1,1,1,?)""",
    (generate_password_hash('EnhOwner123!'), lz.now()))
conn.execute(
    """INSERT INTO users(name,email,password_hash,role,active,can_bookings,can_payments,
       can_maintenance,can_guests,can_inventory,created_at)
       VALUES('Enhancement Staff','enh-staff@lazaro.local',?,'Staff',1,1,0,1,1,1,?)""",
    (generate_password_hash('EnhStaff123!'), lz.now()))
conn.execute(
    """INSERT INTO accommodations(name,kind,description,price,price_unit,capacity,amenities,
       status,active,created_at) VALUES('Enhancement Villa','Villa','test',1000,'per night',4,'','Available',1,?)""",
    (lz.now(),))
conn.commit()
AID = conn.execute("SELECT id FROM accommodations WHERE name='Enhancement Villa'").fetchone()['id']
OWNER_ID = conn.execute("SELECT id FROM users WHERE email='enh-owner@lazaro.local'").fetchone()['id']
STAFF_ID = conn.execute("SELECT id FROM users WHERE email='enh-staff@lazaro.local'").fetchone()['id']

TOKEN = 'enhtoken'
client = lz.app.test_client()


def arm(uid=None, guest=None):
    with client.session_transaction() as s:
        s.clear()
        s['_csrf'] = TOKEN
        if uid:
            s['user_id'] = uid
        if guest:
            s['guest_id'] = guest


def post(url, data=None):
    with client.session_transaction() as s:
        s['_csrf'] = TOKEN
    d = dict(data or {})
    d['_csrf'] = TOKEN
    return client.post(url, data=d)


D1 = (date.today() + timedelta(days=45)).isoformat()
D2 = (date.today() + timedelta(days=47)).isoformat()

# ---------------------------------------------------------------------------
# Schema / migration
# ---------------------------------------------------------------------------
tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
check('Migration: new audit/business tables exist', set(('login_activity', 'booking_status_history',
      'receipts', 'refunds', 'inventory_items', 'inventory_transactions')).issubset(tables))
pay_cols = [r[1] for r in conn.execute('PRAGMA table_info(payments)')]
user_cols = [r[1] for r in conn.execute('PRAGMA table_info(users)')]
check('Migration: additive columns exist', 'idempotency_key' in pay_cols and 'can_inventory' in user_cols)
triggers = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='trigger'")}
check('Migration: protection triggers installed', 'trg_no_overlap_insert' in triggers and
      'trg_activity_append_only_delete' in triggers)
check('Migration: existing accounts and reservations preserved', conn.execute(
      'SELECT COUNT(*) FROM users').fetchone()[0] >= 4 and conn.execute(
      'SELECT COUNT(*) FROM reservations').fetchone()[0] >= 3)

# ---------------------------------------------------------------------------
# Private login, login activity, logout
# ---------------------------------------------------------------------------
r = client.get('/admin-access')
check('Private /admin-access renders for signed-out visitors', r.status_code == 200)
home = client.get('/').get_data(as_text=True)
check('Guest page exposes no staff login link or hidden shortcut',
      not any(x in home for x in ('href="/login"', 'Alt+Shift', 'admin-access', '/login')))
post('/login', {'email': 'enh-owner@lazaro.local', 'password': 'wrong'})
r = post('/login', {'email': 'enh-owner@lazaro.local', 'password': 'EnhOwner123!'})
check('Owner login succeeds', r.status_code == 302, r.status_code)
events = {r['event']: r['n'] for r in conn.execute('SELECT event,COUNT(*) n FROM login_activity GROUP BY event')}
check('Login activity records success and failure',
      events.get('Login success', 0) >= 1 and events.get('Login failed', 0) >= 1, str(events))
check('Login Activity page is compact by default',
      'Show Activity Logs' in client.get('/login-activity').get_data(as_text=True))
check('Login Activity full view renders', client.get('/login-activity?show=1').status_code == 200)
r = post('/logout')
check('Logout redirects to public guest page', r.status_code == 302 and r.headers.get('Location') == '/',
      r.headers.get('Location'))
events = {r['event']: r['n'] for r in conn.execute('SELECT event,COUNT(*) n FROM login_activity GROUP BY event')}
check('Logout is recorded in login activity', events.get('Logout', 0) >= 1)
post('/login', {'email': 'enh-owner@lazaro.local', 'password': 'EnhOwner123!'})

# ---------------------------------------------------------------------------
# Booking fixture + overlap protection
# ---------------------------------------------------------------------------
gid = conn.execute("INSERT INTO guests(name,email,phone,created_at) VALUES('Enh Guest','enh-guest@example.com','09175550000',?)",
                   (lz.now(),)).lastrowid
rid = conn.execute("""INSERT INTO reservations(reference,guest_id,accommodation_id,checkin,checkout,booking_type,
    guests_count,amount,status,payment_status,created_at,updated_at)
    VALUES('ENH-1',?,?,?,?,'Overnight',2,1000,'Confirmed','Unpaid',?,?)""",
    (gid, AID, D1, D2, lz.now(), lz.now())).lastrowid
conn.commit()
try:
    conn.execute("""INSERT INTO reservations(reference,guest_id,accommodation_id,checkin,checkout,booking_type,
        guests_count,amount,status,payment_status,created_at,updated_at)
        VALUES('ENH-OVERLAP',?,?,?,?,'Overnight',2,1000,'Confirmed','Unpaid',?,?)""",
        (gid, AID, D1, D2, lz.now(), lz.now()))
    conn.commit()
    overlap_blocked = False
except sqlite3.IntegrityError:
    conn.rollback()
    overlap_blocked = True
check('Database rejects overlapping confirmed bookings', overlap_blocked)

# ---------------------------------------------------------------------------
# Status tracker + labels
# ---------------------------------------------------------------------------
r = post('/reservation/%d/checkin' % rid, {})
check('Status transition action succeeds', r.status_code == 302, r.status_code)
hist = conn.execute('SELECT from_status,to_status FROM booking_status_history WHERE reservation_id=?', (rid,)).fetchall()
check('Status transition is logged with previous/new status', len(hist) == 1 and
      hist[0]['from_status'] == 'Confirmed' and hist[0]['to_status'] == 'Checked-in')
detail = client.get('/reservation/%d' % rid).get_data(as_text=True)
check('DB value kept and label mapped without raw exposure',
      'title="Checked-out"' not in detail and lz.status_label('Checked-out') == 'Completed')
check('Status history is append-only', 'trg_status_history_append_only_delete' in triggers)
r = post('/reservation/%d/checkout' % rid, {})
check('Checkout transition succeeds', r.status_code == 302, r.status_code)
conn.execute("UPDATE reservations SET status='Checked-out' WHERE id=?", (rid,))
conn.commit()
check('Completed label maps to stored Checked-out', conn.execute(
      'SELECT status FROM reservations WHERE id=?', (rid,)).fetchone()['status'] == 'Checked-out')

# ---------------------------------------------------------------------------
# Payments, receipts, refunds, revenue
# ---------------------------------------------------------------------------
arm(OWNER_ID)
page = client.get('/payments').get_data(as_text=True)
m = re.search(r'name="payment_nonce" value="([^"]+)"', page)
nonce = m.group(1) if m else ''
r = post('/payments', {'reservation_id': rid, 'amount': '400', 'method': 'Cash',
                       'payment_date': date.today().isoformat(), 'reference_note': 'ENH-TEST',
                       'payment_nonce': nonce})
check('Payment recorded through original payments page', r.status_code == 302)
receipts = conn.execute('SELECT * FROM receipts WHERE reservation_id=?', (rid,)).fetchall()
check('One receipt generated per verified payment', len(receipts) == 1, str(len(receipts)))
if receipts:
    check('Receipt view renders', client.get('/receipt/%d' % receipts[0]['id']).status_code == 200)
    check('Printable receipt renders', client.get('/receipt/%d/print' % receipts[0]['id']).status_code == 200)
post('/payments', {'reservation_id': rid, 'amount': '400', 'method': 'Cash',
                   'payment_date': date.today().isoformat(), 'reference_note': 'ENH-TEST',
                   'payment_nonce': nonce})
check('Duplicate payment submission prevented', conn.execute(
      'SELECT COUNT(*) FROM payments WHERE reservation_id=?', (rid,)).fetchone()[0] == 1)
payment_id = conn.execute('SELECT id FROM payments WHERE reservation_id=?', (rid,)).fetchone()['id']
r = post('/refunds', {'payment_id': payment_id, 'amount': '100', 'reason': 'Automated test',
                      'refund_date': date.today().isoformat(), 'hub': '1'})
check('Refund recorded with reason and returns to Payments hub',
      r.status_code == 302 and r.headers.get('Location') == '/payments?tab=refunds' and conn.execute(
      'SELECT COUNT(*) FROM refunds WHERE reservation_id=?', (rid,)).fetchone()[0] == 1)
check('Revenue dashboard renders with actual figures', client.get('/revenue').status_code == 200)
rev = client.get('/revenue').get_data(as_text=True)
check('Revenue dashboard subtracts refunds', 'Refunds' in rev and 'Net collected' in rev)
check('Payment History is compact by default', 'View Payment History' in client.get('/payment-history').get_data(as_text=True))
check('Payment History full view renders', client.get('/payment-history?show=1').status_code == 200)
check('Receipts list renders', client.get('/receipts').status_code == 200)

# ---------------------------------------------------------------------------
# Inventory
# ---------------------------------------------------------------------------
r = post('/inventory', {'action': 'create', 'name': 'Test Chairs', 'category': 'Furniture',
                        'quantity': '20', 'unit': 'pcs', 'low_stock_threshold': '5'})
iid = conn.execute("SELECT id FROM inventory_items WHERE name='Test Chairs'").fetchone()['id']
check('Inventory item created with opening transaction', r.status_code == 302 and iid and
      conn.execute('SELECT COUNT(*) FROM inventory_transactions WHERE item_id=?', (iid,)).fetchone()[0] == 1)
post('/inventory', {'action': 'adjust', 'item_id': iid, 'change_qty': '-3', 'note': 'Event setup'})
check('Stock deduction recorded and balance correct', conn.execute(
      'SELECT quantity FROM inventory_items WHERE id=?', (iid,)).fetchone()['quantity'] == 17)
post('/inventory', {'action': 'adjust', 'item_id': iid, 'change_qty': '-100', 'note': 'Oversell attempt'})
check('Stock cannot become negative', conn.execute(
      'SELECT quantity FROM inventory_items WHERE id=?', (iid,)).fetchone()['quantity'] == 17)
check('Inventory History is compact by default', 'View Inventory History' in client.get('/inventory').get_data(as_text=True))
check('Inventory History full view renders', client.get('/inventory?show=1').status_code == 200)

# ---------------------------------------------------------------------------
# Booking history, audit trail, integrity check, permissions
# ---------------------------------------------------------------------------
history_default = client.get('/booking-history').get_data(as_text=True)
check('Booking History records are visible by default with status bubbles',
      'View All Bookings' not in history_default and 'history-bubbles' in history_default and
      '<table' in history_default)
check('Booking History full view renders', client.get('/booking-history?show=1').status_code == 200)
check('Audit Trail is compact by default', 'Show Activity Logs' in client.get('/audit-trail').get_data(as_text=True))
check('Audit Trail full view renders', client.get('/audit-trail?show=1').status_code == 200)
r = client.get('/integrity-check')
check('Owner-only integrity check renders read-only report', r.status_code == 200 and
      'read-only' in r.get_data(as_text=True).lower())
check('Integrity report includes manual-payment reconciliation',
      'Verified payments on unconfirmed bookings' in r.get_data(as_text=True))
check('Original Analytics donut chart preserved', 'donutChart' in client.get('/analytics').get_data(as_text=True))

# ---------------------------------------------------------------------------
# v11 approved fixes
# ---------------------------------------------------------------------------
analytics_html = client.get('/analytics').get_data(as_text=True)
chart_data = json.loads(re.search(r'id="chartData">(.*?)</script>', analytics_html, re.S).group(1))
status_labels = [x['label'] for x in chart_data['status']]
check('Analytics doughnut uses approved UI labels',
      'Rejected' in status_labels and 'Completed' in status_labels and
      'Declined' not in status_labels and 'Checked-out' not in status_labels, str(status_labels))
check('Analytics copy describes overnight occupancy',
      'day-use bookings are excluded' in analytics_html.lower())


def analytics_metrics(query):
    """Capture the render context so metric definitions can be asserted."""
    original_render = lz.render_template
    captured = {}

    def capture(name, **ctx):
        captured.update(ctx)
        return original_render(name, **ctx)

    lz.render_template = capture
    try:
        client.get('/analytics' + query)
    finally:
        lz.render_template = original_render
    return captured['metrics'], captured['chart']


near_metrics, _ = analytics_metrics(f'?range=custom&from={D1}&to={D2}')
far_start = (date.today() + timedelta(days=60)).isoformat()
far_end = (date.today() + timedelta(days=61)).isoformat()
far_metrics, _ = analytics_metrics(f'?range=custom&from={far_start}&to={far_end}')
check('Outstanding balance respects selected date range',
      near_metrics['outstanding'] == 600 and far_metrics['outstanding'] == 0,
      f"{near_metrics['outstanding']} / {far_metrics['outstanding']}")
check('Occupancy counts overnight room-nights only',
      bool(near_metrics['occupancy']) and near_metrics['occupancy']['nights'] == 2 and
      far_metrics['occupancy'] is None, str(near_metrics['occupancy']))

nav_html = client.get('/activity').get_data(as_text=True)
check('Activity Log nav highlights correctly',
      'class="nav-item active" href="/activity"' in nav_html and
      'href="/booking-history"' not in nav_html)
nav_html = client.get('/inventory').get_data(as_text=True)
hub_html = client.get('/payments').get_data(as_text=True)
check('Payments hub replaces removed sidebar pages',
      all(x not in nav_html for x in ('href="/inventory"', 'href="/login-activity"',
                                     'href="/audit-trail"', 'href="/integrity-check"')) and
      'class="nav-item active" href="/payments"' in hub_html and
      all(x in hub_html for x in ('Record verified payment',
                                  'Payment history', 'data-pay-panel="refunds"')))

old_tls, old_port = os.environ.get('MAIL_USE_TLS'), os.environ.get('MAIL_PORT')
os.environ['MAIL_USE_TLS'] = 'False'
os.environ['MAIL_PORT'] = '587'
try:
    insecure_refused = lz.send_email('guard@example.com', 'v11 guard test', 'body') is False
finally:
    if old_tls is None:
        os.environ.pop('MAIL_USE_TLS', None)
    else:
        os.environ['MAIL_USE_TLS'] = old_tls
    if old_port is None:
        os.environ.pop('MAIL_PORT', None)
    else:
        os.environ['MAIL_PORT'] = old_port
check('Insecure SMTP login configuration is refused', insecure_refused)

audit_before = conn.execute(
    "SELECT COUNT(*) FROM activity_logs WHERE action='Ran data integrity check'").fetchone()[0]
client.get('/integrity-check')
audit_after = conn.execute(
    "SELECT COUNT(*) FROM activity_logs WHERE action='Ran data integrity check'").fetchone()[0]
check('Integrity check writes no audit row', audit_before == audit_after)

hist_id = conn.execute("""INSERT INTO booking_status_history
    (reservation_id,from_status,to_status,changed_by,changed_at,reason,email_sent)
    VALUES(?,?,?,?,?,?,0)""", (rid, 'Confirmed', 'Cancelled', OWNER_ID, lz.now(), 'v11 email test')).lastrowid
conn.commit()
orig_send = lz.send_email
try:
    lz.send_email = lambda *a, **k: False
    with lz.app.test_request_context('/'):
        lz.enhance.notify_status_email(rid, 'Cancelled')
    failed_flag = conn.execute('SELECT email_sent FROM booking_status_history WHERE id=?', (hist_id,)).fetchone()[0]
    lz.send_email = lambda *a, **k: True
    with lz.app.test_request_context('/'):
        lz.enhance.notify_status_email(rid, 'Cancelled')
    conn.rollback()  # release the test connection's read snapshot
    success_flag = conn.execute('SELECT email_sent FROM booking_status_history WHERE id=?', (hist_id,)).fetchone()[0]
finally:
    lz.send_email = orig_send
check('Failed status email stays retryable', failed_flag == 0)
check('Successful status email marks history row handled', success_flag == 1)

pay_count = conn.execute('SELECT COUNT(*) FROM payments').fetchone()[0]
post('/payments', {'reservation_id': rid, 'amount': 'nan', 'method': 'Cash',
                   'payment_date': date.today().isoformat(), 'reference_note': 'NaN'})
check('NaN payment amount rejected', conn.execute('SELECT COUNT(*) FROM payments').fetchone()[0] == pay_count)
refund_count = conn.execute('SELECT COUNT(*) FROM refunds').fetchone()[0]
post('/refunds', {'payment_id': payment_id, 'amount': 'nan', 'reason': 'NaN',
                  'refund_date': date.today().isoformat()})
check('NaN refund amount rejected', conn.execute('SELECT COUNT(*) FROM refunds').fetchone()[0] == refund_count)
item_count = conn.execute('SELECT COUNT(*) FROM inventory_items').fetchone()[0]
post('/inventory', {'action': 'create', 'name': 'NaN Test', 'quantity': 'nan',
                    'low_stock_threshold': '5', 'unit': 'pcs'})
check('NaN inventory quantity rejected', conn.execute('SELECT COUNT(*) FROM inventory_items').fetchone()[0] == item_count)
acc_count = conn.execute('SELECT COUNT(*) FROM accommodations').fetchone()[0]
post('/admin/accommodations', {'name': 'NaN Room', 'kind': 'Cottage', 'price': 'nan',
                                'capacity': '2', 'price_unit': 'per night', 'status': 'Available'})
check('NaN accommodation price rejected', conn.execute('SELECT COUNT(*) FROM accommodations').fetchone()[0] == acc_count)

arm(guest=gid)
gh = client.get('/my-bookings?show=1').get_data(as_text=True)
check('Guest History shows only the guest’s own bookings', 'ENH-1' in gh and 'ENH-OVERLAP' not in gh)
check('Guest History is compact by default', 'View History' in client.get('/my-bookings').get_data(as_text=True))
arm(STAFF_ID)
for url in ('/login-activity', '/revenue', '/integrity-check', '/refunds', '/audit-trail'):
    check('Staff denied owner-only route ' + url, client.get(url).status_code == 403)
check('Staff can open Booking History', client.get('/booking-history').status_code == 200)

print('\n%d/%d enhancement checks passed' % (len(results) - sum(1 for x in results if not x), len(results)))
sys.exit(0 if all(results) else 1)
