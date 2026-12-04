"""Automated checks for the Lazaro Resort system.

Run from the project folder:   python tests/run_checks.py
Uses a throw-away database (your real lazaro_resort.db is never touched).
"""
import io
import os, pathlib, re, shutil, sys, tempfile
from datetime import date, timedelta

ROOT = pathlib.Path(__file__).resolve().parents[1]

tmp = tempfile.mkdtemp(prefix='lazaro_test_')
db_copy = os.path.join(tmp, 'lazaro_resort.db')
import sqlite3 as _sq   # build an OLD-version database (no new columns) to prove upgrades keep existing records
_c = _sq.connect(db_copy)
_c.executescript("""
CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('Owner','Staff')), active INTEGER NOT NULL DEFAULT 1, can_bookings INTEGER DEFAULT 1, can_payments INTEGER DEFAULT 0, can_maintenance INTEGER DEFAULT 1, can_guests INTEGER DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE resort (id INTEGER PRIMARY KEY CHECK(id=1), name TEXT NOT NULL, description TEXT DEFAULT '', phone TEXT DEFAULT '', email TEXT DEFAULT '', address TEXT DEFAULT '', facebook TEXT DEFAULT '', hours TEXT DEFAULT '', policies TEXT DEFAULT '', cover_image TEXT DEFAULT '');
CREATE TABLE maintenance (id INTEGER PRIMARY KEY, reference TEXT UNIQUE NOT NULL, accommodation_id INTEGER, facility TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL, priority TEXT NOT NULL DEFAULT 'Normal', status TEXT NOT NULL DEFAULT 'Reported', reporter_id INTEGER, assigned_to INTEGER, resolution TEXT DEFAULT '', reported_at TEXT NOT NULL, resolved_at TEXT DEFAULT '');
INSERT INTO users(name,email,password_hash,role,created_at) VALUES('Old Owner','owner@lazaro.local','x','Owner','2026-01-01');
INSERT INTO resort(id,name,description) VALUES(1,'Old Resort Name','Old description');
INSERT INTO maintenance(reference,facility,category,description,status,reported_at) VALUES('MNT-OLD','Old pump','Pool','old issue','Reported','2026-01-02 08:00:00');
""")
_c.commit(); _c.close()
os.environ['LAZARO_DB'] = db_copy
os.environ['LAZARO_AUTO_BACKUP'] = '0'
os.environ['LAZARO_SAFE_BACKUP_DIR'] = os.path.join(os.path.dirname(os.path.abspath(os.environ['LAZARO_DB'])), 'test-safe-backups')
os.environ['EMAIL_PROVIDER'] = 'smtp'
os.environ['MAIL_SERVER'] = ''
os.environ['MAIL_USERNAME'] = ''
os.environ['MAIL_PASSWORD'] = ''
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as lz  # noqa: E402

results = []
def check(name, cond, extra=''):
    results.append((name, bool(cond)))
    detail = '' if cond or not extra else str(extra).encode('ascii', 'backslashreplace').decode('ascii')
    print(('PASS  ' if cond else 'FAIL  ') + name + (f'   [{detail}]' if detail else ''))

TOKEN = 'testtoken'
def client():
    c = lz.app.test_client()
    with c.session_transaction() as s:
        s['_csrf'] = TOKEN
    return c
def post(c, url, data=None, **kw):
    if url == '/book':
        with c.session_transaction() as s:
            vid, key = s.get('verify_id'), s.get('verify_key')
        row = conn.execute(
            "SELECT stage,status,consent FROM identity_verifications WHERE id=? AND verify_key=?",
            (vid, key)).fetchone() if vid and key else None
        if not row or row['stage'] != 'verified' or row['status'] != 'Verified' or not row['consent']:
            verify_guest(c)
    with c.session_transaction() as s:      # login clears the session, so re-arm the CSRF token
        s['_csrf'] = TOKEN
    d = dict(data or {}); d['_csrf'] = TOKEN
    return c.post(url, data=d, **kw)

D = lambda n: (date.today() + timedelta(days=n)).isoformat()
conn = lz.sqlite3.connect(lz.DB_PATH); conn.row_factory = lz.sqlite3.Row
# fixtures: accommodations
conn.execute("INSERT INTO accommodations(name,kind,description,price,price_unit,capacity,amenities,status,active,created_at) VALUES('Test Villa','Villa','x',2500,'per night',20,'Pool, Wifi','Available',1,'2026-01-01')")
conn.execute("INSERT INTO accommodations(name,kind,description,price,price_unit,capacity,amenities,status,active,created_at) VALUES('Test Cabana','Cottage','x',300,'per person',10,'Grill','Available',1,'2026-01-01')")
conn.execute("INSERT INTO accommodations(name,kind,description,price,price_unit,capacity,amenities,status,active,created_at) VALUES('Closed Room','Room','x',1000,'per booking',4,'','Maintenance',1,'2026-01-01')")
conn.commit()
VILLA = conn.execute("SELECT id FROM accommodations WHERE name='Test Villa'").fetchone()['id']
CABANA = conn.execute("SELECT id FROM accommodations WHERE name='Test Cabana'").fetchone()['id']
CLOSED = conn.execute("SELECT id FROM accommodations WHERE name='Closed Room'").fetchone()['id']

def booking(**over):
    d = dict(name='Juan Dela Cruz', email='juan@example.com', phone='09171234567', facebook='', booking_type='Overnight',
             accommodation_id=VILLA, guests='4', checkin=D(10), checkout=D(12), message='Near the pool', agree='1')
    d.update(over); return d

def verify_guest(c, name='Juan Dela Cruz'):
    """Seed a completed identity verification so the booking gate can open."""
    key = 'testverify-' + lz.secrets.token_hex(8)
    desc = lz.json.dumps([0.0] * 128)
    stamp = lz.now()
    cur = conn.execute(
        'INSERT INTO identity_verifications(verify_key,status,stage,full_name,dob,address,id_number,expiry,age,'
        'id_descriptor,selfie_descriptor,match_score,consent,created_at,updated_at,verified_at) '
        'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)',
        (key, 'Verified', 'verified', name, '1990-05-12', '12 Sample Street, Batangas',
         'PHL-1234-5678-9012', '2029-05-12', 36, desc, desc, 0.21, stamp, stamp, stamp))
    conn.commit()
    with c.session_transaction() as s:
        s['verify_id'] = cur.lastrowid
        s['verify_key'] = key
        s['verify_stage'] = 'verified'
    return cur.lastrowid

guest = client()
verify_guest(guest)
# ---- 0. database upgrade / auto-init
check('DB upgrade: backup copy made before changing an existing database', any('before_upgrade' in f for f in os.listdir(lz.BACKUP_DIR)))
check('DB upgrade: old owner account, resort name and maintenance record preserved', conn.execute("SELECT name FROM users WHERE email='owner@lazaro.local'").fetchone()[0] == 'Old Owner' and conn.execute('SELECT name FROM resort').fetchone()[0] == 'Old Resort Name' and conn.execute("SELECT COUNT(*) FROM maintenance WHERE reference='MNT-OLD'").fetchone()[0] == 1)
check('DB upgrade: new columns added, old status Reported mapped to Pending', conn.execute("SELECT status FROM maintenance WHERE reference='MNT-OLD'").fetchone()[0] == 'Pending' and 'blocks_accommodation' in [r[1] for r in conn.execute('PRAGMA table_info(maintenance)')])
check('DB auto-initialises missing tables (guests, reservations, payments, notifications, logs)', all(conn.execute("SELECT 1 FROM sqlite_master WHERE name=?", (t,)).fetchone() for t in ('guests','reservations','payments','notifications','activity_logs')))

# ---- guest pages
for url in ('/', '/rooms', f'/rooms/{VILLA}', '/book', '/track', '/login'):
    check(f'Guest page {url} loads', guest.get(url).status_code == 200)

# ---- 1. valid guest booking
r = post(guest, '/book', booking())
check('1. Valid booking redirects to confirmation', r.status_code == 302 and '/booking/' in r.headers['Location'], r.status_code)
ref = re.search(r'/booking/(LZR-\d{5,})', r.headers.get('Location', '')).group(1)
check('1. Booking reference is LZR-00000',
      re.fullmatch(r'LZR-\d{5,}', ref) is not None, ref)
page = guest.get(r.headers['Location']).get_data(as_text=True)
check('1. Confirmation shows reference, dates, status Pending', ref in page and 'Pending' in page and 'Juan Dela Cruz' in page)
row = conn.execute('SELECT * FROM reservations WHERE reference=?', (ref,)).fetchone()
check('1. Saved to database with 2 nights x 2,500 = 5,000', row and row['amount'] == 5000.0, row['amount'] if row else None)
check('1. Notification created for Owner', conn.execute("SELECT COUNT(*) FROM notifications WHERE related_id=? AND category='Bookings'", (row['id'],)).fetchone()[0] >= 1)

# ---- pricing per person / day-use
r = post(guest, '/book', booking(accommodation_id=CABANA, booking_type='Day-use', checkout='', guests='6', checkin=D(5), email='maria@example.com', phone='09181112222'))
ref2 = re.search(r'/booking/(LZR-\d{5,})', r.headers.get('Location', '')).group(1)
check('1b. Day-use per-person pricing 6 x 300 = 1,800', conn.execute('SELECT amount FROM reservations WHERE reference=?', (ref2,)).fetchone()[0] == 1800.0)

# ---- 2. invalid dates keep entered data and show messages
r = post(guest, '/book', booking(checkin=D(10), checkout=D(10)))
html = r.get_data(as_text=True)
check('2. Checkout same as check-in is rejected with message', r.status_code == 422 and 'Check-out must be later' in html)
check('2. Entered data is kept after error', 'Juan Dela Cruz' in html and 'juan@example.com' in html and 'Near the pool' in html)
r = post(guest, '/book', booking(checkin=D(10), checkout=D(8)))
check('2. Checkout earlier than check-in rejected', r.status_code == 422 and 'Check-out must be later' in r.get_data(as_text=True))
r = post(guest, '/book', booking(checkin=D(-3), checkout=D(2)))
check('2. Past check-in rejected', r.status_code == 422 and 'cannot be in the past' in r.get_data(as_text=True))
r = post(guest, '/book', booking(checkin='not-a-date'))
check('2. Garbage date shows friendly message (no crash)', r.status_code == 422 and 'valid check-in' in r.get_data(as_text=True))
r = post(guest, '/book', booking(phone='12345'))
check('2. Bad phone rejected', r.status_code == 422 and '11-digit' in r.get_data(as_text=True))
r = post(guest, '/book', booking(guests='999'))
check('2. Over-capacity guests rejected', r.status_code == 422 and 'up to 20 guests' in r.get_data(as_text=True))
for bad_count in ('0', '-5', 'abc', '9' * 400):
    r = post(guest, '/book', booking(guests=bad_count))
    html_bad = r.get_data(as_text=True)
    check(f'2. Invalid guest count {bad_count[:12]!r} is rejected without a crash',
          r.status_code == 422 and 'Number of guests' in html_bad, r.status_code)
api_cap = guest.get(f'/api/availability?accommodation_id={VILLA}&checkin={D(10)}&checkout={D(12)}&guests=21').get_json()
check('2. Availability API refuses guests above capacity', api_cap.get('available') is False and api_cap.get('state') == 'capacity', api_cap)
api_huge = guest.get(f'/api/availability?accommodation_id={CABANA}&checkin={D(5)}&checkout={D(6)}&guests={"9" * 400}').get_json()
check('2. Huge guest count returns JSON, not a 500', isinstance(api_huge, dict) and api_huge.get('state') in ('invalid', 'capacity'), api_huge)
api_zero = guest.get(f'/api/availability?accommodation_id={VILLA}&checkin={D(10)}&checkout={D(12)}&guests=0').get_json()
check('2. Zero guests returns an invalid-state quote', api_zero.get('state') == 'invalid' and api_zero.get('available') is False, api_zero)
r = post(guest, '/book', booking(agree=''))
check('2. Terms must be accepted', r.status_code == 422)

# ---- 3. unavailable accommodation
r = post(guest, '/book', booking(accommodation_id=CLOSED, guests='2'))
check('3. Booking under-maintenance accommodation rejected', r.status_code == 422 and 'under maintenance' in r.get_data(as_text=True))
api = guest.get(f'/api/availability?accommodation_id={CLOSED}&checkin={D(10)}&checkout={D(12)}&guests=2').get_json()
check('3. Availability API reports unavailable', api['available'] is False)

# ---- 4. overlapping requests
owner = client()
r = post(owner, '/login', {'email': 'owner@lazaro.local', 'password': 'Owner123!'})
owner_pw_ok = r.status_code == 302
if not owner_pw_ok:  # existing DB may have a changed password; create a known owner for testing
    conn.execute("UPDATE users SET password_hash=? WHERE role='Owner'", (lz.generate_password_hash('Owner123!'),)); conn.commit()
    r = post(owner, '/login', {'email': 'owner@lazaro.local', 'password': 'Owner123!'})
check('6. Owner login works', r.status_code == 302)
check('3. No date conflict before an overlapping request exists', 'Date conflict' not in owner.get('/reservations').get_data(as_text=True))
r = post(guest, '/book', booking(name='Pedro Penduko', email='pedro@example.com', phone='09191112222', checkin=D(11), checkout=D(13)))
check('4. Overlapping PENDING request accepted (staff review)', r.status_code == 302, r.status_code)
ref3 = re.search(r'/booking/(LZR-\d{5,})', r.headers['Location']).group(1)
rid1 = row['id']; rid3 = conn.execute('SELECT id FROM reservations WHERE reference=?', (ref3,)).fetchone()[0]
check('4. Staff list flags the date conflict', 'Date conflict' in owner.get('/reservations').get_data(as_text=True))
r = post(owner, f'/reservation/{rid1}/confirm', {'next': '/dashboard'})
check('4. Owner confirms first booking', conn.execute('SELECT status FROM reservations WHERE id=?', (rid1,)).fetchone()[0] == 'Confirmed')
r = post(owner, f'/reservation/{rid3}/confirm', {'next': '/dashboard'})
check('4. Confirming overlapping booking is blocked', conn.execute('SELECT status FROM reservations WHERE id=?', (rid3,)).fetchone()[0] == 'Pending')
r = post(guest, '/book', booking(name='Ana Reyes', email='ana@example.com', phone='09201112222', checkin=D(11), checkout=D(13)))
check('4. New request over CONFIRMED dates rejected', r.status_code == 422 and 'already booked' in r.get_data(as_text=True))
r = post(guest, '/book', booking(name='Ana Reyes', email='ana@example.com', phone='09201112222', checkin=D(12), checkout=D(14)))
check('4. Back-to-back (check-in on prior check-out day) allowed', r.status_code == 302, r.status_code)
api = guest.get(f'/api/availability?accommodation_id={VILLA}&checkin={D(10)}&checkout={D(12)}&guests=4').get_json()
check('4. Availability API reports booked', api['available'] is False and api['state'] == 'booked')
r = post(guest, '/book', booking())
check('4. Duplicate submission by same guest blocked', r.status_code == 422)
post(owner, f'/reservation/{rid3}/decline', {'reason': 'Dates taken', 'next': '/dashboard'})
check('4. Decline works and stores reason', conn.execute('SELECT status,decline_reason FROM reservations WHERE id=?', (rid3,)).fetchone()[:] == ('Declined', 'Dates taken'))

# ---- 5. reference generation + retrieval
refs = [x[0] for x in conn.execute('SELECT reference FROM reservations')]
check('5. References are unique', len(refs) == len(set(refs)))
t = client()
r = post(t, '/track', {'ref': ref, 'contact': '09171234567'})
check('5. Track with reference + phone works', r.status_code == 302 and ref in r.headers['Location'])
t2 = client(); r = post(t2, '/track', {'ref': ref, 'contact': 'juan@example.com'})
check('5. Track with reference + email works', r.status_code == 302)
t3 = client(); r = post(t3, '/track', {'ref': ref, 'contact': '09999999999'})
check('5. Wrong contact does not reveal booking', r.status_code == 200 and 'Juan' not in r.get_data(as_text=True))
check('5. Booking page needs verification (privacy)', client().get(f'/booking/{ref}').status_code == 302)

# ---- 6. staff accounts, roles, permissions
r = post(owner, '/staff', {'action': 'create', 'name': 'Staff One', 'email': 'staff1@lazaro.local', 'password': 'StaffPass1', 'can_bookings': '1', 'can_maintenance': '1'})
staff = client(); r = post(staff, '/login', {'email': 'staff1@lazaro.local', 'password': 'StaffPass1'})
check('6. Staff login works', r.status_code == 302)
check('6. Staff can open dashboard', staff.get('/dashboard').status_code == 200)
for url in ('/staff', '/admin/accommodations', '/activity', '/reports', '/payments'):
    check(f'6. Staff blocked from {url}', staff.get(url).status_code == 403)
check('6. Guest redirected from /dashboard to login', guest.get('/dashboard').status_code == 302)
check('6. Staff cannot POST owner actions', post(staff, '/staff', {'action': 'toggle', 'id': '1'}).status_code == 403)
check('6. Staff without guest-records permission sees a masked phone on the detail page', '09171234567' not in staff.get(f'/reservation/{rid1}').get_data(as_text=True))
post(owner, '/staff', {'action': 'permissions', 'id': str(conn.execute("SELECT id FROM users WHERE email='staff1@lazaro.local'").fetchone()[0]), 'can_bookings': '1', 'can_maintenance': '1'})
page = staff.get('/dashboard').get_data(as_text=True)
check('6. Without guest permission phone is masked, email hidden', '09171234567' not in page and 'juan@example.com' not in page)
check('6. CSRF: POST without token rejected', lz.app.test_client().post('/login', data={'email': 'a', 'password': 'b'}).status_code == 400)
check('6. Wrong password rejected', post(client(), '/login', {'email': 'owner@lazaro.local', 'password': 'nope'}).status_code == 200)

# ---- 7. calendar and reservations table
d = owner.get('/dashboard')
html = d.get_data(as_text=True)
check('7. Calendar & reservations table render (no TypeError)', d.status_code == 200 and 'cal-grid' in html and 'reservationTable' in owner.get('/reservations').get_data(as_text=True))
check('7. Summary counters and old icon rail removed from dashboard', 'class="kpi' not in html and 'Arriving today' not in html and 'rail-link' not in html)
check('7. Sidebar logo toggles dashboards; no arrow button; sidebar Log out present, no duplicate top-bar logout', 'id="sidebarToggle"' in html and 'class="brand brand-fixed sidebar-logo-toggle"' in html and 'sb-rail' not in html and 'sb-toggle-label' not in html and 'id="logoutButton"' in html and 'top-logout' not in html and html.count('action="/logout"') == 1)
check('7. No big shortcut cards on dashboard', 'quick-links' not in html and 'shortcut' not in html.lower())
check('7. Logout present in sidebar', 'logoutButton' in html)
check('7. Notification bell uses SVG icon', 'notification-bell' in html or 'aria-label="Notifications' in html)
check('7. Profile menu in markup, closed by default', 'id="profileMenu"' in html and 'menu open' not in html)
check('7. Calendar month navigation works', owner.get('/dashboard?month=2027-02').status_code == 200 and owner.get('/dashboard?month=garbage').status_code == 200)
check('7. Search by guest name', 'Juan Dela Cruz' in owner.get('/reservations?q=Juan').get_data(as_text=True))
check('7. Filter by status', 'Declined' in owner.get('/reservations?status=Declined').get_data(as_text=True))
check('7. Booked dates marked on calendar', ('s-partial' in (pg := owner.get(f'/dashboard?month={D(10)[:7]}&acc={VILLA}').get_data(as_text=True)) or 's-booked' in pg))
check('7. Owner calendar exposes every booking status', 'lg-declined' in html and 'lg-cancelled' in html)
check('7. Detail page loads', owner.get(f'/reservation/{rid1}').status_code == 200)
post(owner, f'/reservation/{rid1}/checkin', {}); post(owner, f'/reservation/{rid1}/checkout', {})
check('7. Check-in then check-out flow', conn.execute('SELECT status FROM reservations WHERE id=?', (rid1,)).fetchone()[0] == 'Checked-out')
rid2 = conn.execute('SELECT id FROM reservations WHERE reference=?', (ref2,)).fetchone()[0]
post(owner, f'/reservation/{rid2}/confirm', {}); post(owner, f'/reservation/{rid2}/cancel', {'reason': 'Guest request'})
check('7. Cancel confirmed reservation', conn.execute('SELECT status FROM reservations WHERE id=?', (rid2,)).fetchone()[0] == 'Cancelled')
all_status_cal = owner.get(f'/dashboard?month={D(10)[:7]}').get_data(as_text=True)
check('7. Rejected and cancelled bookings appear in owner calendar', 'Declined' in all_status_cal and 'Cancelled' in all_status_cal)
check('7. Invalid transition refused', post(owner, f'/reservation/{rid2}/checkin', {}, follow_redirects=True).status_code == 200 and conn.execute('SELECT status FROM reservations WHERE id=?', (rid2,)).fetchone()[0] == 'Cancelled')
# payments
rid4 = conn.execute("SELECT id FROM reservations WHERE status='Pending' LIMIT 1").fetchone()[0]
post(owner, f'/reservation/{rid4}/confirm', {})
amt = conn.execute('SELECT amount FROM reservations WHERE id=?', (rid4,)).fetchone()[0]
post(owner, '/payments', {'reservation_id': rid4, 'amount': '1000', 'method': 'Cash'})
check('7. Payment recorded, status Partially Paid', conn.execute('SELECT payment_status FROM reservations WHERE id=?', (rid4,)).fetchone()[0] == 'Partially Paid')
post(owner, '/payments', {'reservation_id': rid4, 'amount': str(amt * 5), 'method': 'Cash'})
check('7. Overpayment rejected', conn.execute('SELECT COUNT(*) FROM payments WHERE reservation_id=?', (rid4,)).fetchone()[0] == 1)

# ---- 8. analytics
a = owner.get('/analytics'); html = a.get_data(as_text=True)
check('8. Analytics page loads with both charts', a.status_code == 200 and 'id="lineChart"' in html and 'id="donutChart"' in html)
import json
data = json.loads(re.search(r'id="chartData">(.*?)</script>', html, re.S).group(1))
db_total = conn.execute('SELECT COUNT(*) FROM reservations').fetchone()[0]
check('8. Line graph values come from DB (sum == reservation count)', sum(data['counts']) == db_total, (sum(data['counts']), db_total))
st = {x['label']: x['value'] for x in data['status']}
db_st = {r[0]: r[1] for r in conn.execute('SELECT status,COUNT(*) FROM reservations GROUP BY status')}
ui_labels = {'Declined': 'Rejected', 'Checked-out': 'Completed'}
db_st_ui = {ui_labels.get(k, k): v for k, v in db_st.items()}
check('8. Doughnut status counts match DB labels for all 6 statuses', all(st[k] == db_st_ui.get(k, 0) for k in st) and len(st) == 6, (st, db_st_ui))
check('8. Old metric cards replaced; charts come first on Analytics', 'class="metric' not in html and 'statGrid' not in html and 'lineChart' in html and 'occChart' in html)
check('8. Revenue not labelled profit', 'Profit' not in html.replace('Profit is not shown', '').replace('Neither is profit', '').replace('not profit', ''))
check('8. Collections equal verified payments', f"{1000:,.2f}" in html)
check('8. Date-range filter works', owner.get(f'/analytics?range=custom&from={D(-5)}&to={D(0)}').status_code == 200 and owner.get('/analytics?range=all').status_code == 200 and owner.get('/analytics?range=custom&from=bad&to=bad').status_code == 200)
check('8. Summaries removed; compact detail tiles present',
      all(f'data-period-panel="{p}"' not in html for p in ('daily', 'weekly', 'monthly')) and
      all(f'data-analytics-view="{v}"' in html for v in ('occ', 'pay', 'meth', 'perf')))
check('8. Reports page + CSV export (owner)', owner.get('/reports?period=weekly').status_code == 200 and owner.get('/reports.csv?period=monthly').mimetype == 'text/csv')
html_staff = staff.get('/analytics').get_data(as_text=True)
check('8. Staff without payment permission sees no money figures', 'Verified collections' not in html_staff and 'Outstanding balance' not in html_staff)
check('8. Staff without payment permission sees no payment summary on a reservation', 'Payment summary' not in staff.get(f'/reservation/{rid1}').get_data(as_text=True))
# Grant payments permission and confirm money visibility follows permission, not role.
staff_id = conn.execute("SELECT id FROM users WHERE email='staff1@lazaro.local'").fetchone()[0]
post(owner, '/staff', {'action': 'permissions', 'id': str(staff_id), 'can_bookings': '1', 'can_maintenance': '1', 'can_payments': '1'})
html_staff_paid = staff.get('/analytics').get_data(as_text=True)
check('8. Staff with payment permission sees money figures',
      'Verified collections' in html_staff_paid and 'Outstanding balance' in html_staff_paid and
      'data-analytics-view="pay"' in html_staff_paid)
check('8. Staff with payment permission sees payment summary on a reservation', 'Payment summary' in staff.get(f'/reservation/{rid1}').get_data(as_text=True))
check('8. Analytics exposes money-visibility marker', 'data-show-money="1"' in html_staff_paid)
# Outstanding balance must be scoped to the selected check-in range.
conn.execute("INSERT INTO reservations(reference,guest_id,accommodation_id,checkin,checkout,booking_type,guests_count,amount,status,payment_status,message,created_at,updated_at) VALUES('FUTURE-HIGH',?,?,?,?,?,?,?,?,?,?,?,?)",
             (conn.execute("SELECT id FROM guests LIMIT 1").fetchone()[0], VILLA, D(70), D(72), 'Overnight', 2, 77777.0, 'Confirmed', 'Unpaid', '', D(69) + ' 09:00:00', lz.now()))
conn.commit()
html_future = owner.get(f'/analytics?range=custom&from={D(69)}&to={D(73)}').get_data(as_text=True)
m_future = re.search(r'data-outstanding="([\d.]+)"', html_future)
check('8. Outstanding balance includes a high-value booking inside the check-in range', bool(m_future) and float(m_future.group(1)) >= 77777, m_future.group(1) if m_future else None)
html_past = owner.get(f'/analytics?range=custom&from={D(0)}&to={D(20)}').get_data(as_text=True)
m_past = re.search(r'data-outstanding="([\d.]+)"', html_past)
check('8. Outstanding balance excludes check-ins outside the range', bool(m_past) and float(m_past.group(1)) < 77777, m_past.group(1) if m_past else None)
# Long ranges must not be silently truncated to the last 36 months.
html_long = owner.get('/analytics?range=custom&from=2020-01-01&to=2026-12-31').get_data(as_text=True)
long_data = json.loads(re.search(r'id="chartData">(.*?)</script>', html_long, re.S).group(1))
check('8. Long date ranges are not silently truncated', len(long_data['months']) == 84, len(long_data['months']))
check('8. Day-use visits do not consume room-nights', lz.occupancy(conn, date.fromisoformat(D(5)), date.fromisoformat(D(5))) is None)

# ---- 9. maintenance
r = post(owner, '/maintenance', {'facility': 'Pool pump', 'accommodation_id': str(VILLA), 'category': 'Pool', 'priority': 'High', 'description': 'Noisy motor', 'block': 'yes'})
mid = conn.execute('SELECT id FROM maintenance ORDER BY id DESC LIMIT 1').fetchone()[0]
check('9. Maintenance record created', conn.execute('SELECT status FROM maintenance WHERE id=?', (mid,)).fetchone()[0] == 'Pending')
before_dup = conn.execute('SELECT COUNT(*) FROM maintenance').fetchone()[0]
r_dup = post(owner, '/maintenance', {'facility': '  Pool   pump ', 'accommodation_id': str(VILLA), 'category': 'Pool', 'priority': 'High', 'description': ' Noisy  motor ', 'block': 'yes'})
after_dup = conn.execute('SELECT COUNT(*) FROM maintenance').fetchone()[0]
check('9. Same maintenance report is not created twice',
      after_dup == before_dup and r_dup.status_code == 302 and
      f'/maintenance?record={mid}' in r_dup.headers.get('Location', ''),
      (before_dup, after_dup, r_dup.status_code, r_dup.headers.get('Location')))
check('9. Accommodation auto-marked unavailable', conn.execute('SELECT status FROM accommodations WHERE id=?', (VILLA,)).fetchone()[0] == 'Maintenance')
# The earlier checkout anonymized this guest's identity record; re-verify to
# exercise the maintenance validation rather than the verification gate.
verify_guest(guest)
r = post(guest, '/book', booking(name='Zed', email='zed@example.com', phone='09211112222', checkin=D(30), checkout=D(31)))
check('9. Guests cannot book accommodation under maintenance', r.status_code == 422, r.status_code)
# The maintenance form has no hidden fallback input: an unchecked box clears the block.
post(owner, f'/maintenance/{mid}/update', {'status': 'In Progress', 'resolution': ''})
check('9. Unchecking the block option during update frees the accommodation',
      conn.execute('SELECT blocks_accommodation FROM maintenance WHERE id=?', (mid,)).fetchone()[0] == 0 and
      conn.execute('SELECT status FROM accommodations WHERE id=?', (VILLA,)).fetchone()[0] == 'Available')
post(owner, f'/maintenance/{mid}/update', {'status': 'In Progress', 'resolution': '', 'block': 'yes'})
check('9. Re-checking the block option during update marks it unavailable again',
      conn.execute('SELECT status FROM accommodations WHERE id=?', (VILLA,)).fetchone()[0] == 'Maintenance')
occ_now = lz.occupancy(conn, date.fromisoformat(D(10)), date.fromisoformat(D(10)))
available_now = conn.execute("SELECT COUNT(*) FROM accommodations WHERE active=1 AND status='Available'").fetchone()[0]
check('9. Occupancy capacity excludes accommodations under maintenance', bool(occ_now) and occ_now['capacity'] == available_now)
post(staff, f'/maintenance/{mid}/update', {'status': 'In Progress', 'resolution': ''})
check('9. Staff can update to In Progress', conn.execute('SELECT status,updated_by FROM maintenance WHERE id=?', (mid,)).fetchone()[0] == 'In Progress')
post(owner, f'/maintenance/{mid}/update', {'status': 'Completed', 'resolution': ''})
check('9. Completing requires action taken', conn.execute('SELECT status FROM maintenance WHERE id=?', (mid,)).fetchone()[0] == 'In Progress')
post(owner, f'/maintenance/{mid}/update', {'status': 'Completed', 'resolution': 'Replaced motor', 'completed_on': D(0)})
m = conn.execute('SELECT * FROM maintenance WHERE id=?', (mid,)).fetchone()
check('9. Completed saves action taken + completion date', m['status'] == 'Completed' and m['resolution'] == 'Replaced motor' and m['resolved_at'] == D(0))
check('9. Accommodation restored to Available after completion', conn.execute('SELECT status FROM accommodations WHERE id=?', (VILLA,)).fetchone()[0] == 'Available')
# An assigned staff member without the general maintenance permission can still
# update their own report; the owner dashboard reads the very same row.
post(owner, '/staff', {'action': 'create', 'name': 'Staff Two', 'email': 'staff2@lazaro.local', 'password': 'StaffPass2', 'can_bookings': '1'})
assignee_id = conn.execute("SELECT id FROM users WHERE email='staff2@lazaro.local'").fetchone()[0]
post(owner, f'/maintenance/{mid}/update', {'status': 'Completed', 'resolution': 'Replaced motor', 'completed_on': D(0), 'assigned_to': str(assignee_id)})
assignee = client()
post(assignee, '/login', {'email': 'staff2@lazaro.local', 'password': 'StaffPass2'})
focused_page = assignee.get(f'/maintenance?record={mid}').get_data(as_text=True)
check('9. Assignee without maintenance permission can update only their own report',
      'Update this report' in focused_page and 'id="st%d"' % mid in focused_page and
      'id="as%d"' % mid not in focused_page)
r = post(assignee, f'/maintenance/{mid}/update', {'status': 'In Progress', 'resolution': 'Rechecking motor', 'assigned_to': '1', 'block': 'yes'})
owner_view = owner.get(f'/maintenance?record={mid}').get_data(as_text=True)
saved = conn.execute('SELECT status,assigned_to,resolution,blocks_accommodation,updated_by FROM maintenance WHERE id=?', (mid,)).fetchone()
check('9. Assignee update is reflected on the owner dashboard without a second update',
      r.status_code == 302 and saved['status'] == 'In Progress' and
      saved['resolution'] == 'Rechecking motor' and saved['assigned_to'] == assignee_id and
      saved['blocks_accommodation'] == 0 and saved['updated_by'] == assignee_id and
      'Rechecking motor' in owner_view and 'In Progress' in owner_view)
check('9. Filters work', owner.get('/maintenance?status=Completed&priority=High').status_code == 200)
check('9. Activity log records actions', conn.execute("SELECT COUNT(*) FROM activity_logs WHERE action LIKE '%maintenance%'").fetchone()[0] >= 3)

# ---- 10. UI structure
sidebar = owner.get('/profile').get_data(as_text=True)
nav = re.findall(r'class="nav-item[^"]*"[^>]*>.*?<span>(.*?)</span>', sidebar)
check('10. Sidebar has no duplicate Account items (Profile/Settings live in the profile menu)', nav and 'Account Settings' not in nav and 'Account and Resort Profile' not in nav and len(nav) == len(set(nav)) and 'Account &amp; resort profile' in html, nav)
check('10. Edit Profile / Resort Information merged into one page', 'Edit Profile' not in sidebar and 'Saved Info' not in sidebar)
css = open(os.path.join(lz.BASE_DIR, 'static', 'style.css')).read()
check('10. Dark and light theme variables defined', 'html[data-theme="dark"]' in css and 'backdrop-filter' in css)
check('10. HUD theme file defines dark + light variables', 'style.css' in open('static/style.css').name and 'html[data-theme="dark"]' in open('static/style.css').read())
mysql_path = ROOT / 'lazaro_resort_mysql.sql'
if mysql_path.exists():
    check('10. MySQL schema includes the accommodation_photos table', 'CREATE TABLE IF NOT EXISTS accommodation_photos' in mysql_path.read_text())
else:
    print('SKIP  Legacy MySQL export is not included in the SQLite submission')
azure_css = open(os.path.join(lz.BASE_DIR, 'static', 'azure.css')).read()
base_tpl = open(os.path.join(lz.BASE_DIR, 'templates', 'base.html')).read()
check('10. Azure design layer loaded after the other stylesheets', 'azure.css' in base_tpl and 'html[data-theme="dark"]' in azure_css)
def read_tpl(name):
    with open(os.path.join(lz.BASE_DIR, 'templates', name), encoding='utf-8') as fh:
        return fh.read()

for tpl in ('base.html', 'guest_base.html', 'login.html', 'error.html'):
    body = read_tpl(tpl)
    check(f'10. {tpl} loads the full CSS stack including azure.css', all(x in body for x in
          ('style.css', 'lazaro.css', 'enhancements.css', 'azure.css')))
check('10. Login and error pages default to light mode',
      "getItem('lazaro-theme')==='dark'" in read_tpl('login.html') and
      "getItem('lazaro-theme')==='dark'" in read_tpl('error.html'))
error_tpl = read_tpl('error.html')
check('10. Error page uses the leaves logo, not an emoji', 'lazaro-logo.png' in error_tpl and '🌴' not in error_tpl)
# A missing `summary` context must never 500 on the activity / payments history panels.
with lz.app.test_request_context('/'):
    for tpl in ('activity.html', '_payments_history.html'):
        try:
            lz.render_template(tpl)
            ok = True
        except Exception:
            ok = False
        check(f'10. {tpl} renders without a summary context', ok)
login_html = guest.get('/login').get_data(as_text=True)
check('10. Login: no demo credentials, show/hide password', 'Owner123' not in login_html and 'data-toggle-password' in login_html and 'Staff / Owner' not in login_html)
check('10. Settings page: password change works', post(owner, '/settings', {'action': 'password', 'current_password': 'Owner123!', 'new_password': 'NewOwner123', 'confirm_password': 'NewOwner123'}).status_code == 302 and lz.check_password_hash(conn.execute("SELECT password_hash FROM users WHERE role='Owner'").fetchone()[0], 'NewOwner123'))
check('10. Owner DB backup works', post(owner, '/settings', {'action': 'backup'}).status_code == 302 and any('manual' in f for f in os.listdir(lz.BACKUP_DIR)))
for url in ('/notifications', '/profile', '/settings', '/maintenance', '/staff', '/admin/accommodations', '/activity', '/payments', '/reports'):
    check(f'10. Owner page {url} loads', owner.get(url).status_code == 200)
check('10. Notifications mark-all-read', post(owner, '/notifications', {'action': 'all'}).status_code == 302)
original_save_image = lz.save_image
lz.save_image = lambda upload: 'test-payment-qr.png'  # keep test uploads out of static/uploads
try:
    profile_post = post(owner, '/profile', {'action': 'resort', 'name': 'Lazaro Private Resort', 'bank_name': 'Test Bank',
                                           'bank_account_number': '1234567890', 'gcash_number': '09171234567',
                                           'payment_instructions': 'Pay after confirmation.',
                                           'payment_qr': (io.BytesIO(b'fake-qr'), 'qr.png')})
finally:
    lz.save_image = original_save_image
resort_saved = conn.execute('SELECT bank_name,bank_account_number,gcash_number,payment_qr,payment_instructions FROM resort WHERE id=1').fetchone()
check('10. Owner-configurable payment details are saved', profile_post.status_code == 302 and
      resort_saved['bank_name'] == 'Test Bank' and resort_saved['bank_account_number'] == '1234567890' and
      resort_saved['gcash_number'] == '09171234567' and resort_saved['payment_qr'] == 'test-payment-qr.png', tuple(resort_saved))
res_page = owner.get('/reservations').get_data(as_text=True)
owner_detail_page = owner.get('/reservation/%d' % rid4).get_data(as_text=True)
check('10. Pay-through options stay out of the owner portal',
      all(all(text not in page for text in ('Pay through:', 'Test Bank', '1234567890',
                                            'uploads/test-payment-qr.png', '<b>Cash</b>'))
          for page in (res_page, owner_detail_page)))
conf_page = guest.get('/booking/' + ref).get_data(as_text=True)
check('10. Guest confirmation keeps simple pay-through text and the resort QR',
      'Pay through:' in conf_page and '1234567890' in conf_page and '09171234567' in conf_page and
      'uploads/test-payment-qr.png' in conf_page and '<b>Cash</b>' in conf_page and
      'e-wallet such as GCash' in conf_page)
captured_mail = []
original_booking_email = lz.send_email
try:
    lz.send_email = lambda to, subject, body: (captured_mail.append(body), True)[1]
    with lz.app.app_context():
        lz.send_booking_emails(ref)
finally:
    lz.send_email = original_booking_email
booking_mail = '\n'.join(captured_mail)
check('10. Booking email body carries the configured pay-through details',
      'Pay through: Cash' in booking_mail and 'Test Bank' in booking_mail and
      '1234567890' in booking_mail and '09171234567' in booking_mail and
      'Bank QR code' in booking_mail and 'Pay after confirmation.' in booking_mail,
      booking_mail[-240:])
check('10. Payments can record a GCash payment', post(owner, '/payments', {'reservation_id': rid4, 'amount': '1', 'method': 'GCash'}).status_code == 302 and
      conn.execute("SELECT COUNT(*) FROM payments WHERE method='GCash'").fetchone()[0] == 1)
del_acc = conn.execute("SELECT id,name FROM accommodations WHERE active=1 AND name<>'Whole Resort' ORDER BY id LIMIT 1").fetchone()
acc_page = owner.get('/admin/accommodations').get_data(as_text=True)
check('10. Accommodation list has a delete button with a confirmation',
      'data-confirm="Delete ' + del_acc['name'] in acc_page and 'action" value="delete"' in acc_page and 'btn-danger' in acc_page)
res_before_delete = conn.execute('SELECT COUNT(*) FROM reservations').fetchone()[0]
r = post(owner, '/admin/accommodations', {'action': 'delete', 'id': str(del_acc['id'])})
check('10. Delete deactivates the accommodation',
      r.status_code == 302 and conn.execute('SELECT active FROM accommodations WHERE id=?', (del_acc['id'],)).fetchone()[0] == 0)
guest_rooms = guest.get('/rooms').get_data(as_text=True)
guest_cards = guest_rooms.split('<div class="grid g3', 1)[-1]
check('10. Deleted accommodation disappears from the guest room list',
      del_acc['name'] not in guest_cards, del_acc['name'])
check('10. Delete keeps existing reservations',
      conn.execute('SELECT COUNT(*) FROM reservations').fetchone()[0] == res_before_delete)
check('10. Delete is reversible in the owner edit form',
      'value="' + str(del_acc['id']) + '"' in owner.get('/admin/accommodations?edit=' + str(del_acc['id'])).get_data(as_text=True))
check('10. Logout works and blocks dashboard', post(owner, '/logout').status_code == 302 and owner.get('/dashboard').status_code == 302)
check('10. 404 page is friendly', guest.get('/nope').status_code == 404 and 'Page not found' in guest.get('/nope').get_data(as_text=True))

# ---- 11. self-service password reset: emailed 6-digit code, no links
sent = []
original_send_email = lz.send_email
lz.send_email = lambda to, subject, body: (sent.append((to, subject, body)), True)[1]
try:
    forgot = client()
    r = post(forgot, '/forgot-password', {'email': 'owner@lazaro.local'})
    check('11. Forgot-password link exists on the login page',
          'forgot-password' in guest.get('/login').get_data(as_text=True))
    check('11. Forgot password sends a neutral response',
          r.status_code == 302 and '/reset-password' in r.headers['Location'] and
          'If an active account exists' not in forgot.get('/reset-password').get_data(as_text=True))
    body = sent[0][2] if sent else ''
    code_match = re.search(r'\b(\d{6})\b', body)
    check('11. Reset email carries a 6-digit code and no link',
          len(sent) == 1 and bool(code_match) and '/reset-password/' not in body)
    check('11. Codes for a local-only account go to the resort inbox',
          len(sent) == 1 and sent[0][0] == lz.RESORT_EMAIL and 'owner@lazaro.local' in body)
    code = code_match.group(1) if code_match else ''
    r_unknown = post(forgot, '/forgot-password', {'email': 'nobody@example.com'})
    check('11. Unknown email gets the same neutral response and no second email',
          r_unknown.status_code == 302 and len(sent) == 1)

    reset_client = client()
    first_page = reset_client.get('/reset-password').get_data(as_text=True)
    check('11. Reset page asks for the emailed code first',
          'name="code"' in first_page and 'name="new_password"' not in first_page)
    wrong_code = '000000' if code != '000000' else '111111'
    wrong = post(reset_client, '/reset-password',
                 {'action': 'code', 'email': 'owner@lazaro.local', 'code': wrong_code})
    wrong_page = wrong.get_data(as_text=True)
    check('11. A wrong code is rejected without revealing the password fields',
          wrong.status_code == 200 and 'not correct' in wrong_page and 'name="new_password"' not in wrong_page)
    step_two = post(reset_client, '/reset-password',
                    {'action': 'code', 'email': 'owner@lazaro.local', 'code': code})
    step_page = step_two.get_data(as_text=True)
    check('11. A correct code reveals the same change-password fields as Account Settings',
          step_two.status_code == 200 and 'name="new_password"' in step_page and
          'name="confirm_password"' in step_page and 'New password (12+ characters)' in step_page)
    weak = post(reset_client, '/reset-password', {'action': 'password', 'new_password': 'short', 'confirm_password': 'short'})
    check('11. Short new password is rejected', weak.status_code == 200 and 'at least 8 characters' in weak.get_data(as_text=True))
    mismatch = post(reset_client, '/reset-password',
                    {'action': 'password', 'new_password': 'ResetOwner123!', 'confirm_password': 'Different123!'})
    check('11. Mismatched passwords are rejected', mismatch.status_code == 200 and 'do not match' in mismatch.get_data(as_text=True))
    done = post(reset_client, '/reset-password',
                {'action': 'password', 'new_password': 'ResetOwner123!', 'confirm_password': 'ResetOwner123!'})
    check('11. Valid reset redirects to login', done.status_code == 302 and '/login' in done.headers['Location'])
    check('11. New password works and the old one does not',
          lz.check_password_hash(conn.execute("SELECT password_hash FROM users WHERE role='Owner'").fetchone()[0], 'ResetOwner123!') and
          not lz.check_password_hash(conn.execute("SELECT password_hash FROM users WHERE role='Owner'").fetchone()[0], 'NewOwner123'))
    reuse = post(client(), '/reset-password', {'action': 'code', 'email': 'owner@lazaro.local', 'code': code})
    check('11. A used code cannot be replayed', 'name="new_password"' not in reuse.get_data(as_text=True))
    legacy = client().get('/reset-password/old-token')
    check('11. Old emailed links now ask for a code',
          legacy.status_code == 302 and '/forgot-password' in legacy.headers['Location'])
    fresh_login = client()
    check('11. Owner can log in with the reset password',
          post(fresh_login, '/login', {'email': 'owner@lazaro.local', 'password': 'ResetOwner123!'}).status_code == 302)
    check('11. Password reset is written to the audit log',
          conn.execute("SELECT COUNT(*) FROM activity_logs WHERE action='Password reset via email code'").fetchone()[0] >= 1)

    sent.clear()
    ts_client = client()
    with ts_client.session_transaction(base_url='https://resort.example.ts.net') as s:
        s['_csrf'] = TOKEN
    ts_client.post('/forgot-password',
                   data={'email': 'owner@lazaro.local', '_csrf': TOKEN},
                   base_url='https://resort.example.ts.net',
                   headers={'X-Forwarded-Proto': 'https'})
    check('11. Reset codes are emailed behind the public Tailscale host',
          len(sent) == 1 and bool(re.search(r'\b(\d{6})\b', sent[0][2])))
finally:
    lz.send_email = original_send_email

app_src = '\n'.join((ROOT / name).read_text(encoding='utf-8') for name in ('config.py', 'notifications.py'))
startup_ps = (ROOT / 'scripts' / 'start_lazaro_tailscale.ps1').read_text(encoding='utf-8')
startup_bat = (ROOT / 'scripts' / 'start_lazaro_tailscale.bat').read_text(encoding='utf-8')
check('Mail settings refresh from .env without restarting Flask',
      'def _load_env_file(path, refresh=False, remember=False):' in app_src and
      "_load_env_file(os.path.join(BASE_DIR, '.env'), remember=True)" in app_src and
      "_load_env_file(os.path.join(BASE_DIR, '.env'), refresh=True)" in app_src)
check('Tailscale startup uses this checkout, not a hard-coded path',
      '$root    = Split-Path -Parent $PSScriptRoot' in startup_ps and
      r'C:\Projects\lazaro-private-resort' not in startup_ps and
      '%~dp0start_lazaro_tailscale.ps1' in startup_bat)
check('Tailscale startup logs email readiness',
      "print('MAIL_CONFIGURED', app.mail_configured())" in startup_ps)

secure_page = guest.get('/', base_url='https://resort.example.ts.net', headers={'X-Forwarded-Proto': 'https'})
check('Security headers are sent on guest pages',
      secure_page.headers.get('X-Content-Type-Options') == 'nosniff' and
      'Content-Security-Policy' in secure_page.headers and
      'Permissions-Policy' in secure_page.headers and
      'Strict-Transport-Security' in secure_page.headers)
check('Production entrypoint and env template are present',
      (ROOT / 'wsgi.py').exists() and 'wsgi:app' in (ROOT / 'Procfile').read_text(encoding='utf-8') and
      'IDENTITY_DEMO_MODE' in (ROOT / '.env.example').read_text(encoding='utf-8'))

stale_guest_id = conn.execute('SELECT id FROM guests ORDER BY id LIMIT 1').fetchone()[0]
stale_ref = 'LZR-STALE-%s' % lz.secrets.token_hex(3).upper()
conn.execute(
    "INSERT INTO reservations(reference,guest_id,accommodation_id,checkin,checkout,guests_count,amount,status,created_at,updated_at) "
    "VALUES(?,?,?,?,?,1,0,'Pending','2020-01-01 00:00:00','2020-01-01 00:00:00')",
    (stale_ref, stale_guest_id, VILLA, D(60), D(61)))
conn.commit()
with lz.app.test_request_context('/'):
    swept = lz.expire_stale_pending(lz.db())
stale_row = conn.execute('SELECT status,decline_reason FROM reservations WHERE reference=?', (stale_ref,)).fetchone()
stale_audit = conn.execute(
    "SELECT 1 FROM booking_status_history h JOIN reservations r ON r.id=h.reservation_id "
    "WHERE r.reference=? AND h.to_status='Declined' AND h.reason='Auto-expired pending request'", (stale_ref,)).fetchone()
check('Stale pending holds auto-expire with a PII-free audit trail',
      swept >= 1 and stale_row['status'] == 'Declined' and
      stale_row['decline_reason'] == 'Auto-expired pending request' and stale_audit is not None)

for _ in range(9):
    locked = post(client(), '/login', {'email': 'lockout@example.com', 'password': 'wrong'})
check('Repeated failed logins are rate-limited', locked.status_code == 429, locked.status_code)

failed = [n for n, ok in results if not ok]
print(f'\n{len(results) - len(failed)}/{len(results)} checks passed')
shutil.rmtree(tmp, ignore_errors=True)
sys.exit(1 if failed else 0)
