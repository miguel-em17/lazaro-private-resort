"""Guest-side integration flows: browse, quote, verify, book and track.

Runs standalone with ``python tests/test_guest_flows.py`` and is also collected
by pytest (tests are plain ``test_*`` functions with no fixtures).
"""
import os
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import helpers as h  # noqa: E402


def test_guest_pages_and_availability():
    room = h.seed_room('GF Integration Villa', price=3000, capacity=6)
    closed = h.seed_room('GF Closed Cottage', price=1500, capacity=4, status='Maintenance')
    g = h.client()

    h.check('Guest pages load', all(g.get(u).status_code == 200 for u in (
        '/', '/rooms', f'/rooms/{room}', '/track', '/login')))
    h.check('Health probe is public', g.get('/healthz').get_json().get('ok') is True)

    day_api = g.get(f'/api/day?date={h.day(30)}')
    h.check('Day API lists active rooms',
            day_api.status_code == 200 and
            any(i['id'] == room for i in day_api.get_json()['items']))

    quote = g.get(f'/api/availability?accommodation_id={room}&booking_type=Overnight'
                  f'&checkin={h.day(30)}&checkout={h.day(32)}&guests=4').get_json()
    h.check('Availability quote is open and correctly priced',
            quote.get('state') == 'open' and quote.get('available') is True and
            quote.get('total') == '₱6,000.00', quote)

    over = g.get(f'/api/availability?accommodation_id={room}&checkin={h.day(30)}'
                 f'&checkout={h.day(32)}&guests=9').get_json()
    h.check('Availability API enforces capacity',
            over.get('state') == 'capacity' and over.get('available') is False, over)
    past = g.get(f'/api/availability?accommodation_id={room}&checkin={h.day(-2)}'
                 f'&checkout={h.day(-1)}&guests=2').get_json()
    h.check('Past dates are rejected by the quote API',
            past.get('state') == 'invalid' and past.get('available') is False, past)
    broken = g.get(f'/api/availability?accommodation_id={closed}&checkin={h.day(30)}'
                   f'&checkout={h.day(32)}&guests=2').get_json()
    h.check('Maintenance rooms are quoted as unavailable',
            broken.get('state') == 'unavailable' and broken.get('available') is False, broken)

    rooms_page = g.get('/rooms?q=Integration')
    h.check('Room search returns matching custom rooms',
            rooms_page.status_code == 200 and 'GF Integration Villa' in rooms_page.get_data(as_text=True))


def test_identity_verification_stages():
    g = h.client()
    page = g.get('/verify').get_data(as_text=True)
    h.check('Verification popup has no stepper, Not now button or manual-review claim',
            'Not now' not in page and 'Limitation' not in page and
            'OCR and face matching run locally in your browser' in page and
            'no raw ID or selfie image is uploaded or stored' in page)
    with g.session_transaction() as s:
        key, vid = s['verify_key'], s['verify_id']

    descriptor = [0.0] * 128
    ocr = ('Philippine National ID / PhilSys. Full Name: Maria Santos. '
           'Date of Birth: 12 May 1990. Address: 12 Rizal Street, Batangas. '
           'ID Number: PHL1234567890.')
    scan = h.post(g, '/verify/scan', json_body={
        'verify_key': key, 'id_type': 'Philippine National ID',
        'full_name': 'Maria Santos', 'dob': '1990-05-12',
        'address': '12 Rizal Street, Batangas', 'id_number': 'PHL1234567890',
        'expiry': '2029-05-12', 'ocr_text': ocr, 'id_descriptor': descriptor})
    h.check('ID scan accepts readable fields', scan.status_code == 200 and scan.get_json()['stage'] == 'scan', scan.get_json())

    with h.connect() as c:
        row = dict(c.execute('SELECT * FROM identity_verifications WHERE id=?', (vid,)).fetchone())
    h.check('Only extracted fields and descriptors are stored; no OCR text column exists',
            row['full_name'] == 'Maria Santos' and row['dob'] == '1990-05-12' and
            'ocr_text' not in row and row['id_descriptor'] != '' and
            not any(str(row[k]).startswith('data:image') for k in row))

    early = h.client()
    early.get('/verify')
    with early.session_transaction() as s:
        early_key = s['verify_key']
    blocked = h.post(early, '/verify/match', json_body={'verify_key': early_key})
    h.check('Verification stages cannot be skipped', blocked.status_code == 409, blocked.status_code)

    register = h.post(g, '/verify/register', json_body={
        'verify_key': key, 'frames': 5, 'poses': list(h.lz.VERIFY_POSE_KEYS),
        'selfie_descriptor': descriptor})
    h.check('Face registration records every required pose',
            register.status_code == 200 and register.get_json()['stage'] == 'face', register.get_json())

    match = h.post(g, '/verify/match', json_body={'verify_key': key, 'selfie_descriptor': descriptor})
    h.check('Matching descriptor advances to personal review',
            match.status_code == 200 and match.get_json()['stage'] == 'personal', match.get_json())

    no_consent = h.post(g, '/verify/finalize', json_body={'verify_key': key, 'consent': False})
    h.check('Final verification requires consent', no_consent.status_code == 422, no_consent.status_code)
    done = h.post(g, '/verify/finalize', json_body={
        'verify_key': key, 'consent': True, 'next': '/book',
        'full_name': 'Maria Santos', 'dob': '1990-05-12',
        'address': '12 Rizal Street, Batangas', 'id_number': 'PHL1234567890',
        'expiry': '2029-05-12', 'id_type': 'Philippine National ID'})
    h.check('Consented verification completes',
            done.status_code == 200 and done.get_json()['stage'] == 'verified', done.get_json())

    with h.connect() as c:
        final = c.execute('SELECT status,stage,consent FROM identity_verifications WHERE id=?', (vid,)).fetchone()
    h.check('Verification is server-stamped as verified + consented',
            tuple(final) == ('Verified', 'verified', 1), tuple(final))

    book_page = g.get('/book').get_data(as_text=True)
    h.check('Verified guest sees the booking form with prefilled identity',
            'Maria Santos' in book_page and 'id="bookingForm"' in book_page and
            'id="identityDialog"' not in book_page)


def test_booking_gate_tracking_and_identity_purge():
    room = h.seed_room('GF Booking Villa', price=5000, capacity=10)
    g, vid, email, phone = h.verified_guest(name='Maria Santos', phone='09181234567')
    form = {
        'name': 'Maria Santos', 'email': email, 'phone': phone, 'facebook': '',
        'booking_type': 'Overnight', 'accommodation_id': str(room),
        'checkin': h.day(35), 'checkout': h.day(37), 'guests': '4',
        'message': 'Near the pool', 'agree': '1',
    }

    unverified = h.client()
    blocked = h.post(unverified, '/book', form)
    h.check('Unverified guests cannot submit a booking',
            blocked.status_code == 403 and 'Identity verification is required' in blocked.get_data(as_text=True))

    r = h.post(g, '/book', form)
    h.check('Verified booking redirects to confirmation', r.status_code == 302 and '/booking/' in r.headers['Location'], r.status_code)
    m = re.search(r'/booking/([A-Z2-9]{5})', r.headers.get('Location', ''))
    h.check('Booking reference is five characters', m is not None, r.headers.get('Location'))
    ref = m.group(1)
    page = g.get(r.headers['Location']).get_data(as_text=True)
    h.check('Confirmation shows the reference and Pending status', ref in page and 'Pending' in page and 'Maria Santos' in page)

    with h.connect() as c:
        row = c.execute('SELECT * FROM reservations WHERE reference=?', (ref,)).fetchone()
        linked = c.execute('SELECT guest_id FROM identity_verifications WHERE id=?', (vid,)).fetchone()
    h.check('Booking is priced at 2 nights x ₱5,000', row['amount'] == 10000.0 and row['status'] == 'Pending', row['amount'])
    h.check('Verification is linked to the guest record', linked['guest_id'] == row['guest_id'])
    h.check('Booking email is captured without network delivery', h.mail_contains(ref) and h.mail_contains('Pay through:'))

    dup = h.post(g, '/book', form)
    h.check('Duplicate active request is blocked', dup.status_code in (409, 422), dup.status_code)

    outsider = h.client()
    wrong = h.post(outsider, '/track', {'ref': ref, 'contact': '09999999999'})
    h.check('Wrong contact cannot reveal a booking',
            wrong.status_code == 200 and 'Maria Santos' not in wrong.get_data(as_text=True))
    right = h.post(outsider, '/track', {'ref': ref, 'contact': email})
    h.check('Reference + email unlocks the booking', right.status_code == 302 and ref in right.headers['Location'])
    h.check('Booking page is private until tracked', h.client().get(f'/booking/{ref}').status_code == 302)

    owner = h.login_owner()
    rid = row['id']
    h.post(owner, f'/reservation/{rid}/confirm', {})
    h.check('Owner confirmation moves the booking to Confirmed', h.reservation_row(rid)['status'] == 'Confirmed')
    with h.connect() as c:
        v = c.execute('SELECT * FROM identity_verifications WHERE id=?', (vid,)).fetchone()
        guest = c.execute('SELECT * FROM guests WHERE id=?', (row['guest_id'],)).fetchone()
    h.check('Identity PII is anonymized after confirmation',
            v['status'] == 'Purged' and not v['full_name'] and not v['id_descriptor'] and
            not guest['id_number'] and not guest['dob'] and guest['email'] == email)

    h.post(owner, f'/reservation/{rid}/note', {'internal_note': 'integration note'})
    h.check('Owner note is saved on the reservation', h.reservation_row(rid)['internal_note'] == 'integration note')


def test_demo_mode_is_private():
    guest = h.client()
    guest.get('/verify?demo=1')
    with guest.session_transaction() as s:
        guest_vid = s['verify_id']
    with h.connect() as c:
        demo_flag = c.execute('SELECT is_demo FROM identity_verifications WHERE id=?', (guest_vid,)).fetchone()['is_demo']
    h.check('Public ?demo=1 does not enable sample records', demo_flag == 0)

    owner = h.login_owner()
    owner.get('/verify?demo=1')
    with owner.session_transaction() as s:
        owner_vid = s['verify_id']
    with h.connect() as c:
        demo_flag = c.execute('SELECT is_demo FROM identity_verifications WHERE id=?', (owner_vid,)).fetchone()['is_demo']
    h.check('Owners can opt into demo sample records', demo_flag == 1)

    os.environ['IDENTITY_DEMO_MODE'] = '1'
    try:
        env_guest = h.client()
        env_guest.get('/verify')
        with env_guest.session_transaction() as s:
            env_vid = s['verify_id']
        with h.connect() as c:
            demo_flag = c.execute('SELECT is_demo FROM identity_verifications WHERE id=?', (env_vid,)).fetchone()['is_demo']
        h.check('Explicit env flag enables demo mode', demo_flag == 1)
    finally:
        os.environ['IDENTITY_DEMO_MODE'] = '0'


if __name__ == '__main__':
    raise SystemExit(h.run({
        'guest pages and availability': test_guest_pages_and_availability,
        'identity verification stages': test_identity_verification_stages,
        'booking gate, tracking and purge': test_booking_gate_tracking_and_identity_purge,
        'demo mode privacy': test_demo_mode_is_private,
    }))
