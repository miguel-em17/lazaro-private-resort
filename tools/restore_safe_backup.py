"""Restore the database from a snapshot kept outside the project folder.

    python tools/restore_safe_backup.py            # list snapshots
    python tools/restore_safe_backup.py latest     # restore the newest one
    python tools/restore_safe_backup.py 20261204   # restore the newest matching name

The current live database is copied to backups/ first, so a restore can be
undone. Stop the server before restoring, then start it again.
"""
import os
import shutil
import sqlite3
import sys
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.environ["LAZARO_AUTO_BACKUP"] = "0"
import app as lz  # noqa: E402


def snapshots():
    try:
        names = [f for f in os.listdir(lz.SAFE_BACKUP_DIR)
                 if f.startswith('lazaro_resort_') and f.endswith('.db')]
    except OSError:
        return []
    paths = [os.path.join(lz.SAFE_BACKUP_DIR, n) for n in names]
    return sorted(paths, key=os.path.getmtime, reverse=True)


def main():
    args = sys.argv[1:]
    found = snapshots()
    print(f'Snapshot folder: {lz.SAFE_BACKUP_DIR}')
    if not found:
        print('No snapshots yet. Start the app once to create one.')
        return 1
    print('Available snapshots (newest first):')
    for index, path in enumerate(found, 1):
        stamp = datetime.fromtimestamp(os.path.getmtime(path)).strftime('%Y-%m-%d %H:%M:%S')
        print(f'  {index:2d}. {stamp}  {os.path.basename(path)}')
    if not args:
        print('\nRun again with a number, a name fragment, or "latest" to restore.')
        return 0

    wanted = args[0].strip()
    choice = None
    if wanted.isdigit() and 1 <= int(wanted) <= len(found):
        choice = found[int(wanted) - 1]
    elif wanted.lower() == 'latest':
        choice = next((p for p in found if p.endswith('lazaro_resort_latest.db')), found[0])
    else:
        choice = next((p for p in found if wanted.lower() in os.path.basename(p).lower()), None)
    if not choice:
        print(f'No snapshot matches "{wanted}".')
        return 1

    conn = sqlite3.connect(choice)
    try:
        ok = conn.execute('PRAGMA integrity_check').fetchone()[0]
        reservations = conn.execute('SELECT COUNT(*) FROM reservations').fetchone()[0]
    except sqlite3.Error as exc:
        print(f'That snapshot cannot be read: {exc}')
        return 1
    finally:
        conn.close()
    print(f'\nSelected: {os.path.basename(choice)} ({reservations} reservations, integrity {ok})')

    if os.path.exists(lz.DB_PATH) and os.path.getsize(lz.DB_PATH) > 0:
        keep = os.path.join(lz.BACKUP_DIR,
                           f"lazaro_resort_before_restore_{datetime.now():%Y%m%d_%H%M%S}.db")
        os.makedirs(lz.BACKUP_DIR, exist_ok=True)
        shutil.copy2(lz.DB_PATH, keep)
        print(f'Current database saved to {keep}')

    shutil.copy2(choice, lz.DB_PATH)
    print(f'Restored into {lz.DB_PATH}. Start the app again (python app.py).')
    return 0


if __name__ == '__main__':
    sys.exit(main())
