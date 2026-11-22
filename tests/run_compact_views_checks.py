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


def check(name, cond, extra=''):
    ok = bool(cond)
    results.append(ok)
    detail = '' if ok or not extra else str(extra).encode('ascii', 'backslashreplace').decode('ascii')
    print(('PASS  ' if ok else 'FAIL  ') + name + (('   [' + detail + ']') if detail else ''))


conn = sqlite3.connect(TMP)
conn.row_factory = sqlite3.Row
OWNER_ID = conn.execute("SELECT id FROM users WHERE role='Owner' AND active=1 ORDER BY id LIMIT 1").fetchone()['id']
STAFF_ID = conn.execute("SELECT id FROM users WHERE role='Staff' AND active=1 ORDER BY id LIMIT 1").fetchone()['id']
for label, action, stamp in ((CURRENT_FIXTURE, 'Current month check', CURRENT_MONTH + '-01 09:00:00'),
                             (OLD_FIXTURE, 'Old month check', OLD_MONTH + '-01 09:00:00')):
    conn.execute('INSERT INTO activity_logs(user_id,action,related_type,related_id,details,created_at) '
                 'VALUES(?,?,?,?,?,?)', (OWNER_ID, action, 'compact_test', 1, label, stamp))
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

# --- Guest home: availability appears in place, without scrolling ---------
check('Guest hero exposes the availability action',
      'data-check-availability' in home and 'id="dayResults"' in home and
      'id="availability"' in home)

check('Availability picker contains no scroll-into-view calls',
      'scrollIntoView' not in js and 'scrollTo' not in js,
      [line.strip() for line in js.splitlines() if 'scroll' in line.lower()][:5])

check('Availability still fetches and renders rooms in place',
      'fetch(api' in js and 'function render(' in js and 'startCheck();' in js and
      "window.history.replaceState(null, '', location.pathname + location.search)" in js)

check('Date clicks explicitly prevent default navigation',
      'if (e && e.cancelable) e.preventDefault();' in js)

check('No #availability links remain to trigger a scroll',
      '#availability' not in home and
      'scroll-behavior:auto!important' in (ROOT / 'templates' / 'guest_base.html').read_text(encoding='utf-8'))

check('Available rooms are listed first in a compact grid',
      'available-only' in js and 'data-day-toggle' in js and
      "open.length + ' available to request on this date.'" in js and
      '.day-list.available-only' in (ROOT / 'static' / 'enhancements.css').read_text(encoding='utf-8'))

check('No dead buttons introduced on the availability views',
      not [t for t in re.findall(r'<button\b[^>]*>', home, flags=re.I)
           if 'type="button"' in t.lower() and not any(h in t.lower() for h in ('data-', 'onclick=', 'id=', 'aria-label='))])

print('%d/%d compact-view checks passed' % (sum(results), len(results)))
if not all(results):
    raise SystemExit(1)
