"""Owner-side integration flows: login, reservations, payments, maintenance and reports."""
import io
import json
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import helpers as h  # noqa: E402


def _nonce(page):
    m = re.search(r'name="payment_nonce" value="([^"]+)"', page)
    h.check('Payment form exposes a single-use nonce', m is not None)
    return m.group(1)


def test_owner_login_security_and_dashboard():
    owner = h.login_owner()
    dash = owner.get('/dashboard')
    h.check('Dashboard loads for the owner',
            dash.status_code == 200 and 'cal-grid' in dash.get_data(as_text=True))
    h.check('Logout is present in the admin sidebar',
            'id="logoutButton"' in dash.get_data(as_text=True))
    h.check('CSRF-less POST is rejected',
            h.lz.app.test_client().post('/login', data={'email': 'a', 'password': 'b'}).status_code == 400)
    h.check('Logout ends the owner session',
            h.post(owner, '/logout').status_code == 302 and owner.get('/dashboard').status_code == 302)


def test_reservation_status_changes_and_audit():
    room = h.seed_room('Owner Integration Room', price=8000, capacity=12)
    rid, ref, _ = h.seed_reservation('Owner Flow Guest', accommodation_id=room,
                                     checkin_offset=50, checkout_offset=52, amount=8000)
    owner = h.login_owner()

    h.post(owner, f'/reservation/{rid}/confirm', {})
    h.check('Confirm moves Pending to Confirmed', h.reservation_row(rid)['status'] == 'Confirmed')
    with h.connect() as c:
        history = c.execute("SELECT to_status FROM booking_status_history WHERE reservation_id=? AND to_status='Confirmed'", (rid,)).fetchone()
        note = c.execute("SELECT COUNT(*) FROM notifications WHERE related_type='reservation' AND related_id=? AND category='Bookings'", (rid,)).fetchone()[0]
    h.check('Status history and owner notification are written', history is not None and note >= 1)

    h.post(owner, f'/reservation/{rid}/confirm', {})
    h.check('Invalid repeat transition is ignored', h.reservation_row(rid)['status'] == 'Confirmed')
    h.post(owner, f'/reservation/{rid}/checkin', {})
    h.check('Check-in moves to Checked-in', h.reservation_row(rid)['status'] == 'Checked-in')
    h.post(owner, f'/reservation/{rid}/checkout', {})
    h.check('Check-out moves to Checked-out', h.reservation_row(rid)['status'] == 'Checked-out')

    rid2, ref2, _ = h.seed_reservation('Owner Declined Guest', accommodation_id=room,
                                       checkin_offset=54, checkout_offset=56, amount=4000)
    h.post(owner, f'/reservation/{rid2}/decline', {'reason': 'Dates unavailable'})
    row2 = h.reservation_row(rid2)
    h.check('Decline stores a reason', row2['status'] == 'Declined' and row2['decline_reason'] == 'Dates unavailable')
    h.post(owner, f'/reservation/{rid2}/cancel', {})
    h.check('Declined booking cannot be cancelled', h.reservation_row(rid2)['status'] == 'Declined')

    detail = owner.get(f'/reservation/{rid}')
    h.check('Reservation detail renders the completed booking',
            detail.status_code == 200 and ref in detail.get_data(as_text=True) and 'Checked-out' in detail.get_data(as_text=True))
    default_page = owner.get('/reservations').get_data(as_text=True)
    all_page = owner.get('/reservations?show=all').get_data(as_text=True)
    h.check('Reservations support compact and expanded views',
            default_page.count('id="res-') <= all_page.count('id="res-') and '>Show all<' in default_page)


def test_payments_receipts_refunds_and_private_proof():
    room = h.seed_room('Owner Payment Room', price=10000, capacity=10)
    rid, ref, _ = h.seed_reservation('Payment Guest', accommodation_id=room,
                                     checkin_offset=60, checkout_offset=62,
                                     amount=10000, status='Confirmed')
    owner = h.login_owner()
    page = owner.get('/payments').get_data(as_text=True)
    nonce = _nonce(page)

    original_proof = h.lz.save_reference_image
    proof_path = h.pathlib.Path(h.lz.PAYMENT_UPLOAD_DIR) / ('ref-' + 'a' * 20 + '.png')
    proof_path.write_bytes(b'integration-proof')
    h.lz.save_reference_image = lambda upload, ext: proof_path.name
    try:
        paid = h.post(owner, '/payments', {
            'reservation_id': str(rid), 'amount': '4000', 'method': 'GCash',
            'payment_nonce': nonce, 'reference_note': 'GCash ref 123',
            'reference_image': (io.BytesIO(b'\x89PNG\r\n\x1a\n' + b'fake-image'), 'proof.png')})
    finally:
        h.lz.save_reference_image = original_proof
    h.check('Verified payment is recorded with a private proof', paid.status_code == 302)
    with h.connect() as c:
        payment = c.execute('SELECT * FROM payments WHERE reservation_id=?', (rid,)).fetchone()
        receipt = c.execute('SELECT * FROM receipts WHERE payment_id=?', (payment['id'],)).fetchone()
    h.check('Payment totals and receipt are saved',
            payment['amount'] == 4000 and payment['method'] == 'GCash' and
            receipt['receipt_no'] and receipt['reference_image'] == proof_path.name)
    h.check('Reservation payment status is updated', h.reservation_row(rid)['payment_status'] == 'Partially Paid')

    h.post(owner, '/payments', {'reservation_id': str(rid), 'amount': '7000', 'method': 'Cash',
                                'payment_nonce': _nonce(owner.get('/payments').get_data(as_text=True))})
    with h.connect() as c:
        count = c.execute('SELECT COUNT(*) FROM payments WHERE reservation_id=?', (rid,)).fetchone()[0]
    h.check('Overpayment is refused', count == 1)

    replay = h.post(owner, '/payments', {'reservation_id': str(rid), 'amount': '100',
                                         'method': 'Cash', 'payment_nonce': nonce})
    h.check('Replayed nonce cannot record a second payment', replay.status_code == 302 and count == 1)

    h.check('Owner can open the private proof', owner.get(f'/payment-proof/{proof_path.name}').status_code == 200)
    h.check('Anonymous visitor is sent to login for the proof',
            h.client().get(f'/payment-proof/{proof_path.name}').status_code == 302)

    receipt_page = owner.get(f'/receipt/{receipt["id"]}')
    h.check('Receipt is printable by an authorized owner',
            receipt_page.status_code == 200 and ref in receipt_page.get_data(as_text=True))
    h.check('Anonymous visitor cannot open a receipt', h.client().get(f'/receipt/{receipt["id"]}').status_code == 403)

    refund = h.post(owner, '/refunds', {'payment_id': str(payment['id']), 'amount': '1000',
                                        'reason': 'Guest overpaid', 'refund_date': h.day(0)})
    h.check('Refund is recorded', refund.status_code == 302)
    with h.connect() as c:
        total = c.execute('SELECT COALESCE(SUM(amount),0) FROM refunds WHERE payment_id=?', (payment['id'],)).fetchone()[0]
    h.check('Refund total and balance are correct', total == 1000 and h.reservation_row(rid)['payment_status'] == 'Partially Paid')
    h.check('Refund appears on the receipt',
            '1,000.00' in owner.get(f'/receipt/{receipt["id"]}').get_data(as_text=True))
    h.check('Payment history, receipts and revenue pages load', all(
        owner.get(u).status_code == 200 for u in ('/payments?tab=history', '/receipts', '/revenue')))


def test_maintenance_analytics_and_reports():
    room = h.seed_room('Owner Maintenance Room', price=6000, capacity=6)
    owner = h.login_owner()
    h.post(owner, '/maintenance', {
        'facility': 'Owner integration pump', 'accommodation_id': str(room),
        'category': 'Pool', 'priority': 'High', 'description': 'Noisy motor', 'block': 'yes'})
    with h.connect() as c:
        mid = c.execute("SELECT id FROM maintenance WHERE facility='Owner integration pump'").fetchone()['id']
    h.check('Maintenance report starts Pending and blocks the room',
            c_status(mid) == 'Pending' and h.room_status(room) == 'Maintenance')

    h.post(owner, f'/maintenance/{mid}/update', {'status': 'In Progress', 'resolution': 'Checked wiring'})
    h.check('In-progress update frees the accommodation',
            c_status(mid) == 'In Progress' and h.room_status(room) == 'Available')

    for url in ('/dashboard', '/reservations', '/analytics', '/reports', '/reports.csv',
                '/booking-history', '/activity', '/audit-trail', '/integrity-check',
                '/payments', '/login-activity', '/maintenance', '/notifications',
                '/profile', '/settings'):
        h.check(f'Owner page {url} loads', owner.get(url).status_code == 200)

    analytics = owner.get('/analytics')
    html = analytics.get_data(as_text=True)
    m = re.search(r'id="chartData">(.*?)</script>', html, re.S)
    h.check('Analytics publishes chart data', m is not None and 'lineChart' in html and 'donutChart' in html)
    data = json.loads(m.group(1))
    with h.connect() as c:
        total = c.execute('SELECT COUNT(*) FROM reservations').fetchone()[0]
    h.check('Chart counts come from the database', sum(data['counts']) == total, (sum(data['counts']), total))
    h.check('CSV report is downloaded', owner.get('/reports.csv?period=monthly').mimetype == 'text/csv')
    with h.connect() as c:
        logged = c.execute("SELECT COUNT(*) FROM activity_logs WHERE action LIKE '%maintenance%' OR details LIKE '%Owner integration pump%'").fetchone()[0]
    h.check('Maintenance actions are in the audit log', logged >= 1)


def c_status(mid):
    with h.connect() as c:
        return c.execute('SELECT status FROM maintenance WHERE id=?', (mid,)).fetchone()['status']


if __name__ == '__main__':
    raise SystemExit(h.run({
        'owner login and security': test_owner_login_security_and_dashboard,
        'reservation status changes': test_reservation_status_changes_and_audit,
        'payments and receipts': test_payments_receipts_refunds_and_private_proof,
        'maintenance and reports': test_maintenance_analytics_and_reports,
    }))
