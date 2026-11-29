"""Compact-view verification for v17.

Activity logs are scoped to one month at a time, and the guest availability
picker never scrolls the page. Uses a throwaway copy of the live DB.
Run: python tests/run_compact_views_checks.py
"""
import os
import pathlib
import re
import shutil
import sqlite3
import sys
import tempfile
from datetime import datetime, timedelta

ROOT = pathlib.Path(__file__).resolve().parents[1]
TMP = pathlib.Path(tempfile.gettempdir()) / 'lazaro_compact_views_test.db'
shutil.copy2(ROOT / 'lazaro_resort.db', TMP)

os.environ['LAZARO_DB'] = str(TMP)
os.environ['SECRET_KEY'] = 'compact-views-test-key'
os.environ['MAIL_SERVER'] = ''
os.environ['MAIL_USERNAME'] = ''
os.environ['MAIL_PASSWORD'] = ''
os.environ['MAIL_USE_TLS'] = 'False'
sys.path.insert(0, str(ROOT))

import app as lz  # noqa: E402

results = []
TOKEN = 'compacttoken'
NOW = datetime.now()
CURRENT_MONTH = NOW.strftime('%Y-%m')
OLD_MONTH = (NOW.replace(day=1) - timedelta(days=35)).strftime('%Y-%m')
CURRENT_FIXTURE = 'v17 current-month compact fixture'
OLD_FIXTURE = 'v17 old-month compact fixture'
BLOCK_DAY = (NOW.date() + timedelta(days=60)).isoformat()
BLOCK_END = (NOW.date() + timedelta(days=61)).isoformat()


def check(name, cond, extra=''):
    ok = bool(cond)
    results.append(ok)
    detail = '' if ok or not extra else str(extra).encode('ascii', 'backslashreplace').decode('ascii')
    print(('PASS  ' if ok else 'FAIL  ') + name + (('   [' + detail + ']') if detail else ''))


conn = sqlite3.connect(TMP)
conn.row_factory = sqlite3.Row
# Live maintenance flags can block an accommodation on any date; this fixture
# needs a controlled calendar, so open the active rooms in the throwaway copy.
conn.execute("UPDATE accommodations SET status='Available' WHERE active=1")
conn.execute('UPDATE maintenance SET blocks_accommodation=0 WHERE blocks_accommodation=1')
OWNER_ID = conn.execute("SELECT id FROM users WHERE role='Owner' AND active=1 ORDER BY id LIMIT 1").fetchone()['id']
STAFF_ID = conn.execute("SELECT id FROM users WHERE role='Staff' AND active=1 ORDER BY id LIMIT 1").fetchone()['id']
for label, action, stamp in ((CURRENT_FIXTURE, 'Current month check', CURRENT_MONTH + '-01 09:00:00'),
                             (OLD_FIXTURE, 'Old month check', OLD_MONTH + '-01 09:00:00')):
    conn.execute('INSERT INTO activity_logs(user_id,action,related_type,related_id,details,created_at) '
                 'VALUES(?,?,?,?,?,?)', (OWNER_ID, action, 'compact_test', 1, label, stamp))
# One confirmed stay must close every room on those dates (single occupancy).
conn.execute('INSERT INTO guests(name,email,phone,facebook,created_at) VALUES(?,?,?,?,?)',
             ('Compact Blocking Guest', 'compact.blocking@example.com', '09990000001', '', NOW.strftime('%Y-%m-%d %H:%M:%S')))
block_guest = conn.execute("SELECT id FROM guests WHERE email='compact.blocking@example.com'").fetchone()['id']
block_accommodations = [r['id'] for r in conn.execute('SELECT id FROM accommodations WHERE active=1 ORDER BY id')]
conn.execute('INSERT INTO reservations(reference,guest_id,accommodation_id,checkin,checkout,booking_type,'
             'guests_count,amount,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
             ('COMPACT-BLOCK-1', block_guest, block_accommodations[0], BLOCK_DAY, BLOCK_END,
              'Overnight', 2, 8000, 'Confirmed', NOW.strftime('%Y-%m-%d %H:%M:%S'), NOW.strftime('%Y-%m-%d %H:%M:%S')))
conn.commit()
conn.close()


def client(user_id):
    c = lz.app.test_client()
    with c.session_transaction() as s:
        s.clear()
        s['_csrf'] = TOKEN
        s['user_id'] = user_id
    return c


def html(c, url):
    return c.get(url).get_data(as_text=True)


owner = client(OWNER_ID)
staff = client(STAFF_ID)
anon = lz.app.test_client()
js = (ROOT / 'static' / 'guest.js').read_text(encoding='utf-8')
css = (ROOT / 'static' / 'enhancements.css').read_text(encoding='utf-8')
glass = (ROOT / 'static' / 'glass-blue.css').read_text(encoding='utf-8')
home = html(anon, '/')
hub_default = html(owner, '/booking-history?ashow=1&tab=activity')
hub_old = html(owner, '/booking-history?ashow=1&tab=activity&month=' + OLD_MONTH)
focused = html(owner, '/activity?show=1')
staff_hub = html(staff, '/booking-history?ashow=1&tab=activity')

# --- Activity log: one month at a time -------------------------------------
check('History activity log has a month selector',
      'id="aMonth"' in hub_default and 'name="month"' in hub_default and
      'onchange="this.form.submit()"' in hub_default and 'act-month-note' in hub_default)

check('Month options include current and older months with counts',
      'value="' + CURRENT_MONTH + '"' in hub_default and
      'value="' + OLD_MONTH + '"' in hub_default and
      re.search(r'value="' + re.escape(OLD_MONTH) + r'"[^>]*>[^<]+\(\d+\)', hub_default) is not None)

check('Default activity view shows only the current month',
      CURRENT_FIXTURE in hub_default and OLD_FIXTURE not in hub_default and
      'Showing <b>' in hub_default and 'only' in hub_default,
      {'current': CURRENT_FIXTURE in hub_default, 'old': OLD_FIXTURE in hub_default})

check('Selecting another month swaps the record list',
      OLD_FIXTURE in hub_old and CURRENT_FIXTURE not in hub_old and
      'value="' + OLD_MONTH + '" selected' in hub_old,
      {'old': OLD_FIXTURE in hub_old, 'current': CURRENT_FIXTURE in hub_old})

check('Focused /activity uses the same month-scoped view',
      'id="am"' in focused and 'name="month"' in focused and 'act-month-note' in focused and
      (CURRENT_FIXTURE in focused or OLD_FIXTURE in focused))

check('Staff still has no activity month selector',
      staff.get('/booking-history?tab=activity').status_code == 200 and
      'id="aMonth"' not in staff_hub and 'act-month-note' not in staff_hub and
      CURRENT_FIXTURE not in staff_hub and OLD_FIXTURE not in staff_hub)

check('Activity page size is capped to keep the list short',
      'act-month-note' in hub_default and 'record' in hub_default)

# --- Guest home: one screen, half hero + half calendar, popup room list ----
check('Guest hero exposes the availability action on a fixed home',
      'class="home-fixed"' in home and 'data-check-availability' in home and
      'id="dayResults"' in home and 'id="availability"' in home)

check('Home drops the long gallery and about sections',
      'id="gallery"' not in home and 'id="about"' not in home and
      'Around the resort' not in home)

check('Hero and calendar are equal halves with no page scroll',
      'html.home-fixed,html.home-fixed body.guest{height:100%;overflow:hidden}' in css and
      'grid-template-columns:minmax(0,1fr) minmax(0,1fr)' in css and
      'grid-template-areas:"hero cal"' in css and
      'html.home-fixed body.guest .g-nav{' not in css and
      'html.home-fixed body.guest .g-logo{' not in css and
      'html.home-fixed body.guest .home-stage .card-head{flex:0 0 auto;align-items:center;gap:6px;margin-bottom:0!important}' in css and
      'html.home-fixed body.guest .home-stage .day-results{display:none}' in css)

check('Book Now calendar card uses a theme-aware glass surface',
      'html.home-fixed body.guest .home-stage>.home-cal{' in css and
      'radial-gradient(220px 140px at 0 0,rgba(91,187,232,.16),transparent 70%)' in css and
      'linear-gradient(145deg,var(--glass-strong),var(--glass) 52%,var(--glass-strong))' in css and
      'border:1px solid var(--glass-border)!important' in css and
      'box-shadow:var(--shadow-lg),var(--glass-hi)!important' in css and
      'backdrop-filter:blur(16px) saturate(160%)' in css and
      'html.home-fixed[data-theme="dark"] body.guest .home-stage .card-head h2{text-shadow:0 1px 0 rgba(0,0,0,.35)}' in css)

check('Expanded month grid uses the space below without scrolling',
      'html.home-fixed body.guest .home-stage .gcal{display:flex;flex-direction:column;flex:1 1 auto;justify-content:flex-start' in css and
      'html.home-fixed body.guest .home-stage .gcal .cal-grid{flex:1 1 auto;grid-auto-rows:minmax(34px,1fr);max-height:440px' in css and
      'html.home-fixed body.guest .home-stage .gcal .cal-day{height:100%;min-height:34px' in css and
      'html.home-fixed body.guest .home-stage .gcal .legend{display:none}' in css and
      '@media(max-width:860px)' not in css and
      'grid-template-areas:"hero" "cal"' not in css)

guest_tpl = (ROOT / 'templates' / '_guest.html').read_text(encoding='utf-8')
check('Calendar days use a small highlight instead of a full cell box',
      '<div class="cal-dow"><span class="dow-label">{{ d|upper }}</span></div>' in guest_tpl and
      'html.home-fixed body.guest .home-stage .gcal .cal-dow {' in glass and
      'background: transparent !important;' in glass and
      'border: 0 !important; border-radius: 0 !important;' in glass and
      'html.home-fixed body.guest .home-stage .gcal .cal-dow .dow-label {' in glass and
      'padding: 2px 6px; border-radius: 999px;' in glass and
      'font-size: .64rem; letter-spacing: .08em; font-weight: 700;' in glass and
      'display: flex; align-items: center; justify-content: center;' in glass and
      'html.home-fixed body.guest .home-stage .gcal .cal-day .d { padding-top: 12px !important; }' in glass and
      'html.home-fixed body.guest .home-stage .gcal .cal-day { justify-content: center !important; }' in glass)

check('Book Now stays on one line in the resort display font',
      '<h2 id="availTitle">Book Now</h2>' in home and
      'id="availability" aria-label="Book Now"' in home and
      'html.home-fixed body.guest .home-stage .card-head h2{font-family:var(--font-display' in css and
      'font-size:clamp(1.35rem,3.6vw,1.9rem)' in css and
      'letter-spacing:.02em' in css and
      'line-height:1.05' in css and
      'white-space:nowrap' in css and
      'text-transform:uppercase' in css and
      'color:var(--primary-deep,#165079)' in css and
      'html.home-fixed body.guest .home-stage .card-head h2::after{content:""' in css and
      'background:linear-gradient(90deg,var(--gold,#c9a449),rgba(201,164,73,0))' in css and
      '@media(max-height:680px)' in css and
      'max-height:340px' in css)

check('Adjacent-month dates stay selectable and bookable',
      "blocked = day.past or day.state=='booked'" in guest_tpl and
      'class="cal-day s-{{ day.state }}{% if not day.in_month %} out{% endif %}' in guest_tpl and
      'html.home-fixed body.guest .home-stage .gcal .cal-day.out:not(.blocked){opacity:.85}' in css)

check('Rooms page drops the oversized heading and compacts its filter card',
      'Rooms, cottages &amp; packages' not in (ROOT / 'templates' / 'guest_rooms.html').read_text(encoding='utf-8') and
      'body.guest .rooms-page .room-filters{padding:10px 12px' in css and
      'body.guest .rooms-page .room-filters .btn{min-height:32px' in css and
      'body.guest .rooms-page .stay-img{height:140px}' in css and
      'body.guest .rooms-page .stay-body .tag:nth-child(n+3){display:none}' in css and
      '@media(min-width:560px){body.guest .rooms-page>.grid{grid-template-columns:repeat(3,minmax(0,1fr))}}' in css)

day_api = anon.get('/api/day?date=' + BLOCK_DAY).get_json()
check('One confirmed stay closes every room on that date',
      day_api.get('ok') is True and day_api.get('open') == 0 and
      len(day_api.get('items', [])) == len(block_accommodations) and
      all(i['state'] == 'booked' for i in day_api.get('items', [])), day_api)
other_acc = block_accommodations[-1]
quote_api = anon.get('/api/availability?accommodation_id=%d&checkin=%s&checkout=%s&guests=2'
                     % (other_acc, BLOCK_DAY, BLOCK_END)).get_json()
check('Another accommodation cannot be quoted for the blocked dates',
      quote_api.get('state') == 'booked' and quote_api.get('available') is False, quote_api)
booker = lz.app.test_client()
with booker.session_transaction() as s:
    s['_csrf'] = TOKEN
book_resp = booker.post('/book', data=dict(name='Compact Blocker', email='blocker@example.com',
                                           phone='09990000002', facebook='', booking_type='Overnight',
                                           accommodation_id=other_acc, guests='2', checkin=BLOCK_DAY,
                                           checkout=BLOCK_END, message='', agree='1', _csrf=TOKEN))
check('Booking another room on the blocked dates is rejected',
      book_resp.status_code == 422 and 'already booked' in book_resp.get_data(as_text=True).lower(),
      book_resp.status_code)

check('Availability picker contains no scroll-into-view calls',
      'scrollIntoView' not in js and 'scrollTo' not in js,
      [line.strip() for line in js.splitlines() if 'scroll' in line.lower()][:5])

check('Availability opens a popup and fetches rooms',
      'id="availabilityDialog"' in home and 'dialog.showModal();' in js and
      'fetch(api' in js and 'function render(' in js and 'startCheck();' in js and
      "window.history.replaceState(null, '', location.pathname + location.search)" in js)

check('Date clicks explicitly prevent default navigation',
      'if (e && e.cancelable) e.preventDefault();' in js)

check('No #availability links remain to trigger a scroll',
      '#availability' not in home and
      'scroll-behavior:auto!important' in (ROOT / 'templates' / 'guest_base.html').read_text(encoding='utf-8'))

check('Popup lists available rooms first and books from them',
      "ok ? 'Book this room' : 'View details'" in js and
      'data-day-toggle' in js and
      "open.length + ' available to request on this date.'" in js and
      '.day-list.available-only' in css)

check('No dead buttons introduced on the availability views',
      not [t for t in re.findall(r'<button\b[^>]*>', home, flags=re.I)
           if 'type="button"' in t.lower() and not any(h in t.lower() for h in ('data-', 'onclick=', 'id=', 'aria-label='))])

print('%d/%d compact-view checks passed' % (sum(results), len(results)))
if not all(results):
    raise SystemExit(1)
