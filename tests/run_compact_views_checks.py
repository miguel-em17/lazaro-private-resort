"""Compact-view verification for v20.

Activity logs are scoped to one month at a time, and the guest availability
calendar opens only as a compact centered popup. Uses a throwaway copy of the
live DB.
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
os.environ['LAZARO_AUTO_BACKUP'] = '0'
os.environ['LAZARO_SAFE_BACKUP_DIR'] = os.path.join(os.path.dirname(os.path.abspath(os.environ['LAZARO_DB'])), 'test-safe-backups')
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
# The throwaway copy is fixture setup only; audit append-only triggers would
# otherwise prevent reseeding activity logs for a fixed month.
conn.execute('DROP TRIGGER IF EXISTS trg_activity_append_only_delete')
conn.execute('DROP TRIGGER IF EXISTS trg_activity_append_only_update')
conn.commit()
# Live maintenance flags can block an accommodation on any date; this fixture
# needs a controlled calendar, so open the active rooms in the throwaway copy.
conn.execute("UPDATE accommodations SET status='Available' WHERE active=1")
conn.execute('UPDATE maintenance SET blocks_accommodation=0 WHERE blocks_accommodation=1')
OWNER_ID = conn.execute("SELECT id FROM users WHERE role='Owner' AND active=1 ORDER BY id LIMIT 1").fetchone()['id']
STAFF_ID = conn.execute("SELECT id FROM users WHERE role='Staff' AND active=1 ORDER BY id LIMIT 1").fetchone()['id']
# Activity pagination must not depend on whatever month the live DB happens to
# be in, so the throwaway copy gets a fixed set for the current month.
conn.execute('DELETE FROM activity_logs WHERE created_at >= ?', (CURRENT_MONTH + '-01',))
activity_stamp = (NOW + timedelta(seconds=1)).strftime('%Y-%m-%d %H:%M:%S')
for label, action, stamp in ((CURRENT_FIXTURE, 'Current month check', activity_stamp),
                             ('v17 current-month compact fixture 2', 'Current month check', activity_stamp),
                             ('v17 current-month compact fixture 3', 'Current month check', activity_stamp),
                             ('v17 current-month compact fixture 4', 'Current month check', activity_stamp),
                             ('v17 current-month compact fixture 5', 'Current month check', activity_stamp),
                             ('v17 current-month compact fixture 6', 'Current month check', activity_stamp),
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


def verify_client(c):
    """Seed a verified identity so /book can be exercised in this suite."""
    key = 'compactverify-' + str(id(c))
    desc = lz.json.dumps([0.0] * 128)
    stamp = lz.now()
    fixture_db = sqlite3.connect(str(TMP))
    cur = fixture_db.execute(
        'INSERT INTO identity_verifications(verify_key,status,stage,full_name,dob,address,id_number,'
        'expiry,age,id_descriptor,selfie_descriptor,match_score,consent,created_at,updated_at,verified_at) '
        'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)',
        (key, 'Verified', 'verified', 'Compact Blocker', '1990-01-01', '12 Sample Street, Batangas',
         'PHL-1234-5678-9012', '2029-01-01', 36, desc, desc, 0.2, stamp, stamp, stamp))
    fixture_db.commit()
    vid = cur.lastrowid
    fixture_db.close()
    with c.session_transaction() as s:
        s['_csrf'] = TOKEN
        s['verify_id'] = vid
        s['verify_key'] = key
        s['verify_stage'] = 'verified'


def table_rows(page):
    body = re.search(r'<tbody>(.*?)</tbody>', page, re.S)
    return len(re.findall(r'<tr', body.group(1))) if body else 0


def activity_rows(page):
    part = page.split('data-history-panel="activity"', 1)[-1].split('</section>', 1)[0]
    body = re.search(r'<tbody>(.*?)</tbody>', part, re.S)
    return len(re.findall(r'<tr', body.group(1))) if body else 0


owner = client(OWNER_ID)
staff = client(STAFF_ID)
anon = lz.app.test_client()
js = (ROOT / 'static' / 'guest.js').read_text(encoding='utf-8')
css = (ROOT / 'static' / 'enhancements.css').read_text(encoding='utf-8')
glass = (ROOT / 'static' / 'glass-blue.css').read_text(encoding='utf-8')
home = html(anon, '/')
rooms_page = html(anon, '/rooms')
hub_default = html(owner, '/booking-history?ashow=1&tab=activity')
hub_activity_all = html(owner, '/booking-history?ashow=1&aall=1&tab=activity')
hub_old = html(owner, '/booking-history?ashow=1&tab=activity&month=' + OLD_MONTH)
focused = html(owner, '/activity?show=1')
staff_hub = html(staff, '/booking-history?ashow=1&tab=activity')
booked_history = html(owner, '/booking-history?show=1&tab=history')

# --- Activity log: one month at a time -------------------------------------
check('History tabs no longer show a filter row',
      '<form class="filters"' not in hub_default and
      '<form class="filters"' not in booked_history and
      'id="aMonth"' not in hub_default and 'data-hub-reset' not in hub_default and
      'act-month-note' not in hub_default)

check('Activity log has no month selector left behind',
      'id="aMonth"' not in hub_default and 'name="month"' not in hub_default)

check('Default activity view shows only the current month',
      CURRENT_FIXTURE in hub_default and OLD_FIXTURE not in hub_default,
      {'current': CURRENT_FIXTURE in hub_default, 'old': OLD_FIXTURE in hub_default})

check('Activity log shows five rows and six after Show More',
      activity_rows(hub_default) == 5 and activity_rows(hub_activity_all) == 6 and
      '>Show More<' in hub_default and 'Show all 72' not in hub_default and
      'Show less' in hub_activity_all and
      'Show Activity Logs' not in hub_default and 'Hide records' not in hub_default and
      'records · page' not in hub_default and '>Next<' not in hub_default and
      'html body.admin .page-content .act-reveal {' in glass and
      'margin-left: auto !important;' in glass,
      {'default': activity_rows(hub_default), 'all': activity_rows(hub_activity_all),
       'showmore': '>Show More<' in hub_default, 'less': 'Show less' in hub_activity_all,
       'css': 'html body.admin .page-content .act-reveal {' in glass,
       'mlauto': 'margin-left: auto !important;' in glass})

check('Activity log defaults to five rows with no filter controls',
      'id="aQ"' not in hub_default and activity_rows(hub_default) == 5 and
      '>Show More<' in hub_default and 'Show less' not in hub_default)

check('Selecting another month swaps the record list',
      OLD_FIXTURE in hub_old and CURRENT_FIXTURE not in hub_old,
      {'old': OLD_FIXTURE in hub_old, 'current': CURRENT_FIXTURE in hub_old})

check('Focused /activity uses the same compact month-scoped view',
      'class="activity-page"' in focused and 'id="am"' in focused and
      'name="month"' in focused and 'act-month-note' not in focused and
      'Show Activity Logs' not in focused and 'Hide records' not in focused and
      table_rows(focused) == 5 and '>Show More<' in focused and
      'data-open-dialog="activityFullModal"' in focused and
      (CURRENT_FIXTURE in focused or OLD_FIXTURE in focused))

check('Staff still has no activity month selector',
      staff.get('/booking-history?tab=activity').status_code == 200 and
      'id="aMonth"' not in staff_hub and 'act-month-note' not in staff_hub and
      CURRENT_FIXTURE not in staff_hub and OLD_FIXTURE not in staff_hub)

# --- Guest home: full-width hero, compact calendar popup --------------------
stage = home.split('<main class="container home-stage" id="top">', 1)[-1].split('</main>', 1)[0]
dialog_home = home.split('id="availabilityDialog"', 1)[-1].split('</dialog>', 1)[0]

check('Guest hero is fixed home and availability dialog remains',
      'class="home-fixed"' in home and
      'data-check-availability' in stage and
      'data-resort-tour' in stage and
      'id="resortTour"' in stage and
      'id="availability"' in dialog_home and
      'id="dayResults"' not in dialog_home and
      'id="dayDialog"' in home)

check('Resort button reveals a single-frame full-bleed photo tour',
      'class="resort-tour"' in stage and
      'class="tour-track"' in stage and
      'class="tour-slide"' in stage and
      'data-tour-slide=' in stage and
      'class="tour-scrim"' in stage and
      'data-tour-title' in stage and
      'class="tour-card"' not in stage and 'class="tour-viewport"' not in stage and
      ('Infinity &amp; Private Pool' in stage or 'Infinity & Private Pool' in stage) and
      'data-tour-dir="-1"' in stage and 'data-tour-dir="1"' in stage)

check('Side calendar is gone; the calendar lives inside the popup',
      '<section class="card home-cal"' not in stage and 'class="gcal"' not in stage and
      'id="availability"' not in stage and
      '<section class="card home-cal"' in dialog_home and 'class="gcal"' in dialog_home)

check('Home drops the long gallery and about sections',
      'id="gallery"' not in home and 'id="about"' not in home and
      'Around the resort' not in home)

check('Cover photo fills the viewport with centered copy and no page scroll',
      'html.home-fixed,html.home-fixed body.guest{height:100%;overflow:hidden}' in css and
      'html.home-fixed body.guest .home-stage {' in glass and
      'position: fixed !important;' in glass and
      'inset: 0 !important;' in glass and
      'height: 100dvh !important;' in glass and
      'html.home-fixed body.guest .home-stage > .hero {' in glass and
      'border-radius: 0 !important;' in glass and
      'html.home-fixed body.guest .hero-inner {' in glass and
      'align-items: center !important;' in glass and
      'justify-content: center !important;' in glass and
      'text-align: center !important;' in glass and
      '<section class="card home-cal"' not in stage)

check('Hero copy sits directly on the covered photo',
      'html.home-fixed body.guest .hero-inner .hero-card {' in glass and
      'background: none !important;' in glass and
      'border: 0 !important;' in glass and
      'backdrop-filter: none !important;' in glass and
      '<p class="hero-tag">' not in home)

check('Home hero drops body logo, centers copy and offers Check Availability + Resort',
      'class="hero-brand"' not in home and
      'class="hero-logo"' not in home and
      'guest-brand' in home and
      'class="hero-welcome-desc"' in home and
      'Check Availability' in home and '<span>Explore</span>' in home and
      'class="home-actions"' in home and
      'html.home-fixed body.guest #hero .hero-inner .hero-card,' in glass and
      'html.home-fixed[data-theme="dark"] body.guest #hero .hero-inner .hero-card {' in glass)

check('Quick-plan fields and their styles are removed',
      'id="quickPlan"' not in home and 'id="qpIn"' not in home and
      'id="qpOut"' not in home and 'id="qpKind"' not in home and
      'id="qpGuests"' not in home and
      'Neumorphic quick plan - the four guest home fields' not in glass and
      '--qp-inset:' not in glass)

check('Menu has no table and keeps the dashboard layout on every guest page',
      'html body.guest .g-nav,' in glass and
      'html.home-fixed body.guest .g-nav,' in glass and
      'position: fixed !important;' in glass and
      'left: 0 !important;' in glass and
      'margin: 0 auto !important;' in glass and
      'transform: none !important;' in glass and
      'width: max-content !important;' in glass and
      'min-height: 0 !important;' in glass and
      'background: none !important;' in glass and
      'border: 0 !important;' in glass and
      'box-shadow: none !important;' in glass and
      '-webkit-backdrop-filter: none !important;' in glass and
      'html:not(.home-fixed) body.guest { padding-top: 92px !important; }' in glass and
      'html body.guest .g-nav .brand { display: none !important; }' in glass and
      'class="g-nav" aria-label="Guest navigation"' in home and
      'class="g-nav" aria-label="Guest navigation"' in rooms_page and
      'html.home-fixed body.guest .g-footer { display: none !important; }' in glass)

check('Theme toggle is a separate soft button at the far right',
      'html body.guest .g-nav .g-theme {' in glass and
      'position: fixed !important;' in glass and
      'right: clamp(8px, 2vw, 16px) !important;' in glass and
      'z-index: 95 !important;' in glass and
      'html.home-fixed body.guest .g-nav .g-theme {' in glass and
      'border-radius: 12px !important;' in glass and
      'box-shadow: var(--rooms-shadow), var(--rooms-inset) !important;' in glass and
      'color: var(--rooms-accent) !important;' in glass)

check('Guest menu is lowered the same way on every page',
      'top: 18px !important;' in glass and
      'top: 14px !important;' in glass and
      'top: 12px !important;' in glass and
      'top: 10px !important;' in glass and
      'html:not(.home-fixed) body.guest { padding-top: 92px !important; }' in glass and
      'html:not(.home-fixed) body.guest { padding-top: 124px !important; }' in glass)

check('Guest home menu is one lowered glass pill with soft links',
      'html.home-fixed body.guest .g-nav {' in glass and
      'top: 60px !important;' in glass and
      'html.home-fixed body.guest .g-nav .g-links {' in glass and
      'background-color: var(--rooms-glass) !important;' in glass and
      'border: 1px solid var(--rooms-glass-line) !important;' in glass and
      'border-radius: 999px !important;' in glass and
      'box-shadow: var(--rooms-shadow), var(--rooms-inset) !important;' in glass and
      'html.home-fixed body.guest .g-nav .g-links a:not(.btn) {' in glass and
      'min-height: 36px !important;' in glass and
      'padding: 9px 17px !important;' in glass and
      'font-size: .84rem !important;' in glass and
      'box-shadow: none !important;' in glass)

check('Guest home cover and CTA buttons use the blue soft surface',
      'rgba(2, 10, 36, .62)' in glass and
      'rgba(4, 32, 56, .92)' in glass and
      'margin-top: 14px !important;' in glass and
      'html.home-fixed body.guest .hero-card .btn {' in glass and
      'background: var(--neu-base) !important;' in glass and
      'color: var(--neu-primary) !important;' in glass and
      'border: 0 !important;' in glass and
      'border-radius: 12px !important;' in glass and
      'box-shadow: var(--neu-raised) !important;' in glass and
      'box-shadow: var(--neu-inset) !important;' in glass)

check('Home hero has the two bottom actions and no quick plan',
      'class="home-actions"' in stage and
      'Check Availability' in stage and '<span>Explore</span>' in stage and
      'class="qp-actions"' not in home and 'Find a stay' not in home and
      'Up to 20 guests per room' not in home and
      'Explore Rooms' not in home)

check('Popup uses a theme-aware glass surface with a hairline border',
      'html.home-fixed body.guest dialog.availability-modal {' in glass and
      'background-color: var(--ui2-surface) !important;' in glass and
      'border: 1px solid var(--ui2-line) !important;' in glass and
      'box-shadow: none !important;' in glass and
      'html.home-fixed body.guest dialog.availability-modal::backdrop {' in glass and
      'backdrop-filter: blur(3px);' in glass and
      'html { --ui2-line: rgba(24, 119, 173, .14); }' in glass)

check('Popup stays compact and never scrolls',
      'width: min(620px, calc(100vw - 24px)) !important;' in glass and
      'max-height: calc(100dvh - 24px) !important;' in glass and
      'overflow: hidden !important;' in glass and
      'grid-auto-rows: 22px !important;' in glass and
      'max-height: none !important;' in glass and
      'html.home-fixed body.guest dialog.availability-modal .gcal .legend,' in glass and
      '.gcal .hint { display: none; }' in glass)

guest_tpl = (ROOT / 'templates' / '_guest.html').read_text(encoding='utf-8')
check('Calendar cells stay compact inside the popup',
      '<div class="cal-dow"><span class="dow-label">{{ d|upper }}</span></div>' in guest_tpl and
      'html.home-fixed body.guest dialog.availability-modal .gcal .cal-dow {' in glass and
      'border: 0 !important;' in glass and
      'html.home-fixed body.guest dialog.availability-modal .gcal .cal-day {' in glass and
      'min-height: 22px !important;' in glass and
      'html.home-fixed body.guest dialog.availability-modal .gcal .cal-day .d { padding-top: 2px !important;' in glass)

check('Check Availability popup is calendar-only (one header + grid, nothing below)',
      '<h2 id="availTitle">' not in dialog_home and
      'class="card-head"' not in dialog_home and
      'id="availability"' in dialog_home and
      'data-api=' in dialog_home and
      'id="dayResults"' not in dialog_home and
      'aria-label="Close"' in dialog_home and
      'class="day-results"' not in dialog_home and
      'class="row end mt-2"' not in dialog_home)

check('Adjacent-month dates stay selectable and bookable',
      "blocked = day.past or day.state=='booked'" in guest_tpl and
      'class="cal-day s-{{ day.state }}{% if not day.in_month %} out{% endif %}' in guest_tpl and
      'html.home-fixed body.guest dialog.availability-modal .gcal .cal-day.out:not(.blocked) { opacity: .85; }' in glass)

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
verify_client(booker)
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

check('Check Availability only opens the calendar popup',
      'Select a date above to see the available rooms, cottages and villas.' not in js and
      "var first = section.querySelector('button.cal-day.today') || cells[0];" not in js and
      'pick(first)' not in js and
      'id="dayResults"' not in home)

check('Month and accommodation changes reopen the compact popup',
      "sessionStorage.setItem('lz-availability-open', '1')" in js and
      "sessionStorage.getItem('lz-availability-open') === '1'" in js and
      "sessionStorage.removeItem('lz-availability-open')" in js and
      "accPick.addEventListener('change', function () { rememberOpen(); accPick.form.submit(); });" in js and
      "section.querySelectorAll('.cal-nav a').forEach(function (a) {" in js)

check('Date clicks explicitly prevent default navigation',
      'if (e && e.cancelable) e.preventDefault();' in js)

check('No #availability links remain to trigger a scroll',
      '#availability' not in home and
      'scroll-behavior:auto!important' in (ROOT / 'templates' / 'guest_base.html').read_text(encoding='utf-8'))

check('Date popup lists only available rooms as view-only cards',
      'openDayDialog();' in js and
      'function render(' in js and
      'View Accommodation' in js and
      'View details' not in js and
      'Book this room' not in js and
      'data-day-toggle' not in js and
      'isOpen' in js and
      'day-list available-only' in js and
      'id="dayDialog"' in home and
      'data-day-title' in home)

check('Availability results stay inside a non-scrolling neumorphic popup',
      'html.home-fixed body.guest dialog.availability-modal {' in glass and
      'overflow: hidden !important;' in glass and
      'box-shadow: var(--neu-raised) !important;' in glass and
      'html.home-fixed[data-theme="dark"] body.guest dialog.availability-modal {' in glass and
      'grid-auto-rows: 22px !important;' in glass and
      'html.home-fixed body.guest dialog.availability-modal .day-opt {' in glass and
      'var(--neu-inset)' in glass)

track_page = html(anon, '/track')
book_page = html(anon, '/book')

check('Rooms, Track, Contact and nav buttons copy the home soft design',
      'Guest-wide buttons: Rooms, Track, Contact, booking forms and the shared nav' in glass and
      'html body.guest .btn,' in glass and
      'html body.guest button:not(.cal-day):not(.hero-dot),' in glass and
      'html body.guest .g-nav .g-links a:not(.btn),' in glass and
      'html body.guest .cal-btn,' in glass and
      'html body.guest .rd-nav,' in glass and
      'html body.guest .cal-day,' in glass and
      'border-radius: 16px !important;' in glass and
      'box-shadow: var(--neu-inset) !important;' in glass and
      all('class="btn' in page for page in (home, rooms_page, track_page, book_page)) and
      'data-open-dialog="contactDialog"' in home and
      'btn btn-primary' in home.split('id="trackDialog"', 1)[-1])

admin_page = html(owner, '/dashboard')
check('No bottom footer with legal note or contact on guest or admin pages',
      all('g-footer' not in p and 'Booking requests are subject to resort confirmation.' not in p
          for p in (home, rooms_page, track_page, book_page, admin_page)) and
      'rooms-page-shell' in rooms_page and
      'html.rooms-page-shell body.guest {' in glass)

check('No dead buttons introduced on the availability views',
      not [t for t in re.findall(r'<button\b[^>]*>', home, flags=re.I)
           if 'type="button"' in t.lower() and not any(h in t.lower() for h in ('data-', 'onclick=', 'id=', 'aria-label='))])

print('%d/%d compact-view checks passed' % (sum(results), len(results)))
if not all(results):
    raise SystemExit(1)
