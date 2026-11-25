"""Optional: fill the database with clearly-labelled DEMO data so the Calendar, Analytics and
Maintenance pages can be demonstrated. Nothing here is real business data.

    python tools/seed_demo.py          # add demo data (a backup is made first)
    python tools/seed_demo.py --clear  # remove ONLY the demo data again
"""
import os, random, sqlite3, sys
from datetime import date, datetime, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('LAZARO_DB', os.path.join(ROOT, 'lazaro_resort.db'))
sys.path.insert(0, ROOT)
import app as lz  # noqa: E402  (creates / upgrades the DB if needed)
import lazaro_rooms as rooms  # noqa: E402

conn = sqlite3.connect(lz.DB_PATH); conn.row_factory = sqlite3.Row; conn.execute('PRAGMA foreign_keys=ON')
DEMO_MAIL = '@demo.lazaro.test'

def clear():
    ids = [r[0] for r in conn.execute("SELECT id FROM reservations WHERE reference LIKE 'DEMO-%'")]
    for i in ids:
        conn.execute('DELETE FROM payments WHERE reservation_id=?', (i,))
        conn.execute("DELETE FROM notifications WHERE related_type='reservation' AND related_id=?", (i,))
        conn.execute("DELETE FROM activity_logs WHERE related_type='reservation' AND related_id=?", (i,))
    conn.execute("DELETE FROM reservations WHERE reference LIKE 'DEMO-%'")
    conn.execute("DELETE FROM guests WHERE email LIKE ?", ('%' + DEMO_MAIL,))
    mnt = [r[0] for r in conn.execute("SELECT id FROM maintenance WHERE reference LIKE 'DEMO-%'")]
    for i in mnt:
        conn.execute("DELETE FROM notifications WHERE related_type='maintenance' AND related_id=?", (i,))
    conn.execute("DELETE FROM maintenance WHERE reference LIKE 'DEMO-%'")
    # Keep any DEMO-named accommodation that real (non-demo) reservations use.
    conn.execute("DELETE FROM accommodations WHERE name LIKE 'DEMO %' AND id NOT IN (SELECT accommodation_id FROM reservations)")
    conn.commit(); print('Demo data removed.')

if '--clear' in sys.argv:
    clear(); sys.exit()
if conn.execute("SELECT 1 FROM reservations WHERE reference LIKE 'DEMO-%'").fetchone():
    print('Demo data already present. Run with --clear first.'); sys.exit()
print('Backup:', lz.backup_db('before_demo_seed'))
random.seed(7)
accs = [r['id'] for r in conn.execute("SELECT id FROM accommodations WHERE active=1")]
for name, kind, price, unit, cap in (('DEMO Beach Villa', 'Villa', 6500, 'per night', 15), ('DEMO Garden Cottage', 'Cottage', 2500, 'per night', 8), ('DEMO Day-use Cabana', 'Cottage', 250, 'per person', 30)):
    if len(accs) >= 4: break
    accs.append(conn.execute(
        'INSERT INTO accommodations(name,kind,description,price,price_unit,capacity,amenities,status,active,created_at) '
        'VALUES(?,?,?,?,?,?,?,?,?,?)',
        (name, kind, 'DEMO RECORD', price, unit, cap, 'Demo amenity', 'Available', 1, lz.now())).lastrowid)
names = ['Ana Reyes', 'Ben Cruz', 'Carla Santos', 'Dino Garcia', 'Ella Mendoza', 'Fred Ramos', 'Gina Bautista', 'Hugo Navarro', 'Ivy Flores', 'Jon Aquino']
today = date.today(); n = 0
for i in range(46):
    created = today - timedelta(days=random.randint(0, 200))
    stay = created + timedelta(days=random.randint(2, 30))
    acc = conn.execute('SELECT * FROM accommodations WHERE id=?', (random.choice(accs),)).fetchone()
    nights = random.randint(1, 3); day = random.random() < .25
    ci, co = stay.isoformat(), ('' if day else (stay + timedelta(days=nights)).isoformat())
    clash = lz.find_conflicts(conn, acc['id'], ci, lz.stay_end(ci, co), lz.BLOCKING + ('Pending',))
    if clash: continue
    cap = 40 if rooms.is_unlimited(acc['capacity']) else min(acc['capacity'], 40)
    guests = random.randint(2, max(2, cap))
    amount = lz.compute_amount(acc, guests, ci, co, 'Day-use' if day else 'Overnight')['amount']
    status = random.choices(['Pending', 'Confirmed', 'Declined', 'Cancelled', 'Checked-in', 'Checked-out'], [2, 3, 1, 1, 0 if stay > today else 1, 5 if stay < today else 0])[0]
    if stay < today and status in ('Pending', 'Confirmed'): status = 'Checked-out'
    nm = random.choice(names); email = f'demo{i}{DEMO_MAIL}'; phone = '09' + ''.join(random.choice('0123456789') for _ in range(9))
    gid = conn.execute('INSERT INTO guests(name,email,phone,facebook,created_at) VALUES(?,?,?,?,?)', (nm, email, phone, '', created.isoformat() + ' 09:00:00')).lastrowid
    ref = f'DEMO-{i:04d}'
    rid = conn.execute('INSERT INTO reservations(reference,guest_id,accommodation_id,checkin,checkout,booking_type,guests_count,amount,status,payment_status,message,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        (ref, gid, acc['id'], ci, co, 'Day-use' if day else 'Overnight', guests, amount, status, 'Unpaid', 'DEMO', created.isoformat() + ' 09:00:00', lz.now())).lastrowid
    if status in lz.REVENUE_STATUSES and amount:
        paid = round(amount * random.choice([.3, .5, 1]), 2)
        conn.execute("INSERT INTO payments(reservation_id,amount,method,reference_note,payment_date,status,created_at) VALUES(?,?,?,?,?,'Verified',?)", (rid, paid, 'Cash', 'DEMO', min(created + timedelta(days=1), today).isoformat(), lz.now()))
        conn.execute('UPDATE reservations SET payment_status=? WHERE id=?', ('Paid' if paid >= amount else 'Partially Paid', rid))
    n += 1
for j, (fac, pr, st) in enumerate((('DEMO Pool filter', 'High', 'In Progress'), ('DEMO Cottage door lock', 'Normal', 'Pending'), ('DEMO Aircon cleaning', 'Low', 'Completed'))):
    conn.execute('INSERT INTO maintenance(reference,accommodation_id,facility,category,description,priority,status,resolution,reported_at,resolved_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
        (f'DEMO-MNT-{j}', None, fac, 'Facility', 'Demo maintenance issue', pr, st, 'Demo action' if st == 'Completed' else '', lz.now(), today.isoformat() if st == 'Completed' else ''))
conn.commit(); print(f'Added {n} demo reservations. Remove them any time with:  python tools/seed_demo.py --clear')
