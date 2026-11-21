"""Send a test email using the settings in .env.

Usage:
    python tools/test_email.py you@example.com

Reads the same .env file as the app. Supports EMAIL_PROVIDER=smtp (Gmail,
local/paid Render) and EMAIL_PROVIDER=resend (HTTPS, works on Render Free).
"""
import json
import os
import smtplib
import sys
import urllib.error
import urllib.request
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


def send_via_resend(to, subject, body):
    api_key = (os.environ.get('RESEND_API_KEY') or '').strip()
    sender = (os.environ.get('RESEND_FROM') or '').strip()
    if not (api_key and sender):
        print('EMAIL_PROVIDER=resend needs RESEND_API_KEY and RESEND_FROM in .env - nothing sent.')
        return 1
    payload = json.dumps({'from': sender, 'to': [to], 'subject': subject, 'text': body}).encode('utf-8')
    request = urllib.request.Request(
        'https://api.resend.com/emails', data=payload, method='POST',
        headers={'Authorization': f'Bearer {api_key}', 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            ok = 200 <= response.status < 300
    except urllib.error.HTTPError as exc:
        print(f'FAILED (Resend {exc.code}): {exc.read(400).decode("utf-8", "replace")}')
        return 1
    except Exception as exc:
        print(f'FAILED: {exc}')
        return 1
    if not ok:
        print('FAILED: Resend returned an unexpected response.')
        return 1
    print(f'OK - test email sent to {to} via Resend. Booking emails will use the same settings.')
    return 0


def send_via_smtp(to, subject, body):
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
        print('.env still contains placeholders - fill in a real address and App Password.')
        return 1

    msg = EmailMessage()
    msg['From'] = f'{from_name} <{username}>'
    msg['To'] = to
    msg['Subject'] = subject
    msg.set_content(body)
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
    print(f'OK - test email sent to {to} via SMTP. Booking emails will use the same settings.')
    return 0


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    to = sys.argv[1].strip()
    load_env(os.path.join(BASE_DIR, '.env'))
    subject = 'Lazaro Private Resort - test email'
    body = ('This is a test email from the Lazaro system.\n\n'
            'If you received it, your email settings are working and booking emails will be sent.\n')
    provider = (os.environ.get('EMAIL_PROVIDER') or 'smtp').strip().lower()
    if provider == 'resend':
        return send_via_resend(to, subject, body)
    if provider == 'smtp':
        return send_via_smtp(to, subject, body)
    print(f'Unknown EMAIL_PROVIDER={provider!r}. Use "smtp" or "resend".')
    return 1


if __name__ == '__main__':
    sys.exit(main())
