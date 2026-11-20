"""Send a test email using the MAIL_* settings in .env.

Usage:
    python tools/test_email.py you@example.com

Reads the same .env file as the app. Prints whether the message was sent.
"""
import os
import smtplib
import sys
from email.message import EmailMessage

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), os.pardir))


def load_env(path):
    if not os.path.exists(path):
        return
    with open(path, encoding='utf-8') as fh:
        for raw in fh:
            line = raw.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            key, _, value = line.partition('=')
            key, value = key.strip(), value.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = value


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    to = sys.argv[1].strip()
    load_env(os.path.join(BASE_DIR, '.env'))

    server = (os.environ.get('MAIL_SERVER') or '').strip()
    try:
        port = int((os.environ.get('MAIL_PORT') or '587').strip() or 587)
    except ValueError:
        port = 587
    username = (os.environ.get('MAIL_USERNAME') or '').strip()
    password = os.environ.get('MAIL_PASSWORD') or ''
    use_tls = (os.environ.get('MAIL_USE_TLS') or 'True').strip().lower() in ('1', 'true', 'yes', 'on')
    from_name = (os.environ.get('MAIL_FROM_NAME') or 'Lazaro Private Resort').strip()

    if not server or not username or not password:
        print('MAIL_SERVER, MAIL_USERNAME and MAIL_PASSWORD are not set in .env - nothing sent.')
        return 1
    if 'your' in username.lower() or 'your' in password.lower():
        print('.env still contains the placeholder values from .env.example - fill in a real Gmail address and App Password.')
        return 1

    msg = EmailMessage()
    msg['From'] = f'{from_name} <{username}>'
    msg['To'] = to
    msg['Subject'] = 'Lazaro Private Resort - test email'
    msg.set_content('This is a test email from the Lazaro system.\n\n'
                    'If you received it, the MAIL_* settings in .env are working and booking emails will be sent.\n')

    try:
        if port == 465:
            with smtplib.SMTP_SSL(server, port, timeout=20) as s:
                s.login(username, password)
                s.send_message(msg)
        else:
            with smtplib.SMTP(server, port, timeout=20) as s:
                if use_tls:
                    s.starttls()
                s.login(username, password)
                s.send_message(msg)
    except Exception as exc:
        print(f'FAILED: {exc}')
        return 1
    print(f'OK - test email sent to {to}. Booking emails will go out on every new booking.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
