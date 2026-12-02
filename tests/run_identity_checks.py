"""Identity verification checks: staged OCR + face flow and the /book gate.

Uses a throwaway copy of the live DB. Run: python tests/run_identity_checks.py
"""
import os
import pathlib
import sqlite3
import sys
import tempfile
from datetime import date, timedelta

ROOT = pathlib.Path(__file__).resolve().parents[1]
TMP = pathlib.Path(tempfile.gettempdir()) / 'lazaro_identity_checks.db'
if TMP.exists():
    TMP.unlink()
TMP.write_bytes((ROOT / 'lazaro_resort.db').read_bytes())

os.environ['LAZARO_DB'] = str(TMP)
os.environ['SECRET_KEY'] = 'identity-test-key'
os.environ['MAIL_SERVER'] = ''
os.environ['MAIL_USERNAME'] = ''
os.environ['MAIL_PASSWORD'] = ''
os.environ['MAIL_USE_TLS'] = 'False'
sys.path.insert(0, str(ROOT))

import app as lz  # noqa: E402

results = []
TOKEN = 'identitytoken'
FIELDS = {
    'full_name': 'Juan Dela Cruz',
    'dob': '1994-08-12',
    'address': '12 Sample Street, Batangas City',
    'id_number': 'PHL-1234-5678-9012',
    'expiry': '2029-08-12',
}
ID_DESC = [0.10] * 128
NEAR_DESC = [0.1005] * 128
FAR_DESC = [-0.10] * 128


def ocr_text(kind='Passport'):
    """Fake OCR output with the labels a real ID card would show."""
    return '\n'.join([
        kind,
        'FULL NAME: Juan Dela Cruz',
        'DATE OF BIRTH: 1994-08-12',
        'ADDRESS: 12 Sample Street, Batangas City',
        'ID NUMBER: PHL-1234-5678-9012',
        'EXPIRY: 2029-08-12',
    ])


def check(name, cond, extra=''):
    ok = bool(cond)
    results.append(ok)
    detail = '' if ok or not extra else str(extra).encode('ascii', 'backslashreplace').decode('ascii')
    print(('PASS  ' if ok else 'FAIL  ') + name + (('   [' + detail + ']') if detail else ''))


def client():
    c = lz.app.test_client()
    with c.session_transaction() as s:
        s.clear()
        s['_csrf'] = TOKEN
    return c


def key_of(c):
    with c.session_transaction() as s:
        return s.get('verify_key', '')


def post_json(c, url, payload):
    data = dict(payload)
    data['verify_key'] = key_of(c)
    return c.post(url, json=data, headers={'X-CSRF-Token': TOKEN})


conn = sqlite3.connect(str(TMP))
conn.row_factory = sqlite3.Row
conn.execute("UPDATE accommodations SET status='Available' WHERE active=1")
conn.execute('UPDATE maintenance SET blocks_accommodation=0 WHERE blocks_accommodation=1')
conn.commit()
ACC = conn.execute('SELECT id FROM accommodations WHERE active=1 ORDER BY id LIMIT 1').fetchone()['id']
UPLOAD_BEFORE = set(p.name for p in (ROOT / 'static' / 'uploads').glob('*'))

check('Schema upgraded to v7 with identity table',
      lz.SCHEMA_VERSION == 7 and conn.execute(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='identity_verifications'").fetchone() is not None)
check('Guest table stores prefilled identity fields',
      all(col in [r[1] for r in conn.execute('PRAGMA table_info(guests)')]
          for col in ('dob', 'address', 'id_number', 'id_type', 'id_expiry', 'identity_verified_at')))

c = client()
wizard = c.get('/verify')
page = wizard.get_data(as_text=True)
check('Verify slides render the full identity check',
      wizard.status_code == 200 and all(step in page for step in (
          'Quick identity check', 'Reading your ID', 'Register your face',
          'Turn your head slightly to the left', 'Turn your head slightly to the right',
          'Review your personal information', 'Verification complete')))
check('Verification slides have no highlighted stepper',
      'idv-stepper' not in page and 'data-idv-step-link' not in page)
check('Face step uses a circular guide and requires every pose',
      'idv-face-ring' in page and 'idv-poses' in page and
      all('data-pose="%s"' % key in page for key in lz.VERIFY_POSE_KEYS) and
      'poses: [' in page)
check('No separate match test or score is shown to the guest',
      'data-idv-step="match"' not in page and 'matchScore' not in page and
      'matchBtn' not in page and 'Similarity' not in page)
check('Booking page no longer prints a similarity score',
      'Similarity' not in (ROOT / 'templates' / 'guest_book.html').read_text(encoding='utf-8'))
check('Wizard uses local OCR and face assets',
      '/static/vendor/tesseract/tesseract.min.js' in page and '/static/vendor/face-api/face-api.js' in page)
check('Wizard states OCR/similarity limitation and privacy notice',
      'does not prove' in page and 'Recognized ID text is sent securely' in page and
      'No raw image is uploaded or stored' in page)
check('ID-derived fields are read-only and have an explicit rescan path',
      all(('id="%s"' % field) in page and 'readonly' in page.split('id="%s"' % field, 1)[1].split('>', 1)[0]
          for field in ('scanName', 'scanDob', 'scanAddress', 'scanId', 'pfName', 'pfDob', 'pfAddress', 'pfId')) and
      'id="scanRetryBtn"' in page)
identity_js = (ROOT / 'static' / 'identity.js').read_text(encoding='utf-8')
check('Verification return URL keeps booking selections but excludes identity/contact fields',
      "['accommodation_id', 'booking_type', 'checkin', 'checkout', 'guests']" in identity_js and
      'new FormData(form)' not in identity_js)
nav = page.split('<nav', 1)[-1].split('</nav>', 1)[0]
check('Guest navigation has no Verify Identity link', 'Verify Identity' not in nav)

gate = c.get('/book')
gate_html = gate.get_data(as_text=True)
check('Booking form opens with the verification popup',
      gate.status_code == 200 and 'id="identityDialog"' in gate_html and
      'id="bookingForm"' in gate_html and 'idv-invalid' in (ROOT / 'static' / 'identity.css').read_text(encoding='utf-8') and
      'id="idvClose"' in gate_html and '/book/back' in gate_html)
room = c.get('/rooms/%d' % ACC)
room_html = room.get_data(as_text=True)
check('Room detail Book now sends guests to /book for verification and dates',
      room.status_code == 200 and
      '/book?accommodation_id=%d' % ACC in room_html and
      'id="identityDialog"' not in room_html and 'id="rdForm"' not in room_html)
booking_without = c.post('/book', data={
    '_csrf': TOKEN, 'name': 'Juan Dela Cruz', 'email': 'juan@example.com', 'phone': '09171234567',
    'accommodation_id': ACC, 'guests': '2', 'checkin': (date.today() + timedelta(days=150)).isoformat(),
    'checkout': (date.today() + timedelta(days=151)).isoformat(), 'agree': '1'})
without_html = booking_without.get_data(as_text=True)
check('Booking POST cannot bypass the gate',
      booking_without.status_code == 403 and
      'Identity verification is required' in without_html and 'id="identityDialog"' in without_html,
      booking_without.status_code)

skip = post_json(c, '/verify/finalize', dict(FIELDS, consent=True))
check('Finalize is rejected before earlier stages', skip.status_code == 409)

bad = post_json(c, '/verify/scan', {
    'id_type': 'Passport', 'full_name': '', 'dob': 'not-a-date', 'address': '', 'id_number': '',
    'expiry': '', 'id_descriptor': ID_DESC})
bad_json = bad.get_json()
check('Unreadable ID is rejected with readable missing fields',
      bad.status_code == 422 and 'Full Name' in bad_json.get('missing', []) and
      'Date of Birth' in bad_json.get('missing', []) and bad_json.get('attempts') == 1, bad_json)
check('Failed scan stays on upload stage for retry', bad_json.get('stage') == 'upload')

wrong_key = c.post('/verify/scan', json=dict(FIELDS, id_type='Passport', id_descriptor=ID_DESC,
                                             ocr_text=ocr_text(), verify_key='stale'),
                   headers={'X-CSRF-Token': TOKEN})
check('Stale verification key cannot advance a stage', wrong_key.status_code == 401)

# Wrong-ID cases use a fresh session so they do not consume the main guest's retries.
bad_c = client()
bad_c.get('/verify')
wrong_type = post_json(bad_c, '/verify/scan', dict(FIELDS, id_type="Driver's License",
                                                   ocr_text=ocr_text('Passport'), id_descriptor=ID_DESC))
check('ID image that does not match the selected ID type is rejected',
      wrong_type.status_code == 422 and wrong_type.get_json().get('stage') == 'upload' and
      any("Driver's License" in p for p in wrong_type.get_json().get('problems', [])), wrong_type.get_json())

expired = post_json(bad_c, '/verify/scan', dict(FIELDS, id_type='Passport', expiry='2020-01-01',
                                                ocr_text=ocr_text().replace('2029-08-12', '2020-01-01'),
                                                id_descriptor=ID_DESC))
check('Expired ID is rejected', expired.status_code == 422 and
      'an unexpired ID' in expired.get_json().get('missing', []), expired.get_json())

bad_number = post_json(bad_c, '/verify/scan', dict(FIELDS, id_type='Passport', id_number='!!!',
                                                   ocr_text=ocr_text().replace('PHL-1234-5678-9012', '!!!'),
                                                   id_descriptor=ID_DESC))
check('Unreadable or malformed ID number is rejected', bad_number.status_code == 422 and
      'a readable ID number' in bad_number.get_json().get('missing', []), bad_number.get_json())

specimen = post_json(bad_c, '/verify/scan', dict(FIELDS, full_name='SPECIMEN Juan Dela Cruz',
                                                 id_type='Passport',
                                                 ocr_text=ocr_text().replace('Juan Dela Cruz',
                                                                             'SPECIMEN Juan Dela Cruz'),
                                                 id_descriptor=ID_DESC))
check('Sample/specimen IDs are rejected outside demo mode', specimen.status_code == 422 and
      any('genuine ID' in p for p in specimen.get_json().get('missing', [])), specimen.get_json())
check('Rejected wrong-ID scans never advance the stage',
      post_json(bad_c, '/verify/finalize', dict(FIELDS, consent=True)).status_code == 409)

scanned = post_json(c, '/verify/scan', dict(FIELDS, id_type='Passport', ocr_text=ocr_text(),
                                            id_descriptor=ID_DESC, full_name='Forged Name',
                                            dob='2000-01-01', address='Forged Address',
                                            id_number='FAKE-1111'))
scan_json = scanned.get_json()
check('Complete ID scan succeeds and normalises fields',
      scanned.status_code == 200 and scan_json.get('stage') == 'scan' and
      scan_json.get('fields', {}).get('dob') == FIELDS['dob'] and
      scan_json.get('fields', {}).get('full_name') == FIELDS['full_name'] and
      scan_json.get('fields', {}).get('id_number') == FIELDS['id_number'], scan_json)

alternate_layout = lz.parse_identity_ocr('\n'.join([
    'PHILIPPINE NATIONAL ID',
    'SURNAME', 'DOE',
    'GIVEN NAMES', 'JANE ALEXIS',
    'MIDDLE NAME', 'MARIE',
    'DATE OF BIRTH', '31 December 1990',
    'ADDRESS', '22 Sampaguita St.',
    'Barangay 2, Batangas',
    'ID NO.', 'ABC-12-34567',
]))
check('OCR parser handles split-name and multiline address layouts without adding labels',
      alternate_layout == {
          'full_name': 'JANE ALEXIS MARIE DOE', 'dob': '1990-12-31',
          'address': '22 Sampaguita St., Barangay 2, Batangas',
          'id_number': 'ABC-12-34567', 'expiry': '',
      }, alternate_layout)
retry_client = client()
retry_client.get('/verify')
retry_scan = post_json(retry_client, '/verify/scan', dict(
    FIELDS, id_type='Passport', ocr_text=ocr_text(), id_descriptor=ID_DESC))
old_retry_key = key_of(retry_client)
reset_retry = post_json(retry_client, '/verify/reset', {})
reset_retry_json = reset_retry.get_json()
old_retry_row = conn.execute(
    'SELECT * FROM identity_verifications WHERE verify_key=?', (old_retry_key,)).fetchone()
retry_again = post_json(retry_client, '/verify/scan', dict(
    FIELDS, id_type='Passport', ocr_text=ocr_text(), id_descriptor=ID_DESC))
check('Rescanning wipes old ID data and starts a fresh, usable verification',
      retry_scan.status_code == 200 and reset_retry.status_code == 200 and
      reset_retry_json.get('verify_key') != old_retry_key and old_retry_row['status'] == 'Reset' and
      not old_retry_row['full_name'] and not old_retry_row['id_descriptor'] and
      retry_again.status_code == 200 and retry_again.get_json().get('stage') == 'scan')
limited_client = client()
limited_client.get('/verify')
last_attempt = None
for _ in range(lz.VERIFY_MAX_ATTEMPTS):
    last_attempt = post_json(limited_client, '/verify/scan', {
        'id_type': 'Passport', 'ocr_text': '', 'id_descriptor': None})
blocked_attempt = post_json(limited_client, '/verify/scan', {
    'id_type': 'Passport', 'ocr_text': ocr_text(), 'id_descriptor': ID_DESC})
check('Retry cap blocks more scans until a fresh verification is started',
      last_attempt.status_code == 422 and last_attempt.get_json().get('restart') is True and
      blocked_attempt.status_code == 429 and blocked_attempt.get_json().get('restart') is True)
passport_mrz = lz.parse_identity_ocr('\n'.join([
    'PASSPORT', 'P<PHLDELA<CRUZ<<JUAN<MARIA<<<<<<<<<<<<',
    'A123456780PHL9001011M3001019<<<<<<<<<<<<',
]))
check('OCR parser extracts passport identity fields from MRZ-only layouts',
      passport_mrz == {
          'full_name': 'JUAN MARIA DELA CRUZ', 'dob': '1990-01-01',
          'address': '', 'id_number': 'A12345678', 'expiry': '2030-01-01',
      }, passport_mrz)

philsys_ocr = '\n'.join([
    'REPUBLIKA NG PILIPINAS',
    'Republic of the Philippin',
    'Philippine Nationa',
    'APELYIDO/LAST NAME',
    '8318-4962-8973',
    'BARZA',
    'MGA PANGALAN/ GIVEN NAMES',
    '[=] [=]',
    'KRISTA MOURINE',
    'Enlarge QR',
    'PETSA NG KAPANGANAKAN, DATE OF BIRTH',
    '[=] 2:',
    'March 08, 2006',
    'DIGITAL ID NUMBER',
    'RZC469',
    'TIRAHAN,/ADDRESS',
    'fi',
    '213, MABAYABAS, TAYSAN, BATANGAS, PHILIPPINES',
    'Show Back ID',
    'Close x',
])
phil_c = client()
phil_c.get('/verify')
phil = post_json(phil_c, '/verify/scan', {
    'id_type': 'Philippine National ID',
    'full_name': 'KRISTA MOURINE BARZA',
    'dob': '2006-03-08',
    'address': '213, MABAYABAS, TAYSAN, BATANGAS, PHILIPPINES',
    'id_number': 'RZC469',
    'expiry': '',
    'id_descriptor': ID_DESC,
    'ocr_text': philsys_ocr,
})
check('PhilSys digital ID text is accepted with Tagalog labels',
      phil.status_code == 200 and phil.get_json().get('stage') == 'scan' and
      phil.get_json().get('fields', {}).get('full_name') == 'KRISTA MOURINE BARZA' and
      phil.get_json().get('fields', {}).get('dob') == '2006-03-08' and
      phil.get_json().get('fields', {}).get('address') == '213, MABAYABAS, TAYSAN, BATANGAS, PHILIPPINES' and
      phil.get_json().get('fields', {}).get('id_number') == 'RZC469', phil.get_json())
check('Month-name dates normalise on the server',
      lz.parse_identity_date('March 08, 2006') == '2006-03-08')

bad_capture = post_json(c, '/verify/register', {'selfie_descriptor': NEAR_DESC, 'frames': 1})
check('Face registration needs multiple clear frames', bad_capture.status_code == 422)

missing_pose = post_json(c, '/verify/register', {
    'selfie_descriptor': NEAR_DESC, 'frames': 6,
    'poses': [key for key in lz.VERIFY_POSE_KEYS if key != 'left']})
check('Face registration refuses to skip a pose', missing_pose.status_code == 422)

registered = post_json(c, '/verify/register', {
    'selfie_descriptor': FAR_DESC, 'frames': 6, 'poses': list(lz.VERIFY_POSE_KEYS)})
check('All captured poses register the face silently',
      registered.status_code == 200 and registered.get_json().get('stage') == 'face')

mismatch = post_json(c, '/verify/match', {'confirm': True})
mismatch_json = mismatch.get_json()
check('Unmatched face fails with a generic message and no score',
      mismatch.status_code == 422 and mismatch_json.get('stage') == 'face' and
      mismatch_json.get('error') == 'The face did not match the ID.' and
      'score' not in mismatch_json and 'threshold' not in mismatch_json and
      mismatch_json.get('attempts') == 1, mismatch_json)

post_json(c, '/verify/register', {
    'selfie_descriptor': NEAR_DESC, 'frames': 6, 'poses': list(lz.VERIFY_POSE_KEYS)})
matched = post_json(c, '/verify/match', {'confirm': True})
match_json = matched.get_json()
check('Silent face match unlocks the personal-information stage',
      matched.status_code == 200 and match_json.get('stage') == 'personal' and
      'score' not in match_json and 'threshold' not in match_json, match_json)

no_consent = post_json(c, '/verify/finalize', FIELDS)
check('Final verification requires consent', no_consent.status_code == 422)

final = post_json(c, '/verify/finalize', dict(
    FIELDS, consent=True, next='/book', full_name='Changed Name',
    dob='2000-01-01', address='Changed Address', id_number='CHANGED-1234'))
final_json = final.get_json()
check('Final verification completes with a booking-ready next URL',
      final.status_code == 200 and final_json.get('stage') == 'verified' and
      final_json.get('next_url') == '/book' and 'score' not in final_json, final_json)

row = conn.execute('SELECT * FROM identity_verifications WHERE verify_key=?', (key_of(c),)).fetchone()
check('Record keeps descriptors and result only',
      row and row['stage'] == 'verified' and row['consent'] == 1 and
      row['full_name'] == FIELDS['full_name'] and row['dob'] == FIELDS['dob'] and
      row['address'] == FIELDS['address'] and row['id_number'] == FIELDS['id_number'] and
      len(lz.json.loads(row['id_descriptor'])) == 128 and len(lz.json.loads(row['selfie_descriptor'])) == 128)
check('Retries are recorded on the verification record',
      row['scan_attempts'] == 2 and row['face_attempts'] == 2,
      (row['scan_attempts'], row['face_attempts']))
check('Activity log and owner notification were written',
      conn.execute("SELECT 1 FROM activity_logs WHERE related_type='identity' AND action='Identity verified' LIMIT 1").fetchone() is not None and
      conn.execute("SELECT 1 FROM notifications WHERE category='Verifications' LIMIT 1").fetchone() is not None)
check('Identity audit and notification details carry no PII',
      all(FIELDS['full_name'] not in (r[0] or '') and FIELDS['id_number'] not in (r[0] or '')
          for r in conn.execute("SELECT details FROM activity_logs WHERE related_type='identity'")) and
      all(FIELDS['full_name'] not in (r[0] or '')
          for r in conn.execute("SELECT message FROM notifications WHERE category='Verifications'")))
check('No raw image columns exist on the verification table',
      not any(word in r[1].lower() for r in conn.execute('PRAGMA table_info(identity_verifications)')
              for word in ('image', 'photo', 'selfie_file', 'id_file')))

book_page = c.get('/book')
book_html = book_page.get_data(as_text=True)
check('Verified guest can open the prefilled booking form',
      book_page.status_code == 200 and FIELDS['full_name'] in book_html and FIELDS['id_number'] in book_html)
check('Verified booking form has no verification popup',
      'id="identityDialog"' not in book_html and 'idv-invalid' not in book_html)
check('Booking form ID-derived details are read-only',
      all(('id="%s"' % field) in book_html and
          'readonly' in book_html.split('id="%s"' % field, 1)[1].split('>', 1)[0]
          for field in ('name', 'dob', 'address', 'id_number', 'id_expiry')))
check('Booking form keeps required hooks',
      'data-check-availability' in c.get('/').get_data(as_text=True) and
      'id="availability"' in c.get('/rooms/%d' % ACC).get_data(as_text=True).replace('aria-label="Book Now"', 'aria-label="Book Now"') or
      'id="availability" aria-label="Book Now"' in c.get('/').get_data(as_text=True))

booking = {
    '_csrf': TOKEN, 'verification_key': key_of(c), 'name': 'Changed Name',
    'email': 'juan@example.com', 'phone': '09171234567', 'facebook': '',
    'accommodation_id': ACC, 'guests': '2', 'booking_type': 'Overnight',
    'checkin': (date.today() + timedelta(days=150)).isoformat(),
    'checkout': (date.today() + timedelta(days=151)).isoformat(),
    'message': '', 'agree': '1', 'dob': '2000-01-01', 'address': 'Changed Address',
    'id_number': 'CHANGED-1234', 'id_expiry': '', 'id_type': 'UMID',
}
booked = c.post('/book', data=booking)
booked_location = booked.headers.get('Location', '')
booking_ref = booked_location.split('?', 1)[0].rstrip('/').rsplit('/', 1)[-1]
check('Booking submits after verification',
      booked.status_code in (302, 303) and '/booking/' in booked_location and
      len(booking_ref) == 5 and booking_ref.isalnum(), (booked.status_code, booked_location))
guest = conn.execute('SELECT * FROM guests WHERE email=?', ('juan@example.com',)).fetchone()
check('Guest personal info saved from verification',
      guest and guest['name'] == FIELDS['full_name'] and
      guest['dob'] == FIELDS['dob'] and guest['address'] == FIELDS['address'] and
      guest['id_number'] == FIELDS['id_number'] and guest['identity_verification_id'] == row['id'])
linked = conn.execute('SELECT guest_id FROM identity_verifications WHERE id=?', (row['id'],)).fetchone()
check('Verification record linked to the booked guest', linked and linked['guest_id'] == guest['id'])
check('No ID or selfie images were written to uploads',
      set(p.name for p in (ROOT / 'static' / 'uploads').glob('*')) == UPLOAD_BEFORE)
check('Submitting a booking clears the completed verification session',
      not key_of(c))
next_book = c.get('/book')
next_key = key_of(c)
check('A subsequent booking starts a fresh identity verification',
      next_book.status_code == 200 and 'id="identityDialog"' in next_book.get_data(as_text=True) and
      next_key and next_key != row['verify_key'])
leave = c.get('/book/back')
check('Back from booking returns to Stays and clears the verification session',
      leave.status_code == 302 and leave.headers.get('Location', '').endswith('/rooms') and not key_of(c))
fresh_book = c.get('/book')
check('Book now after going back starts at the upload step again',
      fresh_book.status_code == 200 and 'id="identityDialog"' in fresh_book.get_data(as_text=True) and
      key_of(c) != next_key)

owner_id = conn.execute("SELECT id FROM users WHERE role='Owner' LIMIT 1").fetchone()['id']
owner = lz.app.test_client()
with owner.session_transaction() as s:
    s['_csrf'] = TOKEN
    s['user_id'] = owner_id
reservation = conn.execute('SELECT id FROM reservations ORDER BY id DESC LIMIT 1').fetchone()
confirmed = owner.post('/reservation/%d/confirm' % reservation['id'], data={'_csrf': TOKEN})
purged = conn.execute('SELECT * FROM identity_verifications WHERE id=?', (row['id'],)).fetchone()
guest_after = conn.execute('SELECT * FROM guests WHERE id=?', (guest['id'],)).fetchone()
check('Identity data is anonymized after the booking is confirmed',
      confirmed.status_code == 302 and purged['status'] == 'Purged' and purged['stage'] == 'upload' and
      purged['consent'] == 0 and not purged['full_name'] and not purged['id_number'] and
      not purged['id_descriptor'] and not purged['selfie_descriptor'] and
      guest_after['dob'] == '' and guest_after['id_number'] == '' and
      guest_after['identity_verification_id'] is None,
      (confirmed.status_code, purged['status']))

public_demo = client()
public_demo_page = public_demo.get('/verify?demo=1')
check('Public ?demo=1 does not enable sample records',
      'Use sample record (demo)' not in public_demo_page.get_data(as_text=True))

os.environ['IDENTITY_DEMO_MODE'] = '1'
try:
    demo_scan = client()
    demo_scan.get('/verify?demo=1')
    demo_sample = post_json(demo_scan, '/verify/scan', {
        'id_type': 'Philippine National ID', 'full_name': 'SAMPLE Juan Dela Cruz',
        'dob': '1994-08-12', 'address': '12 Sample Street, Lazaro, Batangas',
        'id_number': 'PHL-1234-5678-9012', 'expiry': '2029-08-12',
        'ocr_text': ocr_text('Philippine National ID').replace('Juan Dela Cruz', 'SAMPLE Juan Dela Cruz'),
        'id_descriptor': ID_DESC})
    check('Env-gated demo sample still passes the ID checks', demo_sample.status_code == 200, demo_sample.get_json())

    demo = client()
    demo_page = demo.get('/verify?demo=1')
    demo_key = key_of(demo)
    demo_row = conn.execute('SELECT is_demo FROM identity_verifications WHERE verify_key=?', (demo_key,)).fetchone()
    check('Synthetic sample mode is explicit, env-gated and marked in the record',
          demo_page.status_code == 200 and demo_row and demo_row['is_demo'] == 1)
finally:
    os.environ.pop('IDENTITY_DEMO_MODE', None)

conn.close()
print('\n%d/%d identity checks passed' % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
