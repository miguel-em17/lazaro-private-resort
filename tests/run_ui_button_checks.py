"""UI/button verification for the v18 real room catalog, receipt-print and nav changes.

Uses a throwaway copy of the live DB. Never writes to lazaro_resort.db.
Run: python tests/run_ui_button_checks.py
"""
import io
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
os.environ['LAZARO_AUTO_BACKUP'] = '0'
os.environ['LAZARO_SAFE_BACKUP_DIR'] = os.path.join(os.path.dirname(os.path.abspath(os.environ['LAZARO_DB'])), 'test-safe-backups')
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

# Keep the room fixtures bookable in the copy even if the live DB has a room
# flagged for maintenance right now.
conn.execute("UPDATE accommodations SET status='Available' WHERE active=1")
conn.execute('UPDATE maintenance SET blocks_accommodation=0 WHERE blocks_accommodation=1')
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
conn.execute('UPDATE receipts SET reference_image=? WHERE id=?', ('ui-fixture-reference.png', RECEIPT_ID))
conn.commit()
SAMPLES = {
    'Whole Resort': '₱20,000.00',
    'Ground floor': '₱8,000.00',
    '2nd floor': '₱10,000.00',
}
REMOVED_ROOMS = ('Garden Suite', 'Family Room', 'Poolside Villa',
               'Barkada Room', 'Honeymoon Suite', 'Executive Cottage',
                'Demo Family Cottage', 'Day Tour', 'Overnight')
AMENITY_SNIPPETS = ('Parking', 'Swimming pool', 'Billiard Table', 'Barbeque Griller',
                    '2 family rooms AC', 'Dirty Kitchen',
                    '2 family rooms AC', 'Formal kitchen - induction stove')
ROOM_IDS = {}
for name in SAMPLES:
    row = conn.execute('SELECT id FROM accommodations WHERE name=?', (name,)).fetchone()
    ROOM_IDS[name] = row['id'] if row else None
CATALOG = {r['name']: dict(r) for r in conn.execute(
    'SELECT name,price,price_unit,capacity,amenities FROM accommodations')}
check('Stored rates and capacity are exact',
      CATALOG.get('Whole Resort', {}).get('price') == 20000.0 and
      CATALOG.get('Whole Resort', {}).get('capacity') == 0 and
      CATALOG.get('Ground floor', {}).get('price') == 8000.0 and
      CATALOG.get('2nd floor', {}).get('price') == 10000.0)
check('Full amenity lists are stored',
      all(s in CATALOG.get('Whole Resort', {}).get('amenities', '') for s in ('Parking', 'Swimming pool', 'Gazebo', 'Videoke', 'Clean Bathroom')) and
      all(s in CATALOG.get('Ground floor', {}).get('amenities', '') for s in ('Kubo - no aircon', 'Veranda - with table & chairs', 'Dirty Kitchen')) and
      all(s in CATALOG.get('2nd floor', {}).get('amenities', '') for s in ('2 family rooms AC', 'Towel not included', 'Formal kitchen - induction stove')))
check('Removed rooms are absent from the stored catalog',
      all(name not in CATALOG for name in REMOVED_ROOMS))

active_names = [r['name'] for r in conn.execute('SELECT name FROM accommodations WHERE active=1')]
check('Only the three real rooms remain active', set(active_names) == set(SAMPLES))

# Compact-view checks need a predictable number of rows; the live DB may have
# fewer, so seed deterministic rows in this throwaway copy only.
seed_acc = next((ROOM_IDS[n] for n in SAMPLES if ROOM_IDS[n]), None)
if seed_acc:
    for i in range(8):
        ref = 'LZR-' + str(1000 + i).zfill(5)
        if not conn.execute('SELECT 1 FROM reservations WHERE reference=?', (ref,)).fetchone():
            conn.execute(
                'INSERT INTO reservations(reference,guest_id,accommodation_id,checkin,checkout,'
                'guests_count,amount,status,created_at,updated_at) '
                'VALUES(?,?,?,?,?,?,?,?,?,?)',
                (ref, GUEST_ID, seed_acc, today, today, 2, 1000, 'Pending',
                 today + ' 09:00:00', today + ' 09:00:00'))
    conn.commit()

generated_ref = lz.new_reference(conn)
check('Booking references use the LZR-00000 format',
      re.fullmatch(r'LZR-\d{5,}', generated_ref) is not None)
check('New booking references contain no legacy short codes',
      len(generated_ref) >= 8 and generated_ref.startswith('LZR-'))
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


def verify_guest(c):
    """Seed a verified identity so /book's personal-info form can be checked."""
    key = 'uiverify-' + str(id(c))
    desc = lz.json.dumps([0.0] * 128)
    stamp = lz.now()
    fixture_db = sqlite3.connect(TMP)
    cur = fixture_db.execute(
        'INSERT INTO identity_verifications(verify_key,status,stage,full_name,dob,address,id_number,'
        'expiry,age,id_descriptor,selfie_descriptor,match_score,consent,created_at,updated_at,verified_at) '
        'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)',
        (key, 'Verified', 'verified', 'UI Test Guest', '1990-01-01', '12 Sample Street, Batangas',
         'PHL-1234-5678-9012', '2029-01-01', 36, desc, desc, 0.2, stamp, stamp, stamp))
    fixture_db.commit()
    vid = cur.lastrowid
    fixture_db.close()
    with c.session_transaction() as s:
        s['verify_id'] = vid
        s['verify_key'] = key
        s['verify_stage'] = 'verified'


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
verify_guest(anon)
book_page = html(anon, '/book')
admin_rooms = html(owner, '/admin/accommodations')
hub = html(owner, '/payments')
analytics = html(owner, '/analytics')
receipt = html(owner, '/receipt/%d' % RECEIPT_ID)
printable = html(owner, '/receipt/%d/print' % RECEIPT_ID)

guest_nav = home.split('<nav', 1)[-1].split('</nav>', 1)[0]
check('Guest navigation no longer exposes My Bookings',
      'href="/my-bookings"' not in guest_nav and 'My Bookings' not in guest_nav)

check('Guest navigation core links remain present',
      all(x in home for x in ('href="/"', 'href="/rooms"', 'href="/track"',
                              'data-open-dialog="contactDialog"', 'data-theme-toggle')) and
      '>Stays<' in guest_nav)

check('Guest navigation has no Verify Identity link',
      'Verify Identity' not in home.split('<nav', 1)[-1].split('</nav>', 1)[0])

check('Guest Home action buttons have JS hooks',
      all(x in home for x in ('data-date=',
                              'id="contactDialog"', 'data-close-dialog')),
      {x: (x in home) for x in ('data-check-availability', 'data-date=',
                               'id="contactDialog"', 'data-close-dialog')})

guest_js = (ROOT / 'static' / 'guest.js').read_text(encoding='utf-8')
home_css = (ROOT / 'static' / 'glass-blue.css').read_text(encoding='utf-8')
check('Quick-plan fields are removed from guest home',
      not any(x in home for x in ('id="quickPlan"', 'id="qpIn"', 'id="qpOut"',
                                  'id="qpKind"', 'id="qpGuests"', 'data-guest-stepper',
                                  'id="wholeSuggest"', 'id="wholeLink"')))
check('Home hero keeps the availability dialog behind the bottom actions',
      'data-check-availability' in home and 'Check Availability' in home and
      'data-resort-tour' in home and 'id="resortTour"' in home and 'id="resortDialog"' not in home and
      'Explore Rooms' not in home and 'id="availabilityDialog"' in home)
check('Neumorphic quick-plan styles are gone',
      'Neumorphic quick plan - the four guest home fields' not in home_css and
      '--qp-inset:' not in home_css and
      'box-shadow: var(--qp-inset) !important;' not in home_css)

availability_dialog = home.split('id="availabilityDialog"', 1)[-1].split('</dialog>', 1)[0]
check('Availability dialog has one Close control in the header (no bottom button)',
      '&times;' not in availability_dialog and 'Close availability results' not in availability_dialog and
      availability_dialog.count('data-close-dialog') == 1 and
      'aria-label="Close"' in availability_dialog and '>Close<' not in availability_dialog and
      'class="dialog-intro dialog-header"' in availability_dialog)

check('Real room options appear with prices on /rooms',
      all(name in rooms and price in rooms for name, price in SAMPLES.items()))

check('All three real room options have detail links',
      all(v and '/rooms/%d' % v in rooms for v in ROOM_IDS.values()))

check('Each real room detail page renders',
      all(v and anon.get('/rooms/%d' % v).status_code == 200 for v in ROOM_IDS.values()))

check('Removed rooms are no longer offered',
      all(name not in rooms for name in REMOVED_ROOMS))

whole_detail = html(anon, '/rooms/%d' % ROOM_IDS['Whole Resort']) if ROOM_IDS.get('Whole Resort') else ''
check('Whole resort has no guest limit',
      'No guest limit' in rooms and 'No guest limit' in whole_detail)

quote = anon.get('/api/availability?accommodation_id=%d&booking_type=Overnight'
                 '&checkin=2027-02-10&checkout=2027-02-11&guests=60' % ROOM_IDS['Whole Resort']).get_json()
check('Whole resort accepts groups above 20 guests',
      quote.get('ok') and quote.get('state') == 'open' and quote.get('capacity_label') == 'No guest limit', quote)

check('Booking dropdown offers the whole resort with no guest limit',
      'Whole Resort · ₱20,000.00 per booking · No guest limit' in book_page and
      'Ground floor · ₱8,000.00 per booking · Up to 20 guests' in book_page and
      '2nd floor · ₱10,000.00 per booking · Up to 20 guests' in book_page)

check('Full amenity list is visible in Rooms & Cottages',
      all(a in admin_rooms for a in AMENITY_SNIPPETS))

check('Amenities are exposed on guest room pages',
      all(a in rooms or a in whole_detail for a in ('Parking', 'Swimming pool', 'Billiard Table')))

check('Room search and reset buttons are wired',
      '<button class="btn btn-primary" type="submit">Search</button>' in rooms and
      'href="/rooms">Reset</a>' in rooms)

rooms_tpl = (ROOT / 'templates' / 'guest_rooms.html').read_text(encoding='utf-8')
check('Rooms search filters live and Reset clears the control',
      "input.addEventListener('input', apply);" in rooms_tpl and
      "form.addEventListener('submit', function (e) { e.preventDefault(); apply(); });" in rooms_tpl and
      "input.value = '';" in rooms_tpl and
      "url.searchParams.delete('q');" in rooms_tpl and
      "url.searchParams.delete('only_available');" not in rooms_tpl and
      "check.checked = false;" not in rooms_tpl and
      'No stays match your search.' in rooms_tpl)
rooms_card_macro = (ROOT / 'templates' / '_guest.html').read_text(encoding='utf-8')
check('Rooms cards expose status and amenity data for the live filters',
      'data-room-kind=' in rooms_card_macro and 'data-status=' in rooms_card_macro and
      'data-search=' in rooms_card_macro and 'badge badge-available' in rooms_card_macro)

stay_macro = (ROOT / 'templates' / '_guest.html').read_text(encoding='utf-8')
check('Rooms page is a search bar only',
      'id="rq" name="q"' in rooms and
      'class="filters room-filters room-search"' in rooms and
      'Available only' not in rooms and 'name="only_available"' not in rooms and
      all(x not in rooms for x in (
          'id="rk"', 'All types', 'id="rci"', 'id="rco"', 'id="rg"',
          'type="date" id="rci"', 'type="date" id="rco"', 'type="number" id="rg"')))
check('Guest request ceiling stays 100 in the booking form',
      lz.MAX_GUESTS == 100 and 'max="100"' in book_page and
      'data-max="100"' not in home)
check('Stay cards drop description paragraphs',
      'a.description or' not in stay_macro and
      'Contact the resort for details.' not in rooms)
# --- v18 room-detail redesign, blue guest theme and booking modal ----------
css = (ROOT / 'static' / 'enhancements.css').read_text(encoding='utf-8')
azure = (ROOT / 'static' / 'azure.css').read_text(encoding='utf-8')
room_js = (ROOT / 'static' / 'room.js').read_text(encoding='utf-8')
ground_detail = html(anon, '/rooms/%d' % ROOM_IDS['Ground floor']) if ROOM_IDS.get('Ground floor') else ''

check('Room detail gives the image a wider column with the facts beside it',
      '.rd-grid{grid-template-columns:minmax(0,1.35fr) minmax(0,1fr)' in css)

check('Gallery advances only with left/right arrows',
      'data-dir="-1"' in whole_detail and 'data-dir="1"' in whole_detail and
      'rd-thumb' not in whole_detail and 'data-cur' not in whole_detail and
      'rd-zoom' not in whole_detail and 'setInterval' not in room_js and
      all('whole-resort-%02d.jpg' % i in whole_detail for i in range(1, 9)) and
      'whole-resort-house.jpg' in whole_detail and
      whole_detail.index('whole-resort-house.jpg') < whole_detail.index('whole-resort-01.jpg'))

check('Room info drops the About block and links back to the stay list',
      'About this floor' not in ground_detail and
      'View other stays' in ground_detail and
      'Questions about' not in whole_detail and 'Good to know' not in whole_detail)

check('Availability calendar no longer sits below the room detail',
      'id="availability"' not in whole_detail and 'class="gcal"' not in whole_detail)

check('Room detail ends with one Book now link into the booking flow',
      'rd-booking-table' not in whole_detail and 'id="rdType"' not in whole_detail and
      'id="rdForm"' not in whole_detail and 'Check rates and dates' not in whole_detail and
      'Book now' in whole_detail and
      '/book?accommodation_id=%d' % ROOM_IDS['Whole Resort'] in whole_detail)

amen_block = whole_detail.split('<ul class="rd-amen">', 1)[1].split('</ul>', 1)[0] if '<ul class="rd-amen">' in whole_detail else ''
shown_amenities = [re.sub(r'<[^>]+>', '', part).replace('&amp;', '&').strip()
                   for part in re.findall(r'<li[^>]*>(.*?)</li>', amen_block, flags=re.S)]
expected_amenities = lz.rooms.amenity_list(CATALOG['Whole Resort']['amenities'])
check('Guest amenities are sorted alphabetically',
      bool(expected_amenities) and shown_amenities == expected_amenities,
      {'shown': shown_amenities[:4], 'expected': expected_amenities[:4]})

check('Amenities start at three with a Show all control',
      'data-amen-toggle' in whole_detail and
      whole_detail.count('rd-amen-more" hidden') == max(0, len(expected_amenities) - 3) and
      ('Show all %d amenities' % len(expected_amenities)) in whole_detail)

owner_cells = [re.sub(r'<[^>]+>', '', cell).replace('&amp;', '&').strip()
               for cell in re.findall(r'<td class="acc-am">(.*?)</td>', admin_rooms, flags=re.S)]
collapsed_amenities = ', '.join(expected_amenities[:5]) + ' +' + str(len(expected_amenities) - 5) + ' more'
check('Owner Rooms & Cottages amenities are sorted alphabetically',
      collapsed_amenities in owner_cells,
      {'cells': owner_cells[:1], 'expected': collapsed_amenities[:120]})

track_page = html(anon, '/track')
check('Track your booking opens from a Contact-style modal',
      'Track your booking' in home and 'data-open-dialog="trackDialog"' in home and
      'id="trackDialog"' in home and 'id="tkRef"' in home and 'id="tkContact"' in home and
      'Find my reservation' not in home and 'Track your booking' in track_page and
      'Find my reservation' not in track_page)

check('Track hint and old 13-character reference format are gone',
      'Enter your booking reference and the email or number you used when you booked.' not in home and
      'LZR-261015-AB12' not in home and 'LZR-261015-AB12' not in track_page and
      'placeholder="00000"' in home and 'placeholder="00000"' in track_page)

check('Guest pages carry no bottom legal or contact footer',
      'g-footer' not in home and 'g-footer' not in track_page and
      'Booking requests are subject to resort confirmation.' not in home and
      'Booking requests are subject to resort confirmation.' not in track_page)

check('Guest menu and welcome page use a blue palette',
      'Guest blue palette' in azure and 'html body.guest .g-nav' in azure and
      'html body.guest .hero.hud::before' in azure and '#0b5a86' in azure)

check('/my-bookings remains available as a focused route',
      guest.get('/my-bookings').status_code == 200)

check('Payments dashboard combines receipts and payment history',
      set(re.findall(r'data-pay-tab="([^"]+)"', hub)) ==
      {'record', 'refunds', 'history'})

check('Payment history has Receipt and Print actions',
      'class="receipt-actions"' in hub and
      '/receipt/%d/print' % RECEIPT_ID in hub)

history_part = hub.split('data-pay-panel="history"', 1)[1] if 'data-pay-panel="history"' in hub else ''
check('Payment history has an inline Print action',
      bool(history_part) and '/receipt/%d/print' % RECEIPT_ID in history_part,
      {'panel': bool(history_part), 'receipt_id': RECEIPT_ID,
       'print_url': '/receipt/%d/print' % RECEIPT_ID,
       'has_receipt_actions': 'receipt-actions' in history_part,
       'has_fixture': 'UI-FIXTURE' in history_part,
       'tail': re.sub(r'\s+', ' ', history_part)[-700:]})

check('Payment history Filter button is present',
      '<button class="btn btn-primary">Filter</button>' in hub)

check('Analytics dashboard exposes compact detail tiles, dialog and print action',
      all('data-analytics-view="%s"' % view in analytics for view in ('occ', 'pay', 'meth', 'perf')) and
      'id="analyticsDetailDialog"' in analytics and 'data-analytics-close' in analytics and
      'id="printAnalytics"' in analytics and 'onclick="window.print()"' in analytics)

check('Refund panel Record refund button is present',
      'id="refunds-panel"' in hub and 'Record refund' in hub)

check('Receipt view has a live print button',
      'onclick="window.print()"' in receipt and '>Print receipt<' in receipt and
      '>Printable view<' in receipt)

check('Payment form accepts an optional receipt/reference image',
      'enctype="multipart/form-data"' in hub and 'name="reference_image"' in hub and
      '(optional)' in hub)

check('Receipt displays an attached reference image through the private route',
      'receipt-attachment' in receipt and '/payment-proof/' in receipt and 'ui-fixture-reference.png' in receipt)

proof_name = 'ref-' + 'a' * 20 + '.png'
(pathlib.Path(lz.PAYMENT_UPLOAD_DIR) / proof_name).write_bytes(b'\x89PNG\r\n\x1a\nfixture')
proof_guest = anon.get('/payment-proof/' + proof_name)
proof_owner = owner.get('/payment-proof/' + proof_name)
check('Payment proof images are not publicly reachable',
      proof_guest.status_code in (302, 403, 404) and proof_owner.status_code == 200,
      (proof_guest.status_code, proof_owner.status_code))


class _PngUpload:
    filename = 'proof.png'
    stream = io.BytesIO(b'\x89PNG\r\n\x1a\n' + b'fixture')


check('Reference image helper accepts a real PNG signature',
      lz.reference_image_ext(_PngUpload()) == 'png')

check('Printable receipt auto-opens print dialog',
      'data-auto-print="1"' in printable and 'window.print()' in printable)

check('Focused financial routes still render',
      all(owner.get(url).status_code == 200 for url in
          ('/receipts', '/refunds', '/revenue', '/payment-history')))

glass_css = (ROOT / 'static' / 'glass-blue.css').read_text(encoding='utf-8')
check('Rooms dashboard cards stay clean and catchy without overlapping text',
      '<span class="tag" title="{{ t }}">{{ t }}</span>' in stay_macro and
      'Rooms dashboard: a tidy, catchy catalog with no overlapping card text.' in glass_css and
      'html body.guest .rooms-page .stay {' in glass_css and
      'min-height: 300px !important;' in glass_css and
      'html body.guest .rooms-page .stay::before {' in glass_css and
      'background: linear-gradient(90deg, var(--neu-primary), transparent);' in glass_css and
      'html body.guest .rooms-page .stay-body .tag {' in glass_css and
      'text-overflow: ellipsis !important;' in glass_css and
      'html body.guest .rooms-page .stay-actions {' in glass_css and
      'grid-template-columns: 1fr !important;' in glass_css)
headless_urls = ('/dashboard', '/reservations', '/analytics', '/maintenance',
                 '/booking-history', '/admin/accommodations', '/payments',
                 '/staff', '/reports')
headless_pages = {url: html(owner, url) for url in headless_urls}
check('Nine main pages mark their intro headers for removal',
      all(re.search(r'class="page-head[^"]*\bheadless\b"', page) for page in headless_pages.values()) and
      'html .page-head.headless > div:first-child > h1' in glass_css and
      'html .page-head.headless + * { margin-top: 0 !important; }' in glass_css)
check('Reservations is search-only',
      'class="filters room-filters res-search"' in headless_pages['/reservations'] and
      'id="q"' in headless_pages['/reservations'] and
      'id="fstatus"' not in headless_pages['/reservations'] and
      'id="facc"' not in headless_pages['/reservations'] and
      'id="ffrom"' not in headless_pages['/reservations'] and
      'id="fto"' not in headless_pages['/reservations'] and
      'All statuses' not in headless_pages['/reservations'] and
      'Reservations page: search-only bar, same soft surface as the Rooms page.' in glass_css and
      owner.get('/reservations?q=LZR').status_code == 200)
res_all_page = owner.get('/reservations?show=all').get_data(as_text=True)
check('Reservations start compact with a right-side Show all button',
      lz.RESERVATION_PREVIEW_LIMIT == 5 and
      headless_pages['/reservations'].count('id="res-') == lz.RESERVATION_PREVIEW_LIMIT and
      '>Show all<' in headless_pages['/reservations'] and
      res_all_page.count('id="res-') > lz.RESERVATION_PREVIEW_LIMIT and
      'Show less' in res_all_page and
      'html body.admin .page-content #reservations .res-reveal,' in glass_css and
      'justify-content: space-between !important;' in glass_css and
      'margin-left: auto !important;' in glass_css)
check('Table headers fit their borders without cutting words',
      all(label in headless_pages['/reservations'] for label in
          ('Guest', 'Reference', 'Accommodation', 'Check-in', 'Amount', 'Status', 'Actions')) and
      '/* Header labels sit on one line inside their soft cells, with no cut words. */' in glass_css and
      'html body.admin .page-content .table th {' in glass_css and
      'padding: 8px 10px !important;' in glass_css and
      'font-size: .68rem !important;' in glass_css and
      'letter-spacing: .04em !important;' in glass_css and
      'white-space: nowrap !important;' in glass_css and
      'overflow-wrap: normal !important;' in glass_css and
      'word-break: normal !important;' in glass_css)
check('History filters stay on one border line',
      '/* History filters stay in one bordered row; no controls drop underneath. */' in glass_css and
      'html body.admin .page-content [data-history-panel] form.filters,' in glass_css and
      'flex-wrap: nowrap !important;' in glass_css and
      'gap: 5px !important;' in glass_css and
      'height: 30px !important;' in glass_css and
      'html body.admin .page-content [data-history-panel="history"] form.filters .field.wide { flex: 2 1 130px !important; }' in glass_css and
      '/* Activity fields get enough room for their labels and selected text. */' in glass_css and
      'flex-basis: 132px !important; width: 132px !important;' in glass_css and
      'flex-basis: 126px !important; width: 126px !important;' in glass_css and
      'html body.admin .page-content .res-search .btn {' in glass_css and
      'padding: 8px 18px !important;' in glass_css and
      'html body.admin .page-content [data-history-panel="history"] form.filters .field label[for="q"] {' in glass_css and
      'overflow: visible !important;' in glass_css)
check('Admin filter rows stay readable and the history hub keeps bubbles only',
      'Filter rows on Maintenance, Booking History and Activity Log keep the flat' in glass_css and
      'html body.admin .page-content .filters {' in glass_css and
      'gap: 12px 14px !important;' in glass_css and
      'padding: 0 0 16px !important;' in glass_css and
      'margin-bottom: 16px !important;' in glass_css and
      'html body.admin .page-content .maint-grid form.filters.card.card-tight {' in glass_css and
      'box-shadow: inset 0 0 0 1px var(--dash-line) !important;' in glass_css and
      all(s in (ROOT / 'templates' / 'maintenance.html').read_text(encoding='utf-8') for s in
          ('Item, description or reference',
           'Type to see suggested searches, ordered by the ones you use most.',
           'Reported from', 'Reported to', 'mm/dd/yyyy', 'Filter')) and
      '<form class="filters"' not in (ROOT / 'templates' / 'booking_history.html').read_text(encoding='utf-8') and
      'history-bubbles' in (ROOT / 'templates' / 'booking_history.html').read_text(encoding='utf-8') and
      all(s in (ROOT / 'templates' / 'activity.html').read_text(encoding='utf-8') for s in
          ('Month', 'Everyone', 'Search action or details', 'From', 'To', 'mm/dd/yyyy', 'Filter')))
macros = (ROOT / 'templates' / '_macros.html').read_text(encoding='utf-8')
actions_macro = macros[macros.index('{% macro res_actions'):macros.index('{%- endmacro %}', macros.index('{% macro res_actions'))]
check('Confirm and Decline sit together above View Details',
      actions_macro.index('Confirm</button>') < actions_macro.index('Decline</button>') <
      actions_macro.index('View Details</a>') and
      '<div class="action-row">' in actions_macro and
      'html .table td .actions .action-row {' in glass_css)
app_js = (ROOT / 'static' / 'app.js').read_text(encoding='utf-8')
check('Amount suggestions open only after typing and remember usage',
      'data-amt-values="100,500,1000,2000,5000,8000"' in macros and
      '<div class="amt-presets" data-amt-target="{{ target }}" hidden>' in macros and
      'Suggestions:' in macros and
      "input.addEventListener('input', function () { render(wrap, input); });" in app_js and
      "input.addEventListener('focus', function () { if (input.value.trim()) render(wrap, input); });" not in app_js and
      'localStorage.getItem(KEY)' in app_js and
      'b.likes - a.likes || b.at - a.at' in app_js and
      'html .amt-presets[hidden] { display: none !important; }' in glass_css and
      'html .field:has(> .amt-presets) { position: relative !important; }' in glass_css and
      all('amount_presets(' in (ROOT / 'templates' / name).read_text(encoding='utf-8')
          for name in ('payments.html', '_payments_refunds.html')) and
      all('data-suggest-target=' in (ROOT / 'templates' / name).read_text(encoding='utf-8')
          for name in ('maintenance.html', 'accommodations.html', 'guest_book.html')) and
      'data-suggest-apply="submit"' in (ROOT / 'templates' / 'maintenance.html').read_text(encoding='utf-8') and
      'data-suggest-apply="toggle"' in (ROOT / 'templates' / 'accommodations.html').read_text(encoding='utf-8') and
      'data-suggest-apply="size"' in (ROOT / 'templates' / 'guest_book.html').read_text(encoding='utf-8') and
      'document.querySelectorAll(\'[data-suggest-target]\')' in app_js)
check('Period pickers start on the left',
      'row wrap analytics-head-actions' in headless_pages['/analytics'] and
      'class="row wrap end analytics-head-actions"' not in headless_pages['/analytics'] and
      'html body.admin .page-content .analytics-head-actions {' in glass_css and
      'html body.admin .page-content #revenue-dashboard form.filters {' in glass_css and
      'justify-content: flex-start !important;' in glass_css)
check('Pay-through stays off owner pages',
      'Pay through:' not in headless_pages['/reservations'] and
      'Pay through:' not in owner.get('/reservation/%d' % RESERVATION_ID).get_data(as_text=True))
check('Header controls remain on analytics, reports and maintenance',
      'id="rangeForm"' in headless_pages['/analytics'] and
      'Export CSV' in headless_pages['/reports'] and
      'onclick="window.print()"' in headless_pages['/reports'])

reports_page = headless_pages['/reports']
check('Reports actions sit below the table and the long note is gone',
      'Requests are grouped by creation date' not in reports_page and
      'class="row no-print report-actions mt-2"' in reports_page and
      reports_page.index('Export CSV') > reports_page.index('</table>') and
      reports_page.index('window.print()') > reports_page.index('</table>') and
      'html body.admin .page-content .report-actions {' in glass_css)

pay_form = hub[hub.index('Record verified payment'):hub.index('</form>', hub.index('Record verified payment'))]
check('Record payment form is two columns of three with a right-side action',
      'class="form-grid pay-record-grid"' in pay_form and
      pay_form.count('class="field"') == 6 and
      all(x in pay_form for x in ('id="pres"', 'id="pamt"', 'id="pdate"', 'id="pmeth"', 'id="pref"', 'id="pimage"')) and
      'class="pay-record-actions"' in pay_form and
      pay_form.index('pay-record-actions') > pay_form.index('id="pimage"') and
      'html body.admin .page-content .pay-record-grid {' in glass_css and
      'grid-template-columns: repeat(2, minmax(0, 1fr)) !important;' in glass_css and
      'justify-content: flex-end !important;' in glass_css)
check('Unified UI upgrade covers owner and guest shells',
      'UI Upgrade 2.0' in glass_css and
      'html .sidebar {' in glass_css and
      'html .topbar {' in glass_css and
      'html .btn-primary {' in glass_css and
      'html .table th {' in glass_css and
      'html body.guest .g-nav {' in glass_css and
      'html dialog.modal[open] { animation: ui-pop' in glass_css)
check('Upgrade preserves flat analytics and compact popup calendar',
      'html dialog.modal.analytics-detail {' in glass_css and
      'html.home-fixed body.guest dialog.availability-modal .gcal .cal-dow {' in glass_css and
      'html.home-fixed body.guest dialog.availability-modal .gcal .cal-day .d { padding-top: 2px !important;' in glass_css)
check('Dashboard cleanup flattens decorative boxes on owner pages',
      'Dashboard Cleanup' in glass_css and
      'html body.admin .page-content .card,' in glass_css and
      'html body.admin .page-content .filters,' in glass_css and
      'html body.admin .page-content .table-wrap,' in glass_css and
      'html body.admin .page-content .history-bubble {' in glass_css and
      'html body.admin .page-content .booking-cal .cal-day {' in glass_css)
check('Dashboard cleanup keeps controls, tabs and status bubbles usable',
      'html .hist-tabbar { justify-content: center; }' in glass_css and
      'html .input, html .select, html textarea.input {' in glass_css and
      'html .badge, html .tag {' in glass_css and
      'html body.admin .page-content .pay-tab.active,' in glass_css)
check('Clean glass system unifies surfaces across owner and guest',
      'Clean Glass System' in glass_css and
      '--ui2-surface:' in glass_css and
      'html .sidebar, html .topbar, html .g-nav,' in glass_css and
      'backdrop-filter: blur(var(--ui2-blur)) saturate(135%) !important;' in glass_css and
      'html body.guest .hero-inner .hero-card {' in glass_css)
check('Clean glass removes visual noise but keeps analytics flat',
      'html .btn-primary::after, html .sb-toggle::after { display: none !important; }' in glass_css and
      'html body.guest .hero-slide.on { animation: none !important; }' in glass_css and
      'html.home-fixed body.guest dialog.availability-modal .gcal .cal-day {' in glass_css and
      'transition: none !important;' in glass_css and
      'html[data-theme="dark"] body.guest .g-nav {' in glass_css and
      'html body.admin .page-content .analytics-page .card,' in glass_css and
      'html dialog.modal.analytics-detail {' in glass_css)
check('Borders return on shells, calendar and analytics without box shadows',
      'Bordered Glass' in glass_css and
      'html { --ui2-line: rgba(24, 119, 173, .14); }' in glass_css and
      'html body.admin .page-content .booking-cal .cal-dow {' in glass_css and
      'html body.guest .gcal .cal-day.selected {' in glass_css and
      'html body.admin .page-content .analytics-page .analytics-tile,' in glass_css and
      'border: 1px solid var(--ui2-line) !important;' in glass_css and
      'box-shadow: none !important;' in glass_css)
check('Minimal borders keep text and numbers away from edges',
      'Breathing room: no text or number should touch a hairline border.' in glass_css and
      'html body.guest .g-nav .g-links a:not(.btn) { padding: 8px 16px !important; }' in glass_css and
      'html.home-fixed body.guest dialog.availability-modal .gcal .cal-day {' in glass_css and
      'padding: 1px !important;' in glass_css and
      'html body.admin .page-content .booking-cal .cal-day { padding: 10px 8px !important; }' in glass_css and
      'html body.admin .page-content .analytics-page .analytics-tile { padding: 14px 16px !important; }' in glass_css and
      'html body.admin .page-content .analytics-page .chart-box,' in glass_css and
      'html body.admin .page-content .issue {' in glass_css)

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

login_page = html(anon, '/login')
auth_css = (ROOT / 'static' / 'enhancements.css').read_text(encoding='utf-8')
check('Forgot password link sits on the right of the auth footer',
      'class="auth-foot mt-2 mb-0 small"' in login_page and
      'class="auth-forgot" href="/forgot-password' in login_page and
      'html .auth-foot{display:flex;justify-content:space-between' in auth_css and
      'html .auth-foot .auth-forgot{margin-left:auto' in auth_css)

forgot_page = html(anon, '/forgot-password')
reset_tpl = (ROOT / 'templates' / 'reset_password.html').read_text(encoding='utf-8')
check('Login and forgot password use a borderless neumorphic surface',
      'class="auth-bg neu-auth"' in login_page and
      'class="auth-bg neu-auth"' in forgot_page and
      '<body class="auth-bg">' in reset_tpl and
      'Neumorphic auth pages - login and forgot password only.' in glass_css and
      'html body.neu-auth .glass.auth-card,' in glass_css and
      'border: 0 !important;' in glass_css and
      'box-shadow: var(--neu-raised) !important;' in glass_css and
      'box-shadow: var(--neu-inset) !important;' in glass_css and
      'html body.neu-auth .input:focus,' in glass_css)

check('Login background is light blue with the resort photo still visible',
      '--neu-base: #dceefa;' in glass_css and
      'rgba(214, 236, 250, .72)' in glass_css and
      'rgba(27, 58, 85, .78)' in glass_css and
      "url('resort-hero.jpg') center / cover no-repeat fixed !important;" in glass_css)

check('All buttons share one neumorphic style with no stacked borders',
      'Neumorphic buttons - every button in the app uses the same soft surface.' in glass_css and
      'html button, html .btn, html .icon-btn, html .cal-btn, html .sb-toggle,' in glass_css and
      'background: var(--neu-base) !important;' in glass_css and
      'border: 0 !important;' in glass_css and
      'backdrop-filter: none !important;' in glass_css and
      'box-shadow: var(--neu-inset) !important;' in glass_css and
      'html button:active:not(:disabled), html .btn:active' in glass_css)

check('All tables use the neumorphic surface with no hairline borders',
      'Neumorphic tables - one soft raised surface, inset headers and no hairlines.' in glass_css and
      'html .table-wrap,' in glass_css and
      'box-shadow: var(--neu-raised) !important;' in glass_css and
      'border-collapse: separate !important;' in glass_css and
      'box-shadow: var(--neu-inset) !important;' in glass_css and
      'html body.admin .page-content .table tbody tr:hover,' in glass_css)
check('Rooms search bar is one neumorphic field',
      'Rooms page: one neumorphic search bar instead of a filter panel.' in glass_css and
      'html body.guest .rooms-page .room-search {' in glass_css and
      'box-shadow: var(--neu-inset) !important;' in glass_css)
check('Light mode keeps the glow restrained',
      '--neu-light: rgba(255, 255, 255, .52);' in glass_css and
      '--neu-raised: 5px 5px 12px rgba(132, 160, 180, .42),' in glass_css and
      '--neu-panel: 5px 5px 12px rgba(132, 160, 180, .30),' in glass_css)
check('Whole dashboard and rooms use neumorphic surfaces',
      'Full neumorphic dashboard + rooms.' in glass_css and
      'html body.admin .sidebar,' in glass_css and
      'html body.admin .page-content .card,' in glass_css and
      'html:not(.home-fixed) body.guest .stay,' in glass_css and
      'box-shadow: var(--neu-panel) !important;' in glass_css)
check('Track your booking and Contact links stay neumorphic',
      'html body.guest .g-nav .g-links a:not(.btn),' in glass_css and
      'html body.guest .g-nav .g-links a.active,' in glass_css and
      'box-shadow: var(--neu-inset) !important;' in glass_css)
check('Track and Contact dialogs use neumorphic surfaces',
      'Guest Track / Contact dialogs follow the same neumorphic surface.' in glass_css and
      'html dialog.modal.track-modal,' in glass_css and
      'html dialog.modal.contact-modal,' in glass_css and
      'html dialog.track-modal .input,' in glass_css and
      'html dialog.contact-modal .contact-row,' in glass_css and
      'box-shadow: var(--neu-inset) !important;' in glass_css)
check('Home hero reuses the glossy Rooms buttons',
      'Guest home: moonlit cover, floating glass menu and borderless blue glow.' in glass_css and
      'html.home-fixed body.guest .hero-inner .hero-card {' in glass_css and
      'background: none !important;' in glass_css and
      'html.home-fixed body.guest .hero-card .btn-primary {' in glass_css and
      'linear-gradient(180deg, #3d8ff0, #1a5fd8)' in glass_css and
      'html.home-fixed body.guest .hero-card .btn-ghost {' in glass_css and
      'rgba(214, 235, 255, .62)' in glass_css and
      'html[data-theme="dark"].home-fixed body.guest .hero-card .btn-primary,' in glass_css and
      'border-radius: 12px !important;' in glass_css and
      'margin-top: 14px !important;' in glass_css)

check('Home hero shows copy and CTA, no body logo box',
      'class="hero-brand"' not in home and
      'class="hero-logo"' not in home and
      'class="hero-welcome-desc"' in home and
      'Check Availability' in home and
      'Explore Rooms' not in home and
      'html.home-fixed body.guest #hero .hero-inner .hero-card,' in glass_css and
      'html.home-fixed[data-theme="dark"] body.guest #hero .hero-inner .hero-card {' in glass_css and
      'background: none !important;' in glass_css and
      'background-image: none !important;' in glass_css and
      'box-shadow: none !important;' in glass_css)

check('Every guest button matches the home soft design',
      'Guest-wide buttons: Rooms, Track, Contact, booking forms and the shared nav' in glass_css and
      'html body.guest .btn,' in glass_css and
      'html body.guest button:not(.cal-day):not(.hero-dot),' in glass_css and
      'html body.guest .g-nav .g-links a:not(.btn),' in glass_css and
      'html body.guest .cal-btn,' in glass_css and
      'html body.guest .rd-nav,' in glass_css and
      'html body.guest .rooms-page .stay-actions .btn {' in glass_css and
      'border-radius: 16px !important;' in glass_css and
      'box-shadow: var(--neu-inset) !important;' in glass_css and
      all('class="btn' in page for page in (home, rooms, track_page, book_page)) and
      'aria-label="Close"' in home.split('id="contactDialog"', 1)[-1] and
      'data-close-dialog' in home.split('id="contactDialog"', 1)[-1])
check('Owner and staff menu buttons have more space',
      'A little more breathing room between owner/staff menu tab buttons.' in glass_css and
      'html .sidebar .nav-item,' in glass_css and
      'margin: 7px 5px !important;' in glass_css)
check('Rooms page follows the gradient-and-glass spec',
      'class="rooms-page-shell"' in rooms and
      'class="rooms-title"' not in rooms and 'Our Rooms' not in rooms and
      'Rooms page spec: gradient-only night pool' in glass_css and
      'html.rooms-page-shell body.guest {' in glass_css and
      'html[data-theme="dark"].rooms-page-shell body.guest {' in glass_css and
      'linear-gradient(135deg, #3a69b5 0%, #8fb6ec 48%, #2a56a8 100%)' in glass_css and
      'linear-gradient(135deg, #030a24 0%, #0a2552 50%, #04122f 100%)' in glass_css and
      'max-width: 1180px !important;' in glass_css and
      'minmax(min(300px, 100%), 1fr)' in glass_css and
      "var(--font-display, 'Playfair Display', Georgia, serif)" in glass_css and
      'font-size: clamp(2.6rem, 4vw, 3.4rem) !important;' in glass_css)
check('Rooms cards drop the doubled outlines',
      'Room cards stay transparent and outline-free' in glass_css and
      'html.rooms-page-shell body.guest .rooms-page .stay {' in glass_css and
      'background-color: transparent !important;' in glass_css and
      bool(re.search(r'html\.rooms-page-shell body\.guest \.rooms-page \.stay \{[^}]*border: 0 !important;', glass_css, re.S)) and
      bool(re.search(r'html\.rooms-page-shell body\.guest \.rooms-page \.stay-body \.tag \{[^}]*border: 0 !important;', glass_css, re.S)) and
      bool(re.search(r'html\.rooms-page-shell body\.guest \.rooms-page \.stay-avail \.badge \{[^}]*border: 0 !important;', glass_css, re.S)) and
      'html.rooms-page-shell body.guest .rooms-page .stay::before { display: none !important; }' in glass_css)
check('Booking History stays left while Activity Log is centred',
      'History hub: Booking History stays left, Activity Log sits in the middle.' in glass_css and
      'html body.admin .page-content .hist-tabbar {' in glass_css and
      'display: grid !important;' in glass_css and
      'grid-template-columns: 1fr auto 1fr !important;' in glass_css and
      'html body.admin .page-content .hist-tab:first-child {' in glass_css and
      'justify-self: start !important;' in glass_css and
      'html body.admin .page-content .hist-tab:nth-child(2) {' in glass_css and
      'justify-self: center !important;' in glass_css)
guest_base_tpl = (ROOT / 'templates' / 'guest_base.html').read_text(encoding='utf-8')
check('Guest pages share the resort background with clean wrapping tables',
      '''{% if request.endpoint != 'index' %} class="guest-page-shell"{% endif %}''' in guest_base_tpl and
      'html.guest-page-shell body.guest {' in glass_css and
      'html[data-theme="dark"].guest-page-shell body.guest {' in glass_css and
      'html.guest-page-shell body.guest .table-wrap {' in glass_css and
      'html.guest-page-shell body.guest .table th,' in glass_css and
      'overflow-wrap: anywhere !important;' in glass_css and
      'html.guest-page-shell body.guest .rd-booking-wrap {' in glass_css)

check('Guest theme follows the device setting when no choice is saved',
      "(!t&&window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches)" in guest_base_tpl)

font_pair_url = 'family=Inter:wght@400;500;600;700&family=Playfair+Display:wght@500;600;700;800'
font_templates = ('guest_base.html', 'base.html', 'login.html', 'forgot_password.html',
                  'reset_password.html', 'error.html', 'receipt.html')
font_texts = [(ROOT / 'templates' / name).read_text(encoding='utf-8') for name in font_templates]
font_css = {name: (ROOT / 'static' / name).read_text(encoding='utf-8') for name in
            ('style.css', 'lazaro.css', 'azure.css', 'glass-blue.css')}
charts_js = (ROOT / 'static' / 'charts.js').read_text(encoding='utf-8')
old_families = ('Montserrat', 'Cormorant Garamond', 'Great Vibes', 'Enchanted Land')
check('Website and system share the Inter + Playfair Display font pair',
      all(font_pair_url in text for text in font_texts) and
      not any(old in text for text in font_texts for old in old_families) and
      all('--font:' not in css or "'Inter'" in css for css in font_css.values()) and
      all('--font-display:' not in css or "'Playfair Display'" in css for css in font_css.values()) and
      not any(old in css for css in font_css.values() for old in old_families) and
      not any(old in charts_js for old in old_families))

check('Admin titles load Fraunces and the sidebar loads Figtree',
      'family=Fraunces' in font_texts[1] and 'family=Figtree' in font_texts[1] and
      'font-family: "Fraunces", "Playfair Display", Georgia, serif !important;' in font_css['glass-blue.css'] and
      'font-family: "Figtree", "DM Sans", sans-serif !important;' in font_css['glass-blue.css'])

print('%d/%d UI/button checks passed' % (sum(results), len(results)))
if not all(results):
    raise SystemExit(1)
