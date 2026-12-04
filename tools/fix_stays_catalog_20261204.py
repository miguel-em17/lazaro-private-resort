"""Restore the real guest catalog: only Whole Resort, Ground floor and 2nd floor.

The live database was restored from an old copy, so the six v14 sample rooms and
the three legacy rows (Demo Family Cottage, Day Tour, Overnight) came back.
This keeps every reservation by re-pointing it to the closest real option,
installs the three real options, restores the Whole Resort photos, and removes
the rest.  A timestamped backup is made before any write.

    python tools/fix_stays_catalog_20261204.py
"""
import os
import sqlite3
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('LAZARO_DB', os.path.join(ROOT, 'lazaro_resort.db'))
sys.path.insert(0, ROOT)

import app as lz  # noqa: E402
import lazaro_rooms as rooms  # noqa: E402

REASSIGN = {
    'Demo Family Cottage': 'Ground floor',
    'Day Tour': 'Ground floor',
    'Overnight': '2nd floor',
    'Barkada Room': 'Ground floor',
}
KEEP = tuple(spec['name'] for spec in rooms.REAL_ACCOMMODATIONS)

conn = sqlite3.connect(lz.DB_PATH)
conn.row_factory = sqlite3.Row
conn.execute('PRAGMA foreign_keys=ON')

backup = lz.backup_db('before_stays_catalog_20261204')
print('Backup:', backup)

ids = rooms.upsert(conn, lz.now())
print('Real options saved:', ', '.join('%s (#%s)' % (n, i) for n, i in ids.items()))

# Restore the Whole Resort cover photo and gallery when the files are present.
cover = 'whole-resort-house.jpg'
if os.path.exists(os.path.join(ROOT, 'static', 'uploads', cover)):
    conn.execute('UPDATE accommodations SET image=? WHERE id=?', (cover, ids['Whole Resort']))
    if conn.execute('SELECT COUNT(*) FROM accommodation_photos WHERE accommodation_id=?',
                    (ids['Whole Resort'],)).fetchone()[0] == 0:
        for n in range(1, 9):
            name = 'whole-resort-%02d.jpg' % n
            if os.path.exists(os.path.join(ROOT, 'static', 'uploads', name)):
                conn.execute(
                    'INSERT INTO accommodation_photos(accommodation_id,filename,created_at) '
                    'VALUES(?,?,?)', (ids['Whole Resort'], name, lz.now()))
    print('Whole Resort photos restored')

old_rows = conn.execute(
    'SELECT id,name FROM accommodations WHERE name NOT IN (%s) ORDER BY id'
    % ','.join('?' * len(KEEP)), KEEP).fetchall()
old_ids = [r['id'] for r in old_rows]
print('Extra stays found:', ', '.join('%s (#%s)' % (r['name'], r['id']) for r in old_rows) or 'none')

note = 'Re-pointed from a removed demo stay during the 2026-12-04 catalog cleanup.'
for row in old_rows:
    target = REASSIGN.get(row['name'])
    if not target:
        continue
    moved = conn.execute(
        'UPDATE reservations SET accommodation_id=?, internal_note='
        "CASE WHEN COALESCE(internal_note,'')='' THEN ? ELSE internal_note || '; ' || ? END "
        'WHERE accommodation_id=?', (ids[target], note, note, row['id'])).rowcount
    print('Reservations kept and re-pointed (%s -> %s): %d' % (row['name'], target, moved))

if old_ids:
    marks = ','.join('?' * len(old_ids))
    conn.execute('DELETE FROM accommodation_photos WHERE accommodation_id IN (%s)' % marks, old_ids)
    try:
        conn.execute("DELETE FROM favorites WHERE target_type='accommodation' AND target_id IN (%s)" % marks, old_ids)
    except sqlite3.OperationalError:
        pass
    try:
        conn.execute("DELETE FROM notifications WHERE related_type='accommodation' AND related_id IN (%s)" % marks, old_ids)
    except sqlite3.OperationalError:
        pass
    # activity_logs is append-only (trg_activity_append_only_delete); keep its
    # historical entries and explain the cleanup in a new log below.
    conn.execute('DELETE FROM maintenance WHERE accommodation_id IN (%s)' % marks, old_ids)
    conn.execute('DELETE FROM accommodations WHERE id IN (%s)' % marks, old_ids)
    print('Extra stays removed:', len(old_ids))

owner = conn.execute("SELECT id FROM users WHERE role='Owner' ORDER BY id LIMIT 1").fetchone()
if owner:
    conn.execute(
        'INSERT INTO activity_logs(user_id,action,related_type,related_id,details,created_at) '
        'VALUES(?,?,?,?,?,?)',
        (owner['id'], 'Restored the three real stays', 'accommodation', 0,
         'Demo Family Cottage, Day Tour, Overnight and the six v14 sample rooms removed; '
         'their reservations were re-pointed without changing amounts.', lz.now()))
conn.commit()

print('Integrity:', conn.execute('PRAGMA integrity_check').fetchone()[0])
print('Foreign-key violations:', conn.execute('PRAGMA foreign_key_check').fetchall())
print('Reservations:', [dict(r) for r in conn.execute(
    'SELECT r.reference, r.accommodation_id, a.name FROM reservations r '
    'LEFT JOIN accommodations a ON a.id=r.accommodation_id ORDER BY r.id')])
for row in conn.execute('SELECT id,name,kind,price,price_unit,capacity,active FROM accommodations ORDER BY id'):
    print(dict(row))
conn.close()
