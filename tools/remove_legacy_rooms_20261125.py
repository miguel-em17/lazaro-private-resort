"""One-time cleanup: remove the legacy rooms that survived the v18 catalog update.

The first v18 script removed only the six sample rooms.  This removes the older
``Demo Family Cottage``, ``Day Tour`` and ``Overnight`` rows as well, keeps their
existing reservations by re-pointing them to real rooms, and leaves a note in
each reservation.  A timestamped backup is made before any write.

    python tools/remove_legacy_rooms_20261125.py
"""
import os
import sqlite3
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('LAZARO_DB', os.path.join(ROOT, 'lazaro_resort.db'))
sys.path.insert(0, ROOT)

import app as lz  # noqa: E402
import lazaro_rooms as rooms  # noqa: E402

LEGACY_ROOMS = ('Demo Family Cottage', 'Day Tour', 'Overnight')
REASSIGN = {
    'Demo Family Cottage': 'Ground floor',
    'Day Tour': 'Ground floor',
    'Overnight': '2nd floor',
}

conn = sqlite3.connect(lz.DB_PATH)
conn.row_factory = sqlite3.Row
conn.execute('PRAGMA foreign_keys=ON')

backup = lz.backup_db('before_legacy_rooms_20261125')
print('Backup:', backup)

ids = rooms.upsert(conn, lz.now())
print('Real options saved:', ', '.join('%s (#%s)' % (name, rid) for name, rid in ids.items()))

old_rows = conn.execute(
    'SELECT id,name FROM accommodations WHERE name IN (%s) ORDER BY id'
    % ','.join('?' * len(LEGACY_ROOMS)), LEGACY_ROOMS).fetchall()
old_ids = [r['id'] for r in old_rows]
print('Legacy rooms found:', ', '.join('%s (#%s)' % (r['name'], r['id']) for r in old_rows) or 'none')

note = 'Re-pointed from a removed legacy room during the v18 catalog cleanup.'
for row in old_rows:
    target = REASSIGN.get(row['name'])
    if not target:
        continue
    moved = conn.execute(
        'UPDATE reservations SET accommodation_id=?, internal_note='
        'CASE WHEN COALESCE(internal_note,\'\')=\'\' THEN ? ELSE internal_note || \'; \' || ? END '
        'WHERE accommodation_id=?', (ids[target], note, note, row['id'])).rowcount
    print('Reservations kept and re-pointed (%s -> %s): %d' % (row['name'], target, moved))

if old_ids:
    marks = ','.join('?' * len(old_ids))
    conn.execute('DELETE FROM accommodation_photos WHERE accommodation_id IN (%s)' % marks, old_ids)
    conn.execute("DELETE FROM favorites WHERE target_type='accommodation' AND target_id IN (%s)" % marks, old_ids)
    conn.execute("DELETE FROM notifications WHERE related_type='accommodation' AND related_id IN (%s)" % marks, old_ids)
    # activity_logs is append-only (trg_activity_append_only_delete); keep its
    # historical entries and explain the cleanup in a new log below.
    conn.execute('DELETE FROM maintenance WHERE accommodation_id IN (%s)' % marks, old_ids)
    conn.execute('DELETE FROM accommodations WHERE id IN (%s)' % marks, old_ids)
    print('Legacy rooms removed:', len(old_ids))

owner = conn.execute("SELECT id FROM users WHERE role='Owner' ORDER BY id LIMIT 1").fetchone()
if owner:
    conn.execute(
        'INSERT INTO activity_logs(user_id,action,related_type,related_id,details,created_at) '
        'VALUES(?,?,?,?,?,?)',
        (owner['id'], 'Removed legacy rooms from real room catalog', 'accommodation', 0,
         'Demo Family Cottage, Day Tour and Overnight removed; their reservations were '
         're-pointed to Ground floor / 2nd floor without changing amounts.', lz.now()))
conn.commit()

print('Integrity:', conn.execute('PRAGMA integrity_check').fetchone()[0])
print('Foreign-key violations:', conn.execute('PRAGMA foreign_key_check').fetchall())
for row in conn.execute('SELECT id,name,kind,price,price_unit,capacity FROM accommodations ORDER BY id'):
    print(dict(row))
conn.close()
