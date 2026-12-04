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
os.environ['LAZARO_AUTO_BACKUP'] = '0'
os.environ['LAZARO_SAFE_BACKUP_DIR'] = os.path.join(os.path.dirname(os.path.abspath(os.environ['LAZARO_DB'])), 'test-safe-backups')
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
OWNER = conn.execute("SELECT * FROM users WHERE role='Owner' AND active=1 ORDER BY id LIMIT 1").fetchone()
STAFF = conn.execute("SELECT * FROM users WHERE role='Staff' AND active=1 ORDER BY id LIMIT 1").fetchone()
conn.close()
OWNER_ID, STAFF_ID = OWNER['id'], STAFF['id']
OWNER_FP, STAFF_FP = lz.password_fingerprint(OWNER), lz.password_fingerprint(STAFF)


def client(user_id, fingerprint):
    c = lz.app.test_client()
    with c.session_transaction() as s:
        s.clear()
        s['_csrf'] = TOKEN
        s['user_id'] = user_id
        s['fp'] = fingerprint
    return c


owner = client(OWNER_ID, OWNER_FP)
staff = client(STAFF_ID, STAFF_FP)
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

lead = owner_page.split('data-analytics-top', 1)[1].split('analytics-tiles', 1)[0] if 'data-analytics-top' in owner_page else ''
check('Booking trends and reservation status lead the page side by side',
      'id="lineChart"' in lead and 'id="donutChart"' in lead and
      lead.index('id="lineChart"') < lead.index('id="donutChart"'))

tiles = re.findall(r'data-analytics-view="([^"]+)"', owner_page)
check('Four compact feature tiles render for Owner',
      tiles == ['occ', 'pay', 'meth', 'perf'], tiles)
check('Money tiles follow payment permission',
      re.findall(r'data-analytics-view="([^"]+)"', staff_page) == ['occ', 'perf'])

removed = ('id="analyticsKpis"', 'insight-grid', 'class="stage-bar"', 'class="stage-key"',
           'data-analytics-collapse', 'data-period-panel', 'analytics-summaries')
check('KPI strip, highlights, stage bar, collapsibles and summaries are gone',
      all(token not in owner_page for token in removed),
      [token for token in removed if token in owner_page])

minis = ('id="miniPay"', 'id="miniMeth"', 'id="miniPerf"')
check('Occupancy KPI keeps its drill-down and each bottom tile pairs a small graph',
      'data-analytics-view="occ"' in owner_page and
      all(token in owner_page for token in minis) and
      'id="miniOcc"' not in owner_page and
      owner_page.count('class="tile-mini"') == 3)

check('Large detail view has one Close button and no redundant X',
      'id="analyticsDetailDialog"' in owner_page and
      owner_page.count('data-analytics-close') == 1 and
      'class="modal-x"' not in owner_page and 'analytics-detail-panel' in owner_page)

check('Detail panels use real database figures',
      all(token in owner_page for token in ('id="occChart"', 'id="payChart"', 'id="methChart"', 'id="perfList"')) and
      'day-use bookings are excluded' in owner_page.lower() and
      'data-collected="%.2f"' % metrics['collected'] in owner_page and
      'data-outstanding="%.2f"' % metrics['outstanding'] in owner_page)

check('Staff has no paid detail panels or money figures',
      all(token not in staff_page for token in ('id="payChart"', 'id="methChart"', 'data-collected=', 'Verified collections', 'Outstanding balance')))

check('Accommodation rank badges and share bars render in the detail panel',
      'class="rank"' in owner_page and 'perf-bar' in owner_page and
      all(r['name'] in owner_page for r in captured['perf']))

check('Analytics page has no period picker or print control (removed)',
      'id="printAnalytics"' not in owner_page and
      'id="rangeForm"' not in owner_page and
      'Print report' not in owner_page)
chart_json = json.loads(re.search(r'id="chartData">(.*?)</script>', owner_page, re.S).group(1))
labels = [x['label'] for x in chart_json['status']]
check('Approved chart labels are preserved',
      'Rejected' in labels and 'Completed' in labels and
      'Declined' not in labels and 'Checked-out' not in labels, labels)
check('Chart JSON still carries the trend and occupancy series',
      len(chart_json['counts']) == len(chart_json['months']) == len(chart_json['occupancy']) and
      sum(chart_json['counts']) == metrics['total'])

custom_resp = owner.get('/analytics?range=custom&from=2026-01-01&to=2026-02-01')
custom = custom_resp.get_data(as_text=True)
check('Custom range parameters still drive the report window',
      custom_resp.status_code == 200 and 'Jan 1, 2026' in custom and 'Feb 1, 2026' in custom and
      'id="rangeForm"' not in custom)

dead = []
for tag in re.findall(r'<button\b[^>]*>', owner_page, flags=re.I):
    if 'type="button"' in tag.lower() and not any(
            hook in tag.lower() for hook in ('data-', 'onclick=', 'aria-label=', 'id=')):
        dead.append(tag[:100])
check('No actionless buttons on the analytics dashboard', not dead, dead)

glass = (ROOT / 'static' / 'glass-blue.css').read_text(encoding='utf-8')
check('Flat analytics base styles are still present',
      'html .analytics-page .card,' in glass and
      'html .analytics-page .analytics-tile,' in glass and
      'html .analytics-page .chart-box,' in glass and
      'html .analytics-page .analytics-detail-panel,' in glass and
      'html dialog.analytics-detail {' in glass and
      'background: none !important;' in glass and
      'border: 0 !important;' in glass and
      'box-shadow: none !important;' in glass)

check('Reservation status card uses the neumorphic soft-UI structure',
      'class="card neu-status-card"' in owner_page and
      'class="neu-donut-plate"' in owner_page and
      'class="neu-donut-groove"' in owner_page and
      'id="donutTotal"' in owner_page and
      'class="legend-list neu-status-legend"' in owner_page and
      '--neu-stat-surface: #e7ecf2;' in glass and
      '--neu-stat-surface: #1b3249;' in glass and
      '14px 14px 30px var(--neu-stat-dark)' in glass and
      "font-family: var(--font-display, 'Playfair Display', Georgia, serif) !important;" in glass and
      "font-family: var(--font, 'Inter', sans-serif) !important;" in glass and
      '@media (prefers-color-scheme: dark)' in glass and
      '@media (max-width: 360px)' in glass)

charts_js = (ROOT / 'static' / 'charts.js').read_text(encoding='utf-8')
check('Status donut keeps its data while adding gaps, caps and one-shot draw',
      "'Rejected': '--c-declined'" in charts_js and
      "'Completed': '--c-checked-out'" in charts_js and
      "'stroke-linecap': 'round'" in charts_js and
      'borderRadius: 12, spacing: 6' in charts_js and
      'centerTarget: document.getElementById(\'donutTotal\')' in charts_js and
      'var first = !topDrawn' in charts_js and
      "row.className = 'neu-legend-row neu-' + slug + (live ? ' is-live' : ' is-empty');" in charts_js and
      "class=\"neu-count\"" in charts_js and
      "row.style.setProperty('--c', color);" in charts_js and
      'class="neu-pct"' not in charts_js and
      'neu-bead' not in charts_js)

check('Donut chart has no boxed surface and legend has no percentages',
      'html body.admin .page-content .analytics-page .neu-donut-groove .chart-box {' in glass and
      'background: transparent !important;' in glass and
      'box-shadow: none !important;' in glass and
      'grid-template-columns: minmax(0, 1fr) auto !important;' in glass and
      '.neu-pct' not in glass)

check('Legend labels sit in soft outlines and counts sit in coloured circles',
      '--neu-stat-line: rgba(27, 50, 73, .16);' in glass and
      '--neu-stat-line: rgba(230, 241, 255, .16);' in glass and
      'html body.admin .page-content .analytics-page .neu-legend-row .neu-label {' in glass and
      'justify-self: start !important;' in glass and
      'width: max-content !important;' in glass and
      'border: 1px solid var(--neu-stat-line) !important;' in glass and
      'border-radius: 999px !important;' in glass and
      'html body.admin .page-content .analytics-page .neu-legend-row .neu-count {' in glass and
      'border-radius: 50% !important;' in glass and
      'background: var(--c) !important;' in glass and
      'width: 28px !important;' in glass and
      'height: 28px !important;' in glass and
      'html[data-theme="dark"] body.admin .page-content .analytics-page .neu-legend-row .neu-count {' in glass)

fonts = (ROOT / 'templates' / 'base.html').read_text(encoding='utf-8')
check('Inter, Playfair Display, Fraunces and Figtree load on every admin page',
      'family=Inter' in fonts and 'family=Playfair+Display' in fonts and
      'family=Fraunces' in fonts and 'family=Figtree' in fonts and
      "request.endpoint == 'analytics' %}<link rel=\"stylesheet\" href=\"https://fonts.googleapis.com" not in fonts)

print('%d/%d analytics checks passed' % (sum(results), len(results)))
if not all(results):
    raise SystemExit(1)
