"""Analytics dashboard verification for the v15 presentation upgrade.

Uses a throwaway copy of the live DB. Never writes to lazaro_resort.db.
Run: python tests/run_analytics_checks.py
"""
import json
import os
import pathlib
import re
import shutil
import sqlite3
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
TMP = pathlib.Path(tempfile.gettempdir()) / 'lazaro_analytics_test.db'
shutil.copy2(ROOT / 'lazaro_resort.db', TMP)

os.environ['LAZARO_DB'] = str(TMP)
os.environ['SECRET_KEY'] = 'analytics-test-key'
os.environ['MAIL_SERVER'] = ''
os.environ['MAIL_USERNAME'] = ''
os.environ['MAIL_PASSWORD'] = ''
os.environ['MAIL_USE_TLS'] = 'False'
sys.path.insert(0, str(ROOT))

import app as lz  # noqa: E402

results = []
TOKEN = 'analyticstoken'


def check(name, cond, extra=''):
    ok = bool(cond)
    results.append(ok)
    detail = '' if ok or not extra else str(extra).encode('ascii', 'backslashreplace').decode('ascii')
    print(('PASS  ' if ok else 'FAIL  ') + name + (('   [' + detail + ']') if detail else ''))


conn = sqlite3.connect(TMP)
conn.row_factory = sqlite3.Row
OWNER_ID = conn.execute("SELECT id FROM users WHERE role='Owner' AND active=1 ORDER BY id LIMIT 1").fetchone()['id']
STAFF_ID = conn.execute("SELECT id FROM users WHERE role='Staff' AND active=1 ORDER BY id LIMIT 1").fetchone()['id']
conn.close()


def client(user_id):
    c = lz.app.test_client()
    with c.session_transaction() as s:
        s.clear()
        s['_csrf'] = TOKEN
        s['user_id'] = user_id
    return c


owner = client(OWNER_ID)
staff = client(STAFF_ID)
owner_page = owner.get('/analytics').get_data(as_text=True)
staff_page = staff.get('/analytics').get_data(as_text=True)

check('Analytics renders for Owner and Staff',
      owner.get('/analytics').status_code == 200 and staff.get('/analytics').status_code == 200)

# Capture the render context without changing it, so the visible numbers can be
# reconciled with the values the route calculated from the throwaway DB.
original_render = lz.render_template
captured = {}


def capture(name, **ctx):
    captured.update(ctx)
    return original_render(name, **ctx)


lz.render_template = capture
try:
    owner.get('/analytics')
finally:
    lz.render_template = original_render

metrics, chart, sums, insights = (captured['metrics'], captured['chart'],
                                  captured['sums'], captured['insights'])

check('KPI strip renders with animated values',
      'id="analyticsKpis"' in owner_page and 'data-count="' in owner_page and
      len(re.findall(r'<div class="an-kpi(?: accent)?">', owner_page)) == 7,
      len(re.findall(r'<div class="an-kpi(?: accent)?">', owner_page)))

kpis = dict(re.findall(r'<div class="an-kpi[^"]*"><span>(.*?)</span><strong([^>]*)>', owner_page))
check('Request and active KPIs match the database rollup',
      'data-count="%d"' % metrics['total'] in kpis.get('Booking requests', '') and
      'data-count="%d"' % insights['active'] in kpis.get('Active bookings', '') and
      'data-count="%d"' % metrics['pending'] in kpis.get('Needs attention', ''),
      kpis)

occ = metrics['occupancy']
occ_ok = (('data-count="%s"' % occ['pct'] in kpis.get('Overnight occupancy', '') and
           str(occ['nights']) in owner_page) if occ else
          ('data-count=' not in kpis.get('Overnight occupancy', '') and
           'No overnight stays yet' in owner_page))
check('Occupancy KPI mirrors the overnight metric', occ_ok, occ)

check('Owner-only money KPIs are shown to Owner',
      'Verified collections' in kpis and 'Outstanding balance' in kpis and
      'data-count="%.2f"' % metrics['collected'] in kpis['Verified collections'] and
      'data-count="%.2f"' % metrics['outstanding'] in kpis['Outstanding balance'],
      kpis)

check('Staff does not see revenue KPIs or money charts',
      'Verified collections' not in staff_page and 'Outstanding balance' not in staff_page and
      'id="payChart"' not in staff_page and 'id="methChart"' not in staff_page and
      len(re.findall(r'<div class="an-kpi(?: accent)?">', staff_page)) == 5)

check('At-a-glance highlights show computed insights',
      'id="pulseTitle"' in owner_page and 'insight-grid' in owner_page and
      ('%s%%' % insights['active_rate']) in owner_page and
      str(insights['pending']) in owner_page and
      (insights['busiest_month']['label'] in owner_page if insights['busiest_month'] else 'No requests' in owner_page) and
      (insights['top_room']['name'] in owner_page if insights['top_room'] else 'No bookings' in owner_page),
      insights)

check('Status mix bar reflects active/pending/closed counts',
      'class="stage-bar"' in owner_page and
      'Active %d' % insights['active'] in owner_page and
      'Pending %d' % insights['pending'] in owner_page and
      'Closed %d' % insights['closed'] in owner_page)

check('Accommodation rank badges and share bars render',
      'class="rank"' in owner_page and 'perf-bar' in owner_page and
      all(r['name'] in owner_page for r in captured['perf']))

totals = re.findall(r'<tfoot class="total-row"><tr><td>Total</td><td>(\d+)</td><td>(\d+)</td><td>(\d+)</td>', owner_page)
expected_totals = [(sum(r['requests'] for r in sums[p]),
                    sum(r['confirmed'] for r in sums[p]),
                    sum(r['cancelled'] for r in sums[p]))
                   for p in ('daily', 'weekly', 'monthly')]
check('Daily/weekly/monthly footer totals reconcile',
      len(totals) == 3 and [(int(a), int(b), int(c)) for a, b, c in totals] == expected_totals,
      (totals, expected_totals))

check('Print report control is wired to the browser print dialog',
      'id="printAnalytics"' in owner_page and 'onclick="window.print()"' in owner_page and
      'Print report' in owner_page)

check('Original donut chart and JSON data remain intact',
      'id="donutChart"' in owner_page and 'day-use bookings are excluded' in owner_page.lower())
chart_json = json.loads(re.search(r'id="chartData">(.*?)</script>', owner_page, re.S).group(1))
labels = [x['label'] for x in chart_json['status']]
check('Approved chart labels are preserved',
      'Rejected' in labels and 'Completed' in labels and
      'Declined' not in labels and 'Checked-out' not in labels, labels)
check('Chart JSON still carries the trend and occupancy series',
      len(chart_json['counts']) == len(chart_json['months']) == len(chart_json['occupancy']) and
      sum(chart_json['counts']) == metrics['total'])

custom = owner.get('/analytics?range=custom&from=2026-01-01&to=2026-02-01').get_data(as_text=True)
check('Custom range control still works',
      '<option value="custom" selected>' in custom and 'value="2026-01-01"' in custom and
      'value="2026-02-01"' in custom)

dead = []
for tag in re.findall(r'<button\b[^>]*>', owner_page, flags=re.I):
    if 'type="button"' in tag.lower() and not any(
            hook in tag.lower() for hook in ('data-', 'onclick=', 'aria-label=', 'id=')):
        dead.append(tag[:100])
check('No actionless buttons on the analytics dashboard', not dead, dead)

print('%d/%d analytics checks passed' % (sum(results), len(results)))
if not all(results):
    raise SystemExit(1)
