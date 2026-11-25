"""One-time v18 room catalog update.

Removes the six sample accommodations, keeps the one reservation that pointed
at a sample room by re-pointing it to Ground floor, and installs the three real
guest-facing options with their full amenity lists.  A timestamped backup is
made before any write.

    python tools/update_rooms_20261125.py
"""
import os
import sqlite3
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('LAZARO_DB', os.path.join(ROOT, 'lazaro_resort.db'))
sys.path.insert(0, ROOT)

import app as lz  # noqa: E402
import lazaro_rooms as rooms  # noqa: E402

conn = sqlite3.connect(lz.DB_PATH)
conn.row_factory = sqlite3.Row
conn.execute('PRAGMA foreign_keys=ON')

backup = lz.backup_db('before_real_rooms_20261125')
print('Backup:', backup)

old_rows = conn.execute(
    'SELECT id,name FROM accommodations WHERE name IN (%s) ORDER BY id'
    % ','.join('?' * len(rooms.OLD_SAMPLE_NAMES)), rooms.OLD_SAMPLE_NAMES).fetchall()
old_ids = [r['id'] for r in old_rows]
print('Sample rooms found:', ', '.join('%s (#%s)' % (r['name'], r['id']) for r in old_rows) or 'none')

ids = rooms.upsert(conn, lz.now())
print('Real options saved:', ', '.join('%s (#%s)' % (name, rid) for name, rid in ids.items()))

note = 'Re-pointed from a removed sample room during the v18 room catalog update.'
for old_name, new_name in rooms.OLD_SAMPLE_REASSIGN.items():
    old = conn.execute('SELECT id FROM accommodations WHERE name=?', (old_name,)).fetchone()
    if not old:
        continue
    moved = conn.execute(
        'UPDATE reservations SET accommodation_id=?, internal_note='
        'CASE WHEN COALESCE(internal_note,\'\')=\'\' THEN ? ELSE internal_note || \'; \' || ? END '
        'WHERE accommodation_id=?', (ids[new_name], note, note, old['id'])).rowcount
    print('Reservations kept and re-pointed (%s -> %s): %d' % (old_name, new_name, moved))

if old_ids:
    marks = ','.join('?' * len(old_ids))
    conn.execute('DELETE FROM accommodation_photos WHERE accommodation_id IN (%s)' % marks, old_ids)
    conn.execute("DELETE FROM favorites WHERE target_type='accommodation' AND target_id IN (%s)" % marks, old_ids)
    conn.execute("DELETE FROM notifications WHERE related_type='accommodation' AND related_id IN (%s)" % marks, old_ids)
    conn.execute("DELETE FROM activity_logs WHERE related_type='accommodation' AND related_id IN (%s)" % marks, old_ids)
    conn.execute('DELETE FROM maintenance WHERE accommodation_id IN (%s)' % marks, old_ids)
    conn.execute('DELETE FROM accommodations WHERE id IN (%s)' % marks, old_ids)
    print('Sample rooms removed:', len(old_ids))

owner = conn.execute("SELECT id FROM users WHERE role='Owner' ORDER BY id LIMIT 1").fetchone()
if owner:
    conn.execute(
        'INSERT INTO activity_logs(user_id,action,related_type,related_id,details,created_at) '
        'VALUES(?,?,?,?,?,?)',
        (owner['id'], 'Replaced sample rooms with real room catalog', 'accommodation', 0,
         'Whole Resort ₱20,000 (no guest limit), Ground floor ₱10,000, 2nd floor ₱12,000; '
         'six sample rooms removed.', lz.now()))
conn.commit()

print('Integrity:', conn.execute('PRAGMA integrity_check').fetchone()[0])
print('Foreign-key violations:',
      conn.execute('PRAGMA foreign_key_check').fetchall())
for row in conn.execute('SELECT id,name,kind,price,price_unit,capacity FROM accommodations ORDER BY id'):
    print(dict(row))
conn.close()
