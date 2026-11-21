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

check('Compact controls from both original pages remain',
      'View All Bookings' in hub and 'Show Activity Logs' in hub and
      'Total actions' in hub and 'All bookings' in hub)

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

check('Sidebar no longer links Receipts, Activity Logs or Refunds',
      all(x not in hub for x in ('href="/receipts"', 'href="/refunds"', 'href="/activity"',
                                 '>Receipts<', '>Refunds<', '>Activity Logs<')) and
      'class="nav-item active" href="/booking-history"' in hub)

check('Focused legacy routes still work',
      all(owner.get(url).status_code == 200 for url in
          ('/activity', '/receipts', '/refunds', '/booking-history?show=1')))

check('Tab switching preserves scroll position',
      'window.scrollTo(0, y)' in hub and 'window.requestAnimationFrame' in hub and
      "url.searchParams.set('tab', name)" in hub and "getAttribute('data-history-tab')" in hub)

check('Filter forms carry their tab through reloads',
      'name="tab" value="history"' in hub_full and 'name="tab" value="activity"' in activity_full)

check('No dead buttons or anchor-buttons on the history hub',
      not dead_controls(hub) and not dead_controls(activity_full),
      {'history': dead_controls(hub), 'activity': dead_controls(activity_full)})

print('%d/%d history hub checks passed' % (sum(results), len(results)))
if not all(results):
    raise SystemExit(1)
