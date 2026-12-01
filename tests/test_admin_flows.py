"""Admin-side integration flows: accommodations, staff, inventory, audit and settings."""
import io
import os
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import helpers as h  # noqa: E402


def test_accommodation_create_edit_delete_restore():
    owner = h.login_owner()
    name = 'Admin Integration Villa ' + h.ref5()
    created = h.post(owner, '/admin/accommodations', {
        'name': name, 'kind': 'Villa', 'description': 'Integration fixture',
        'price': '4500', 'price_unit': 'per night', 'capacity': '9',
        'amenities': 'Wifi, Pool', 'status': 'Available', 'active': '1'})
    h.check('Accommodation is created', created.status_code == 302)
    with h.connect() as c:
        aid = c.execute('SELECT id FROM accommodations WHERE name=?', (name,)).fetchone()['id']
    h.check('New accommodation is active in the database', h.room_status(aid) == 'Available')

    guest = h.client()
    h.check('New accommodation appears for guests',
            name in guest.get('/rooms').get_data(as_text=True))

    rid, ref, _ = h.seed_reservation('Admin Room Guest', accommodation_id=aid,
                                     checkin_offset=70, checkout_offset=72, amount=9000)
    h.post(owner, '/admin/accommodations', {
        'id': str(aid), 'name': name, 'kind': 'Villa', 'description': 'Edited fixture',
        'price': '5000', 'price_unit': 'per night', 'capacity': '9',
        'amenities': 'Wifi, Pool', 'status': 'Available', 'active': '1'})
    with h.connect() as c:
        price = c.execute('SELECT price FROM accommodations WHERE id=?', (aid,)).fetchone()['price']
    h.check('Accommodation edit updates the rate', price == 5000.0, price)

    deleted = h.post(owner, '/admin/accommodations', {'action': 'delete', 'id': str(aid)})
    with h.connect() as c:
        active = c.execute('SELECT active FROM accommodations WHERE id=?', (aid,)).fetchone()['active']
    h.check('Delete hides the room without deleting data',
            deleted.status_code == 302 and active == 0 and h.reservation_row(rid)['reference'] == ref)
    h.check('Deleted room disappears from the guest list',
            name not in guest.get('/rooms').get_data(as_text=True))
    h.check('Deleted room can still be edited by the owner',
            name in owner.get(f'/admin/accommodations?edit={aid}').get_data(as_text=True))

    h.post(owner, '/admin/accommodations', {
        'id': str(aid), 'name': name, 'kind': 'Villa', 'description': 'Restored',
        'price': '5000', 'price_unit': 'per night', 'capacity': '9',
        'amenities': 'Wifi, Pool', 'status': 'Available', 'active': '1'})
    with h.connect() as c:
        active = c.execute('SELECT active FROM accommodations WHERE id=?', (aid,)).fetchone()['active']
    h.check('Accommodation is reversible from the owner form', active == 1)


def test_staff_roles_permissions_and_account_status():
    owner = h.login_owner()
    suffix = h.ref5().lower()
    email = f'admin-staff-{suffix}@lazaro.local'
    password = 'IntegrationStaff123!'
    h.post(owner, '/staff', {'action': 'create', 'name': 'Integration Staff',
                             'email': email, 'password': password})
    with h.connect() as c:
        sid = c.execute('SELECT id FROM users WHERE email=?', (email,)).fetchone()['id']

    staff = h.login_staff(email, password)
    h.check('Staff can open the dashboard and bookings',
            staff.get('/dashboard').status_code == 200 and staff.get('/reservations').status_code == 200)
    for url in ('/staff', '/admin/accommodations', '/payments', '/inventory',
                '/audit-trail', '/activity', '/login-activity'):
        h.check(f'Staff without permission is blocked from {url}', staff.get(url).status_code == 403)

    h.post(owner, '/staff', {'action': 'permissions', 'id': str(sid), 'can_bookings': '1',
                             'can_payments': '1', 'can_maintenance': '1',
                             'can_guests': '1', 'can_inventory': '1'})
    h.check('Granted staff permissions unlock the matching pages',
            all(staff.get(u).status_code == 200 for u in ('/payments', '/inventory', '/maintenance')))
    h.check('Staff still cannot manage other staff or accommodations',
            staff.get('/staff').status_code == 403 and
            staff.get('/admin/accommodations').status_code == 403)

    h.post(owner, '/staff', {'action': 'reset_password', 'id': str(sid),
                             'new_password': 'IntegrationStaff456!'})
    fresh = h.client()
    h.check('Owner password reset works for staff',
            h.post(fresh, '/login', {'email': email, 'password': 'IntegrationStaff456!'}).status_code == 302)

    h.post(owner, '/staff', {'action': 'toggle', 'id': str(sid)})
    disabled = h.client()
    h.check('Disabled staff cannot log in',
            h.post(disabled, '/login', {'email': email, 'password': 'IntegrationStaff456!'}).status_code == 200)


def test_inventory_audit_integrity_settings_and_notifications():
    owner = h.login_owner()
    suffix = h.ref5().lower()
    item = 'Integration Towels ' + suffix
    h.post(owner, '/inventory', {'action': 'create', 'name': item, 'category': 'Linen',
                                 'unit': 'pcs', 'quantity': '10', 'low_stock_threshold': '3'})
    with h.connect() as c:
        iid = c.execute('SELECT id FROM inventory_items WHERE name=?', (item,)).fetchone()['id']
        qty = c.execute('SELECT quantity FROM inventory_items WHERE id=?', (iid,)).fetchone()['quantity']
    h.check('Inventory item is created with opening stock', qty == 10, qty)

    h.post(owner, '/inventory', {'action': 'adjust', 'item_id': str(iid),
                                 'change_qty': '5', 'note': 'New delivery'})
    h.post(owner, '/inventory', {'action': 'adjust', 'item_id': str(iid),
                                 'change_qty': '-100', 'note': 'Should fail'})
    with h.connect() as c:
        qty = c.execute('SELECT quantity FROM inventory_items WHERE id=?', (iid,)).fetchone()['quantity']
        tx = c.execute('SELECT COUNT(*) FROM inventory_transactions WHERE item_id=?', (iid,)).fetchone()[0]
    h.check('Stock adjustments are audited and cannot go negative', qty == 15 and tx == 2, (qty, tx))

    audit = owner.get('/audit-trail?show=1&source=Inventory')
    h.check('Consolidated audit trail includes inventory events',
            audit.status_code == 200 and item in audit.get_data(as_text=True))
    h.check('Data integrity check is owner-only read-only', owner.get('/integrity-check').status_code == 200)

    with h.connect() as c:
        lid = c.execute('SELECT id FROM login_activity ORDER BY id DESC LIMIT 1').fetchone()['id']
    h.check('Login activity list and detail load',
            owner.get('/login-activity?show=1&event=Login+success').status_code == 200 and
            owner.get(f'/login-activity/{lid}').status_code == 200)

    original_save = h.lz.save_image
    h.lz.save_image = lambda upload: 'integration-qr.png'
    try:
        prof = h.post(owner, '/profile', {'action': 'resort', 'name': 'Integration Resort',
                                          'bank_name': 'Integration Bank',
                                          'bank_account_number': '1234567890',
                                          'gcash_number': '09171234567',
                                          'payment_instructions': 'Pay after confirmation.',
                                          'payment_qr': (io.BytesIO(b'fake-qr'), 'qr.png')})
    finally:
        h.lz.save_image = original_save
    with h.connect() as c:
        site = c.execute('SELECT * FROM resort WHERE id=1').fetchone()
    h.check('Owner-configurable payment details are saved without a real upload',
            prof.status_code == 302 and site['bank_name'] == 'Integration Bank' and
            site['payment_qr'] == 'integration-qr.png')

    h.post(owner, '/settings', {'action': 'backup'})
    h.check('Manual backup is created', any('manual' in f for f in os.listdir(h.lz.BACKUP_DIR)))

    h.post(owner, '/notifications', {'action': 'all'})
    h.check('Notifications can all be marked read',
            owner.get('/notifications/summary').get_json()['unread'] == 0)

    secure = owner.get('/dashboard', base_url='https://resort.example.ts.net',
                       headers={'X-Forwarded-Proto': 'https'})
    h.check('Security headers are present on admin pages',
            secure.headers.get('X-Content-Type-Options') == 'nosniff' and
            'Content-Security-Policy' in secure.headers and
            'Strict-Transport-Security' in secure.headers)

    # Change a dedicated account's own password, leaving the shared owner login intact.
    other = 'settings-' + suffix + '@lazaro.local'
    h.post(owner, '/staff', {'action': 'create', 'name': 'Settings Staff',
                             'email': other, 'password': 'SettingsPass123!'})
    with h.connect() as c:
        oid = c.execute('SELECT id FROM users WHERE email=?', (other,)).fetchone()['id']
        c.execute("UPDATE users SET role='Owner' WHERE id=?", (oid,))
        c.commit()
    settings_user = h.login_staff(other, 'SettingsPass123!')
    changed = h.post(settings_user, '/settings', {'action': 'password',
                                                  'current_password': 'SettingsPass123!',
                                                  'new_password': 'SettingsPass456!',
                                                  'confirm_password': 'SettingsPass456!'})
    h.check('Settings password change works', changed.status_code == 302)
    with h.connect() as c:
        hashed = c.execute('SELECT password_hash FROM users WHERE id=?', (oid,)).fetchone()['password_hash']
    h.check('New password is stored as a hash', h.lz.check_password_hash(hashed, 'SettingsPass456!'))


if __name__ == '__main__':
    raise SystemExit(h.run({
        'accommodation CRUD': test_accommodation_create_edit_delete_restore,
        'staff roles and permissions': test_staff_roles_permissions_and_account_status,
        'inventory, audit, settings': test_inventory_audit_integrity_settings_and_notifications,
    }))
