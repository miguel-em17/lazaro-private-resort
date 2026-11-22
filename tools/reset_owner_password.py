"""Reset the Owner password (use if you forgot it).   python tools/reset_owner_password.py"""
import getpass, os, sqlite3, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import app as lz  # noqa: E402
email = input('Owner email [lazaroprivateresort@gmail.com]: ').strip().lower() or 'lazaroprivateresort@gmail.com'
pw = getpass.getpass('New password (8+ characters): ')
if len(pw) < 8:
    sys.exit('Password must be at least 8 characters.')
conn = sqlite3.connect(lz.DB_PATH)
n = conn.execute("UPDATE users SET password_hash=?,active=1 WHERE email=? AND role='Owner'", (lz.generate_password_hash(pw), email)).rowcount
conn.commit()
print('Password updated.' if n else 'No Owner account found with that email.')
