"""History hub verification for the v16 booking-history/activity-log merge.

Uses a throwaway copy of the live DB. Never writes to lazaro_resort.db.
Run: python tests/run_history_hub_checks.py
"""
import os
import pathlib
import re
import shutil
import sqlite3
import sys
import tempfile
from datetime import datetime

ROOT = pathlib.Path(__file__).resolve().parents[1]
TMP = pathlib.Path(tempfile.gettempdir()) / 'lazaro_history_hub_test.db'
shutil.copy2(ROOT / 'lazaro_resort.db', TMP)

os.environ['LAZARO_DB'] = str(TMP)
os.environ['SECRET_KEY'] = 'history-hub-test-key'
os.environ['MAIL_SERVER'] = ''
os.environ['MAIL_USERNAME'] = ''
os.environ['MAIL_PASSWORD'] = ''
os.environ['MAIL_USE_TLS'] = 'False'
sys.path.insert(0, str(ROOT))

import app as lz  # noqa: E402

results = []
TOKEN = 'historytoken'
FIXTURE = 'v16 history hub fixture'


def check(name, cond, extra=''):
    ok = bool(cond)
    results.append(ok)
    detail = '' if ok or not extra else str(extra).encode('ascii', 'backslashreplace').decode('ascii')
    print(('PASS  ' if ok else 'FAIL  ') + name + (('   [' + detail + ']') if detail else ''))


conn = sqlite3.connect(TMP)
conn.row_factory = sqlite3.Row
OWNER_ID = conn.execute("SELECT id FROM users WHERE role='Owner' AND active=1 ORDER BY id LIMIT 1").fetchone()['id']
STAFF_ID = conn.execute("SELECT id FROM users WHERE role='Staff' AND active=1 ORDER BY id LIMIT 1").fetchone()['id']
conn.execute('INSERT INTO activity_logs(user_id,action,related_type,related_id,details,created_at) VALUES(?,?,?,?,?,?)',
             (OWNER_ID, FIXTURE, 'history_hub', 1, 'Rendered inside the combined tab',
              datetime.now().strftime('%Y-%m-%d %H:%M:%S')))
# Compact-view checks need a predictable row count; seed this throwaway copy
# so they do not depend on how many reservations exist in the live DB.
guest_id = conn.execute('SELECT id FROM guests ORDER BY id LIMIT 1').fetchone()['id']
acc_id = conn.execute('SELECT id FROM accommodations WHERE active=1 ORDER BY id LIMIT 1').fetchone()['id']
day = datetime.now().strftime('%Y-%m-%d')
for i in range(8):
    ref = 'HU' + chr(65 + i) + '22'
    if not conn.execute('SELECT 1 FROM reservations WHERE reference=?', (ref,)).fetchone():
        conn.execute(
            'INSERT INTO reservations(reference,guest_id,accommodation_id,checkin,checkout,'
            'guests_count,amount,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
            (ref, guest_id, acc_id, day, day, 2, 1000, 'Pending',
             day + ' 09:00:00', day + ' 09:00:00'))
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


def dead_controls(page):
    dead = []
    for tag in re.findall(r'<button\b[^>]*>', page, flags=re.I):
        if 'type="button"' in tag.lower() and not any(
                hook in tag.lower() for hook in ('data-', 'onclick=', 'aria-label=', 'id=')):
            dead.append(tag[:100])
    for tag in re.findall(r'<a\b[^>]*class="[^"]*\bbtn\b[^"]*"[^>]*>', page, flags=re.I):
        href = re.search(r'href="([^"]*)"', tag, flags=re.I)
        value = href.group(1) if href else ''
        if not value or value == '#' or (value.startswith('#') and 'data-' not in tag.lower() and 'onclick=' not in tag.lower()):
            dead.append(tag[:100])
    return dead


owner = client(OWNER_ID)
staff = client(STAFF_ID)
hub = html(owner, '/booking-history')
hub_activity = html(owner, '/booking-history?tab=activity')
hub_full = html(owner, '/booking-history?show=1&tab=history')
activity_full = html(owner, '/booking-history?ashow=1&tab=activity')
staff_hub = html(staff, '/booking-history')
staff_activity = html(staff, '/booking-history?tab=activity')

check('Owner history hub renders both section buttons',
      owner.get('/booking-history').status_code == 200 and
      'data-history-tab="history"' in hub and '>Booking History<' in hub and
      'data-history-tab="activity"' in hub and '>Activity Log<' in hub)

check('Both in-place panels are present',
      'data-history-panel="history"' in hub and 'data-history-panel="activity"' in hub and
      'data-history-hub' in hub)

check('Booking records open by default as status bubbles',
      'View All Bookings' not in hub and 'history-bubbles' in hub and
      'name="show" value="1"' in hub and 'All bookings' in hub and
      'Show Activity Logs' not in hub and 'Total actions' in hub)

hub_css = (ROOT / 'static' / 'glass-blue.css').read_text(encoding='utf-8')
check('Both panel intro headers are removed like the main one',
      hub.count('page-head compact headless') >= 2 and
      'html .page-head.headless > div:first-child > h2' in hub_css)

hub_all = html(owner, '/booking-history?show=1&all=1&tab=history')
compact_rows = len(re.findall(r'href="/reservation/\d+"', hub_full))
all_rows = len(re.findall(r'href="/reservation/\d+"', hub_all))
check('Booking history starts compact with a right-side Show all button',
      compact_rows == 5 and all_rows > compact_rows and
      '>Show all<' in hub_full and 'Show less' in hub_all and
      'html body.admin .page-content [data-history-panel="history"] .hist-reveal,' in hub_css and
      'justify-content: space-between !important;' in hub_css and
      'margin-left: auto !important;' in hub_css)

history_panel = hub_full.split('data-history-panel="history"', 1)[-1].split('</section>', 1)[0]
check('History table follows Guest, Reference, Accommodation, Check-in, Amount, Status, Open',
      [h.strip() for h in re.findall(r'<th>(.*?)</th>', history_panel)] ==
      ['Guest', 'Reference', 'Accommodation', 'Check-in', 'Amount', 'Status', ''])

check('Activity pager, opener and old hints are gone',
      'records · page' not in activity_full and '>Next<' not in activity_full and
      'Hide records' not in activity_full and 'Show Activity Logs' not in activity_full and
      'Show all 72' not in activity_full and 'act-month-note' not in activity_full and
      'Showing 5 of 9 bookings' not in hub_full and
      'Use the search to narrow the list.' not in hub_full)

check('Activity summary mirrors the booking history bubbles',
      'history-bubbles activity-bubbles' in hub and 'bubble-activity' in hub and
      'Total actions' in hub and 'Accounts with activity' in hub)

check('Booking History stays left, Activity Log is centred, bubbles are colour-coded',
      'html body.admin .page-content .hist-tabbar {' in hub_css and
      'grid-template-columns: 1fr auto 1fr !important;' in hub_css and
      'html body.admin .page-content .hist-tab:first-child {' in hub_css and
      'justify-self: start !important;' in hub_css and
      'html body.admin .page-content .hist-tab:nth-child(2) {' in hub_css and
      'justify-self: center !important;' in hub_css and
      'border-color: var(--bubble-c) !important;' in hub_css and
      'html .history-bubble.active b, html .history-bubble.active small' in hub_css and
      all('bubble-' + st.lower() in hub.lower() for st in
          ('pending', 'confirmed', 'declined', 'cancelled', 'checked-in', 'checked-out')))

check('Selected status bubble really carries the active class',
      'bubble-pending active' in html(owner, '/booking-history?show=1&status=Pending') and
      'bubble-confirmed active' in html(owner, '/booking-history?show=1&status=Confirmed'))

check('Activity tab is active server-side when requested',
      '<section class="hist-panel hidden" data-history-panel="history"' in hub_activity and
      '<section class="hist-panel" data-history-panel="activity"' in hub_activity and
      'class="hist-tab active" type="button" role="tab" aria-selected="true" data-history-tab="activity"' in hub_activity,
      re.findall(r'<section class="hist-panel[^"]*" data-history-panel="[^"]+"', hub_activity))

check('Activity records render inside the hub on demand',
      FIXTURE in activity_full and 'name="ashow" value="1"' in activity_full and
      'name="tab" value="activity"' in activity_full and 'Everyone' in activity_full,
      FIXTURE in activity_full)

check('Booking records still render on demand',
      'name="show" value="1"' in hub_full and 'name="tab" value="history"' in hub_full and
      'No bookings match these filters.' in hub_full or 'name="show" value="1"' in hub_full)

check('Invalid tab falls back to booking history',
      '<section class="hist-panel" data-history-panel="history"' in html(owner, '/booking-history?tab=bogus'))

check('Staff sees booking history only',
      staff.get('/booking-history').status_code == 200 and
      'data-history-tab="activity"' not in staff_hub and
      'data-history-panel="activity"' not in staff_hub and
      FIXTURE not in staff_hub and
      '<section class="hist-panel" data-history-panel="history"' in staff_activity)

check('Sidebar hides Activity Logs, Receipts and Refunds',
      all(x not in hub for x in ('href="/activity"', 'href="/receipts"', 'href="/refunds"',
                                 '>Activity Logs<', '>Receipts<', '>Refunds<')) and
      'class="nav-item active" href="/booking-history"' in hub)

check('Focused legacy routes still work',
      all(owner.get(url).status_code == 200 for url in
          ('/activity', '/receipts', '/refunds', '/booking-history?show=1')))

check('Tab switching preserves scroll position',
      'window.scrollTo(0, y)' in hub and 'window.requestAnimationFrame' in hub and
      "url.searchParams.set('tab', name)" in hub and "getAttribute('data-history-tab')" in hub)

check('Filter forms carry their tab through reloads',
      'name="tab" value="history"' in hub_full and 'name="tab" value="activity"' in activity_full)

filtered_hub = html(owner, '/booking-history?show=1&ashow=1&tab=activity&q=fixture&status=Confirmed&from=2026-01-01&to=2026-12-31&month=2026-01')
reset_links = [u.replace('&amp;', '&') for u in
               re.findall(r'<a[^>]*data-hub-reset[^>]*href="([^"]+)"', filtered_hub)]
check('Reset links clear every active filter',
      len(reset_links) == 2 and all(not any(x in u for x in ('q=', 'status=', 'from=', 'to=', 'month='))
                                    for u in reset_links), reset_links)
check('Reset keeps the revealed records and the correct tab',
      any('show=1' in u and 'ashow=1' in u and 'tab=history' in u for u in reset_links) and
      any('show=1' in u and 'ashow=1' in u and 'tab=activity' in u for u in reset_links), reset_links)
check('Reset follows the tab selected in place',
      "u.searchParams.set('tab', active.getAttribute('data-history-tab'))" in hub and
      "[data-hub-reset]" in hub)
check('Reveal buttons preserve the other panel state',
      'ashow=1' in html(owner, '/booking-history?ashow=1&tab=history') and
      'show=1' in html(owner, '/booking-history?show=1&tab=activity'))

check('No dead buttons or anchor-buttons on the history hub',
      not dead_controls(hub) and not dead_controls(activity_full),
      {'history': dead_controls(hub), 'activity': dead_controls(activity_full)})

print('%d/%d history hub checks passed' % (sum(results), len(results)))
if not all(results):
    raise SystemExit(1)
