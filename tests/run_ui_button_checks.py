"""UI/button verification for the v14 sample-room, receipt-print and nav changes.

Uses a throwaway copy of the live DB. Never writes to lazaro_resort.db.
Run: python tests/run_ui_button_checks.py
"""
import os
import pathlib
import re
import shutil
import sqlite3
import sys
import tempfile
from datetime import date

ROOT = pathlib.Path(__file__).resolve().parents[1]
TMP = pathlib.Path(tempfile.gettempdir()) / 'lazaro_ui_button_test.db'
shutil.copy2(ROOT / 'lazaro_resort.db', TMP)

os.environ['LAZARO_DB'] = str(TMP)
os.environ['SECRET_KEY'] = 'ui-button-test-key'
os.environ['MAIL_SERVER'] = ''
os.environ['MAIL_USERNAME'] = ''
os.environ['MAIL_PASSWORD'] = ''
os.environ['MAIL_USE_TLS'] = 'False'
sys.path.insert(0, str(ROOT))

import app as lz  # noqa: E402

results = []
TOKEN = 'uitoken'


def check(name, cond, extra=''):
    ok = bool(cond)
    results.append(ok)
    detail = '' if ok or not extra else str(extra).encode('ascii', 'backslashreplace').decode('ascii')
    print(('PASS  ' if ok else 'FAIL  ') + name + (('   [' + detail + ']') if detail else ''))


conn = sqlite3.connect(TMP)
conn.row_factory = sqlite3.Row
OWNER_ID = conn.execute("SELECT id FROM users WHERE role='Owner' AND active=1 ORDER BY id LIMIT 1").fetchone()['id']
GUEST_ID = conn.execute('SELECT id FROM guests ORDER BY id LIMIT 1').fetchone()['id']
RESERVATION_ID = conn.execute('SELECT id FROM reservations ORDER BY id LIMIT 1').fetchone()['id']
today = date.today().isoformat()

# The live DB has no receipt fixture; create one only in the throwaway copy.
conn.execute('''INSERT INTO payments
                (reservation_id,amount,method,reference_note,payment_date,status,verified_by,created_at,idempotency_key)
                VALUES(?,?,?,?,?,?,?,?,?)''',
             (RESERVATION_ID, 1500, 'Cash', 'UI receipt fixture', today, 'Verified',
              OWNER_ID, today + ' 12:00:00', 'ui-fixture-receipt'))
PAYMENT_ID = conn.execute('SELECT last_insert_rowid()').fetchone()[0]
conn.execute('''INSERT INTO receipts
                (receipt_no,payment_id,reservation_id,guest_name,guest_email,guest_phone,reference,
                 accommodation,checkin,checkout,booking_type,guests_count,total_amount,amount_paid,
                 balance,payment_status,payment_date,payment_method,resort_name,resort_address,
                 resort_phone,resort_email,issued_at,issued_by)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
             ('UI-RECEIPT-1', PAYMENT_ID, RESERVATION_ID, 'UI Fixture Guest', 'ui@example.com',
              '09170000000', 'UI-FIXTURE', 'Fixture Room', today, today, 'Booking', 2,
              1500, 1500, 0, 'Verified', today, 'Cash', 'Lazaro Private Resort', 'Address',
              '', '', today + ' 12:05:00', OWNER_ID))
RECEIPT_ID = conn.execute('SELECT last_insert_rowid()').fetchone()[0]
conn.commit()
SAMPLES = {
    'Garden Suite': '₱3,200.00',
    'Family Room': '₱4,500.00',
    'Poolside Villa': '₱6,500.00',
    'Barkada Room': '₱2,800.00',
    'Honeymoon Suite': '₱7,200.00',
    'Executive Cottage': '₱5,500.00',
}
ROOM_IDS = {}
for name in SAMPLES:
    row = conn.execute('SELECT id FROM accommodations WHERE name=?', (name,)).fetchone()
    ROOM_IDS[name] = row['id'] if row else None
conn.close()


def client(user_id=None, guest_id=None):
    c = lz.app.test_client()
    with c.session_transaction() as s:
        s.clear()
        s['_csrf'] = TOKEN
        if user_id:
            s['user_id'] = user_id
        if guest_id:
            s['guest_id'] = guest_id
    return c


def html(c, url):
    return c.get(url).get_data(as_text=True)


def dead_controls(page):
    """Find explicit buttons/anchor-buttons without an action or JS hook."""
    dead = []
    for tag in re.findall(r'<button\b[^>]*>', page, flags=re.I):
        if 'type="button"' in tag.lower() and not any(
                hook in tag.lower() for hook in ('data-', 'onclick=', 'aria-label=', 'id=')):
            dead.append(tag[:100])
    for tag in re.findall(r'<a\b[^>]*class="[^"]*\bbtn\b[^"]*"[^>]*>', page, flags=re.I):
        href = re.search(r'href="([^"]*)"', tag, flags=re.I)
        value = href.group(1) if href else ''
        has_hook = 'data-' in tag.lower() or 'onclick=' in tag.lower()
        if not value or value == '#' or (value.startswith('#') and not has_hook):
            dead.append(tag[:100])
    return dead


anon = client()
owner = client(user_id=OWNER_ID)
guest = client(guest_id=GUEST_ID)

home = html(anon, '/')
rooms = html(anon, '/rooms')
hub = html(owner, '/payments')
analytics = html(owner, '/analytics')
receipt = html(owner, '/receipt/%d' % RECEIPT_ID)
printable = html(owner, '/receipt/%d/print' % RECEIPT_ID)

check('Guest navigation no longer exposes My Bookings',
      'My Bookings' not in home and '/my-bookings' not in home)

check('Guest navigation core links remain present',
      all(x in home for x in ('href="/"', 'href="/rooms"', 'href="/track"',
                              'data-open-dialog="contactDialog"', 'data-theme-toggle')))

check('Guest Home action buttons have JS hooks',
      all(x in home for x in ('data-check-availability', 'data-date=',
                              'id="contactDialog"', 'data-close-dialog')),
      {x: (x in home) for x in ('data-check-availability', 'data-date=',
                               'id="contactDialog"', 'data-close-dialog')})

check('Sample rooms appear with prices on /rooms',
      all(name in rooms and price in rooms for name, price in SAMPLES.items()))

check('All six sample rooms have detail links',
      all(v and '/rooms/%d' % v in rooms for v in ROOM_IDS.values()))

check('Each sample room detail page renders',
      all(v and anon.get('/rooms/%d' % v).status_code == 200 for v in ROOM_IDS.values()))

check('Room filter and reset buttons are wired',
      '<button class="btn btn-primary">Search</button>' in rooms and
      'href="/rooms">Reset</a>' in rooms)

check('/my-bookings remains available as a focused route',
      guest.get('/my-bookings').status_code == 200)

check('Payments dashboard exposes five tabs',
      set(re.findall(r'data-pay-tab="([^"]+)"', hub)) ==
      {'record', 'receipts', 'revenue', 'refunds', 'history'})

check('Receipt panel has Receipt and Print actions',
      'id="receipts-panel"' in hub and 'class="receipt-actions"' in hub and
      '/receipt/%d/print' % RECEIPT_ID in hub)

history_part = hub.split('data-pay-panel="history"', 1)[1] if 'data-pay-panel="history"' in hub else ''
check('Payment history has an inline Print action',
      bool(history_part) and '/receipt/%d/print' % RECEIPT_ID in history_part,
      {'panel': bool(history_part), 'receipt_id': RECEIPT_ID,
       'print_url': '/receipt/%d/print' % RECEIPT_ID,
       'has_receipt_actions': 'receipt-actions' in history_part,
       'has_fixture': 'UI-FIXTURE' in history_part,
       'tail': re.sub(r'\s+', ' ', history_part)[-700:]})

check('Revenue panel Apply filter is present',
      'id="revenue-dashboard"' in hub and '<button class="btn btn-primary">Apply</button>' in hub)

check('Analytics dashboard exposes compact detail tiles, dialog and print action',
      all('data-analytics-view="%s"' % view in analytics for view in ('occ', 'pay', 'meth', 'perf')) and
      'id="analyticsDetailDialog"' in analytics and 'data-analytics-close' in analytics and
      'id="printAnalytics"' in analytics and 'onclick="window.print()"' in analytics)

check('Refund panel Record refund button is present',
      'id="refunds-panel"' in hub and 'Record refund' in hub)

check('Receipt view has a live print button',
      'onclick="window.print()"' in receipt and '>Print receipt<' in receipt and
      '>Printable view<' in receipt)

check('Printable receipt auto-opens print dialog',
      'data-auto-print="1"' in printable and 'window.print()' in printable)

check('Focused financial routes still render',
      all(owner.get(url).status_code == 200 for url in
          ('/receipts', '/refunds', '/revenue', '/payment-history')))

pages = {
    '/': home,
    '/rooms': rooms,
    '/payments': hub,
    '/analytics': analytics,
    '/receipt': receipt,
    '/receipts': html(owner, '/receipts'),
    '/refunds': html(owner, '/refunds'),
    '/revenue': html(owner, '/revenue'),
    '/payment-history': html(owner, '/payment-history'),
    '/my-bookings': html(guest, '/my-bookings'),
}
for room_id in ROOM_IDS.values():
    if room_id:
        pages['/rooms/%d' % room_id] = html(anon, '/rooms/%d' % room_id)

dead = {}
for url, page in pages.items():
    found = dead_controls(page)
    if found:
        dead[url] = found
check('No dead buttons or anchor-buttons on key pages', not dead, dead)

print('%d/%d UI/button checks passed' % (sum(results), len(results)))
if not all(results):
    raise SystemExit(1)
