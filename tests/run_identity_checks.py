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
os.environ['LAZARO_AUTO_BACKUP'] = '0'
os.environ['LAZARO_SAFE_BACKUP_DIR'] = os.path.join(os.path.dirname(os.path.abspath(os.environ['LAZARO_DB'])), 'test-safe-backups')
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
    'id_number': 'P12345678',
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
        'ID NUMBER: ' + FIELDS['id_number'],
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
check('Wizard loads local jsQR decoder for browsers without BarcodeDetector',
      '/static/vendor/jsqr/jsQR.js' in page and
      (ROOT / 'static' / 'vendor' / 'jsqr' / 'jsQR.js').is_file() and
      'Apache License' in (ROOT / 'static' / 'vendor' / 'jsqr' / 'LICENSE').read_text(encoding='utf-8'))
check('Wizard states OCR/similarity limitation and privacy notice',
      'does not prove' in page and 'Recognized ID text is sent securely' in page and
      'No raw image is uploaded or stored' in page)
check('Extracted fields are editable and passport address guidance is present',
      all(('id="%s"' % field) in page and 'readonly' not in page.split('id="%s"' % field, 1)[1].split('>', 1)[0]
          for field in ('scanName', 'scanDob', 'scanAddress', 'scanId', 'pfName', 'pfDob', 'pfAddress', 'pfId')) and
      'id="scanRetryBtn"' in page and 'id="detectedIdType"' in page and
      'Passport does not include address' in page)
identity_js = (ROOT / 'static' / 'identity.js').read_text(encoding='utf-8')
check('OCR failures are surfaced and rejected worker promises can retry',
      'No readable ID text was detected and no PhilSys QR data was decoded.' in identity_js and
      'return { parsed: {}, ocr_text: \'\'' not in identity_js and
      'ocrWorkerPromise = null;' in identity_js and
      'function ocrCanvas(img, enhance)' in identity_js and
      "modes = ['6', '11']" in identity_js and
      'd.problems || []' in identity_js and
      'function detectIDType(text)' in identity_js and
      'function readQRCode(image)' in identity_js)
check('ID scanner uses adaptive orientation and face-relative PCN selection',
      'var portrait = img.height > img.width * 1.08;' in identity_js and
      'function selectPhilSysNumber(ocr, face, sourceWidth, sourceHeight)' in identity_js and
      'function mapOcrRect(rect, ocr, sourceWidth, sourceHeight)' in identity_js and
      'id_number_hint' in identity_js)
check('QR reader is in scan scope and returns null for unsupported/no-code browsers',
      'function readQRCode(image)' in identity_js and
      identity_js.index('function checkIdImage(obj)') <
      identity_js.index('function readQRCode(image)') <
      identity_js.index('function scan()') and
      'function readQRCode(image)' not in identity_js[
          identity_js.index('function checkIdImage(obj)'):identity_js.index('function readQRCode(image)')] and
      'function detectWithJsQR(index)' in identity_js and
      'if (typeof window.jsQR !== \'function\') return Promise.resolve(null);' in identity_js and
      'if (index >= angles.length) return Promise.resolve(null);' in identity_js and
      'return result || detectWithJsQR(0);' in identity_js and
      'var ocr = parts[0], qrText = parts[1] || \'\'' in identity_js)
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
check('Unverified booking shows identity check as the current step',
      'class="bp-current">Identity check</span>' in gate_html and
      'Identity check <b>✓</b>' not in gate_html)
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

# A detectable document overrides a mistaken dropdown choice.
bad_c = client()
bad_c.get('/verify')
wrong_type = post_json(bad_c, '/verify/scan', dict(FIELDS, id_type="Driver's License",
                                                   ocr_text=ocr_text('Passport'), id_descriptor=ID_DESC))
check('Document type is auto-detected instead of trusting the dropdown',
      wrong_type.status_code == 200 and
      wrong_type.get_json().get('fields', {}).get('id_type') == 'Passport', wrong_type.get_json())

expired_c = client()
expired_c.get('/verify')
expired = post_json(expired_c, '/verify/scan', dict(FIELDS, id_type='Passport', expiry='2020-01-01',
                                                ocr_text=ocr_text().replace('2029-08-12', '2020-01-01'),
                                                id_descriptor=ID_DESC))
check('Expired ID is rejected', expired.status_code == 422 and
      'an unexpired ID' in expired.get_json().get('missing', []), expired.get_json())

number_c = client()
number_c.get('/verify')
bad_number = post_json(number_c, '/verify/scan', dict(FIELDS, id_type='Passport', id_number='!!!',
                                                   ocr_text=ocr_text().replace('P12345678', '!!!'),
                                                   id_descriptor=ID_DESC))
check('Unreadable or malformed ID number is rejected', bad_number.status_code == 422 and
      'a readable ID number' in bad_number.get_json().get('missing', []), bad_number.get_json())

specimen_c = client()
specimen_c.get('/verify')
specimen = post_json(specimen_c, '/verify/scan', dict(FIELDS, full_name='SPECIMEN Juan Dela Cruz',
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
      scan_json.get('fields', {}).get('full_name') == FIELDS['full_name'].upper() and
      scan_json.get('fields', {}).get('id_number') == FIELDS['id_number'], scan_json)

edit_client = client()
edit_client.get('/verify')
edit_scan = post_json(edit_client, '/verify/scan', {
    'id_type': 'Passport', 'ocr_text': ocr_text(), 'id_descriptor': ID_DESC})
edit_result = post_json(edit_client, '/verify/update-fields', {
    'full_name': 'MARIA Ñ CRUZ', 'dob': '1992-06-14',
    'address': '12 PINE STREET, BATANGAS', 'id_number': 'P12345678',
    'expiry': '2030-06-14'})
check('Guest corrections are validated and saved before face verification',
      edit_scan.status_code == 200 and edit_result.status_code == 200 and
      edit_result.get_json().get('fields', {}).get('full_name') == 'MARIA Ñ CRUZ' and
      edit_result.get_json().get('fields', {}).get('id_number') == 'P12345678',
      edit_result.get_json())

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
national_ocr = '\n'.join([
    'PHILIPPINE NATIONAL ID',
    '4521-8730-1946-2075 APELYIDO/LAST NAME', 'TEST',
    'MGA PANGALAN/GIVEN NAMES', 'ALEX',
    'GITNANG APELYIDO:MIDDLE NAME', 'RIVERA',
    'PETSA NG KAPANGANAKAN/DATE OF BIRTH', 'June 14, 1992',
    'DIGITAL ID NUMBER', 'DEA&007',
    'TIRAHAN/ADORESS', 'UNIT 4, TEST STREET, BATANGAS, PHILIPPINES',
])
national_fields = lz.parse_identity_ocr(national_ocr)
check('OCR parser extracts an unlabelled 16-digit PhilSys number and split name',
      national_fields['full_name'] == 'ALEX RIVERA TEST' and
      national_fields['dob'] == '1992-06-14' and
      national_fields['id_number'] == '4521-8730-1946-2075', national_fields)
philsys_columns = lz.parse_identity_ocr('\n'.join([
    'REPUBLIC OF THE PHILIPPINES',
    'PHILIPPINE NATIONAL ID',
    '4521-8730-1946-2075',
    'APELYIDO / LAST NAME', 'RIVERA',
    'MGA PANGALAN / GIVEN NAMES', 'ALEXANDRA MARIE',
    'GITNANG APELYIDO / MIDDLE NAME', 'SANTOS',
    'PETSA NG KAPANGANAKAN / DATE OF BIRTH', 'June 14, 1992',
    'TIRAHAN / ADDRESS',
    'DIGITAL ID NUMBER',
    '12 PINE STREET, BATANGAS CITY, PHILIPPINES',
    'DEA8007',
]), 'Philippine National ID')
check('PhilSys parser follows bilingual name labels and recovers address across OCR columns',
      philsys_columns == {
          'full_name': 'ALEXANDRA MARIE SANTOS RIVERA',
          'dob': '1992-06-14',
          'address': '12 PINE STREET, BATANGAS CITY, PHILIPPINES',
          'id_number': '4521-8730-1946-2075',
          'expiry': '',
      }, philsys_columns)
philsys_inline = lz.parse_identity_ocr('\n'.join([
    'PHILIPPINE NATIONAL ID',
    '4521-8730-1946-2075',
    'APELYIDO / LAST NAME RIVERA',
    'MGA PANGALAN / GIVEN NAMES ALEXANDRA MARIE',
    'GITNANG APELYIDO / MIDDLE NAME SANTOS',
    'PETSA NG KAPANGANAKAN / DATE OF BIRTH June 14, 1992',
    'TIRAHAN / ADDRESS 12 PINE STREET, BATANGAS CITY, PHILIPPINES',
    'DIGITAL ID NUMBER DEA8007',
]), 'Philippine National ID')
check('PhilSys parser reads inline bilingual fields without merging adjacent labels',
      philsys_inline == philsys_columns, philsys_inline)
check('OCR parser discards a common OCR typo in the address label',
      national_fields['address'] == 'UNIT 4, TEST STREET, BATANGAS, PHILIPPINES',
      national_fields)
pcn_fields = lz.parse_identity_ocr('PHILSYS CARD NUMBER: 4521-8730-1946-2075')
check('OCR parser recognizes PhilSys Card Number labels',
      pcn_fields['id_number'] == '4521-8730-1946-2075', pcn_fields)
ambiguous_national = '\n'.join([
    'PHILIPPINE NATIONAL ID',
    '4521-8730-1946-2075',
    '9876-5432-1098-7654',
    'PCN: 9876-5432-1098-7654',
    'APELYIDO / LAST NAME', 'RIVERA',
    'MGA PANGALAN / GIVEN NAMES', 'ALEXANDRA MARIE',
    'GITNANG APELYIDO / MIDDLE NAME', 'SANTOS',
    'PETSA NG KAPANGANAKAN / DATE OF BIRTH', 'June 14, 1992',
    'TIRAHAN / ADDRESS', '12 PINE STREET, BATANGAS CITY, PHILIPPINES',
])
ambiguous_fields = lz.parse_identity_ocr(ambiguous_national)
check('PhilSys parser prefers the labelled PCN over another 16-digit number',
      ambiguous_fields['id_number'] == '9876-5432-1098-7654', ambiguous_fields)
unlabelled_ambiguous = '\n'.join([
    'PHILIPPINE NATIONAL ID',
    '4521-8730-1946-2075',
    '9876-5432-1098-7654',
    'APELYIDO / LAST NAME', 'RIVERA',
    'MGA PANGALAN / GIVEN NAMES', 'ALEXANDRA MARIE',
    'GITNANG APELYIDO / MIDDLE NAME', 'SANTOS',
    'PETSA NG KAPANGANAKAN / DATE OF BIRTH', 'June 14, 1992',
    'TIRAHAN / ADDRESS', '12 PINE STREET, BATANGAS CITY, PHILIPPINES',
])
check('PhilSys parser does not guess between two unlabelled 16-digit numbers',
      lz.parse_identity_ocr(unlabelled_ambiguous)['id_number'] == '',
      lz.parse_identity_ocr(unlabelled_ambiguous))
hint_client = client()
hint_client.get('/verify')
hint_scan = post_json(hint_client, '/verify/scan', {
    'id_type': 'Philippine National ID',
    'ocr_text': unlabelled_ambiguous,
    'id_number_hint': '9876-5432-1098-7654',
    'id_descriptor': ID_DESC,
})
check('Face-relative PCN hint resolves ambiguous visible numbers',
      hint_scan.status_code == 200 and
      hint_scan.get_json().get('fields', {}).get('id_number') == '9876-5432-1098-7654',
      hint_scan.get_json())
hidden_hint_client = client()
hidden_hint_client.get('/verify')
hidden_hint_scan = post_json(hidden_hint_client, '/verify/scan', {
    'id_type': 'Philippine National ID',
    'ocr_text': unlabelled_ambiguous,
    'id_number_hint': '1111-2222-3333-4444',
    'id_descriptor': ID_DESC,
})
check('PCN hint is rejected when the digits are not visible in the OCR text',
      hidden_hint_scan.status_code == 422 and
      'a readable id number' in hidden_hint_scan.get_json().get('missing', []),
      hidden_hint_scan.get_json())
driver_fields = lz.parse_identity_ocr('\n'.join([
    "DRIVER'S LICENSE",
    '4521-8730-1946-2075',
    'LAST NAME: RIVERA',
    'FIRST NAME: ALEXANDRA',
    'MIDDLE NAME: SANTOS',
    'DATE OF BIRTH: 1992-06-14',
    'ADDRESS: 12 PINE STREET, BATANGAS CITY',
    'LICENSE NO.: N12-34-567890',
    'VALID UNTIL: 2030-06-14',
]), "Driver's License")
check('Driver license fields keep their own labeled ID number',
      driver_fields == {
          'full_name': 'ALEXANDRA SANTOS RIVERA',
          'dob': '1992-06-14',
          'address': '12 PINE STREET, BATANGAS CITY',
          'id_number': 'N12-34-567890',
          'expiry': '2030-06-14',
      }, driver_fields)
dot_number = lz.parse_identity_ocr(
    'PHILIPPINE NATIONAL ID\n4521.8730-1946.2075')
check('OCR parser recovers a grouped PhilSys number when hyphens look like dots',
      dot_number['id_number'] == '4521-8730-1946-2075', dot_number)
check('Format-valid PhilSys number does not require an adjacent printed label',
      'a readable id number' not in lz.identity_ocr_problems(
          national_ocr, 'Philippine National ID', national_fields['id_number']))
national_client = client()
national_client.get('/verify')
national_scan = post_json(national_client, '/verify/scan', {
    'id_type': 'Philippine National ID',
    'ocr_text': national_ocr,
    'id_descriptor': ID_DESC,
})
check('Scan accepts a format-valid unlabelled PhilSys number',
      national_scan.status_code == 200 and
      national_scan.get_json().get('fields', {}).get('full_name') == 'ALEX RIVERA TEST' and
      national_scan.get_json().get('fields', {}).get('dob') == '1992-06-14' and
      national_scan.get_json().get('fields', {}).get('address') ==
          'UNIT 4, TEST STREET, BATANGAS, PHILIPPINES' and
      national_scan.get_json().get('fields', {}).get('id_number') == '4521-8730-1946-2075',
      national_scan.get_json())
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
check('ID type detection recognizes Philippine Passport MRZ',
      lz.detect_identity_type('P<PHLDELA<CRUZ<<JUAN<MARIA<<<<<<<<<<<<<<<<<<<<<<<<\n'
                              'A123456780PHL9001011M3001019<<<<<<<<<<<<<<<<<<') == 'Passport')
check('Passport MRZ date century resolution keeps DOB in the past',
      lz.parse_mrz_date('261231') == '1926-12-31' and
      lz.parse_mrz_date('300101', expiry=True) == '2030-01-01' and
      lz.parse_mrz_date('160101', expiry=True) == '2016-01-01')
check('PhilSys cues take precedence over the shared Republic of the Philippines header',
      lz.detect_identity_type(
          'REPUBLIKA NG PILIPINAS\nPHILIPPINE NATIONA\nAPELYIDO/LAST NAME\n'
          'DIGITAL ID NUMBER\nTIRAHAN/ADDRESS') == 'Philippine National ID')

umid_fields = lz.parse_identity_ocr('\n'.join([
    'UNIFIED MULTI-PURPOSE ID', 'SURNAME', 'DELA CRUZ',
    'GIVEN NAME', 'JUAN', 'MIDDLE NAME', 'SANTOS',
    'DATE OF BIRTH', '1990/01/02', 'ADDRESS', '12 PINE STREET, BATANGAS',
    'CRN', '1234-1234567-8',
]))
check('UMID extraction reads split names, date, address and grouped CRN',
      umid_fields == {
          'full_name': 'JUAN SANTOS DELA CRUZ', 'dob': '1990-01-02',
          'address': '12 PINE STREET, BATANGAS', 'id_number': '1234-1234567-8',
          'expiry': '',
      }, umid_fields)
driver_header_fields = lz.parse_identity_ocr('\n'.join([
    'LAND TRANSPORTATION OFFICE', "DRIVER'S LICENSE", 'DELA CRUZ, JUAN MARIA',
    'DATE OF BIRTH', '1990/01/02', 'ADDRESS', '12 PINE STREET, BATANGAS',
    'LICENSE NO.', 'N12-34-567890', 'EXPIRATION DATE', '2030/01/02',
]), "Driver's License")
check('Driver license header name and type-specific number are parsed',
      driver_header_fields == {
          'full_name': 'JUAN MARIA DELA CRUZ', 'dob': '1990-01-02',
          'address': '12 PINE STREET, BATANGAS', 'id_number': 'N12-34-567890',
          'expiry': '2030-01-02',
      }, driver_header_fields)
qr_fields = lz.parse_identity_ocr('', '', '{"pcn":"4521873019462075","firstName":"ALEX",'
                                   '"middleName":"MARIE","lastName":"RIVERA",'
                                   '"birthDate":"1992-06-14",'
                                   '"address":"12 PINE STREET, BATANGAS"}')
check('PhilSys QR JSON fields are used when text extraction is unavailable',
      lz.detect_identity_type('{"pcn":"4521873019462075","firstName":"ALEX",'
                              '"lastName":"RIVERA","birthDate":"1992-06-14"}') ==
      'Philippine National ID' and qr_fields == {
          'full_name': 'ALEX MARIE RIVERA', 'dob': '1992-06-14',
          'address': '12 PINE STREET, BATANGAS', 'id_number': '4521-8730-1946-2075',
          'expiry': '',
      }, qr_fields)
qr_client = client()
qr_client.get('/verify')
qr_scan = post_json(qr_client, '/verify/scan', {
    'id_type': 'Passport', 'ocr_text': '', 'qr_text':
    '{"pcn":"4521873019462075","firstName":"ALEX","middleName":"MARIE",'
    '"lastName":"RIVERA","birthDate":"1992-06-14","address":"12 PINE STREET, BATANGAS"}',
    'id_descriptor': ID_DESC})
check('PhilSys QR data can classify and scan without OCR text',
      qr_scan.status_code == 200 and
      qr_scan.get_json().get('fields', {}).get('id_type') == 'Philippine National ID' and
      qr_scan.get_json().get('fields', {}).get('id_number') == '4521-8730-1946-2075',
      qr_scan.get_json())
check('ID number validation is strict per document type',
      not lz.identity_field_problems({
          'id_type': 'Philippine National ID', 'full_name': 'ALEX RIVERA',
          'dob': '1992-06-14', 'address': '12 PINE STREET', 'id_number': '4521-8730-1946-2075'
      }) and 'a readable ID number' in lz.identity_field_problems({
          'id_type': 'Philippine National ID', 'full_name': 'ALEX RIVERA',
          'dob': '1992-06-14', 'address': '12 PINE STREET', 'id_number': 'AB1234567'
      }))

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
    dob='2000-01-01', address='Changed Address', id_number='P87654321'))
final_json = final.get_json()
check('Final verification completes with a booking-ready next URL',
      final.status_code == 200 and final_json.get('stage') == 'verified' and
      final_json.get('next_url') == '/book' and 'score' not in final_json, final_json)

row = conn.execute('SELECT * FROM identity_verifications WHERE verify_key=?', (key_of(c),)).fetchone()
check('Record keeps descriptors and result only',
      row and row['stage'] == 'verified' and row['consent'] == 1 and
      row['full_name'] == 'CHANGED NAME' and row['dob'] == '2000-01-01' and
      row['address'] == 'Changed Address' and row['id_number'] == 'P87654321' and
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
      book_page.status_code == 200 and 'CHANGED NAME' in book_html and 'P87654321' in book_html)
check('Verified booking progress marks identity check complete',
      'class="bp-done">Identity check <b>✓</b>' in book_html)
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
      __import__('re').fullmatch(r'LZR-\d{5,}', booking_ref) is not None, (booked.status_code, booked_location))
guest = conn.execute('SELECT * FROM guests WHERE email=?', ('juan@example.com',)).fetchone()
check('Guest personal info saved from verification',
      guest and guest['name'] == 'CHANGED NAME' and
      guest['dob'] == '2000-01-01' and guest['address'] == 'Changed Address' and
      guest['id_number'] == 'P87654321' and guest['identity_verification_id'] == row['id'])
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
        'id_number': '1234-5678-9012-3456', 'expiry': '2029-08-12',
        'ocr_text': '\n'.join(['PHILIPPINE NATIONAL ID',
                               'FULL NAME: SAMPLE Juan Dela Cruz',
                               'DATE OF BIRTH: 1994-08-12',
                               'ADDRESS: 12 Sample Street, Lazaro, Batangas',
                               'PCN: 1234-5678-9012-3456']),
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
