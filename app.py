"""Application entry point and registration of Lazaro feature modules."""
import os
import sys

if __name__ == '__main__':
    sys.modules['app'] = sys.modules[__name__]

# Feature imports register routes and hooks on the shared Flask application.
# Selected exports keep the existing enhancement module and test tools compatible.
from config import (
    SAFE_BACKUP_DIR,
    BACKUP_DIR,
    BASE_DIR,
    BLOCKING,
    DB_PATH,
    MAX_GUESTS,
    PAYMENT_UPLOAD_DIR,
    RESERVATION_PREVIEW_LIMIT,
    RESORT_EMAIL,
    REVENUE_STATUSES,
    SCHEMA_VERSION,
    STATUSES,
    VERIFY_MAX_ATTEMPTS,
    VERIFY_POSE_KEYS,
    app,
    status_label,
)
from database import safe_backup, _auto_backup_loop, backup_db, db, init_db, now, tx
from auth import can, current_user, login
from web_helpers import deliverable_email, notify_resort_by_email, pdate, resort_row
from notifications import _booking_email_details, mail_configured, notify, send_booking_emails, send_email
from reservations import (
    compute_amount,
    expire_stale_pending,
    find_conflicts,
    new_reference,
    stay_end,
)
import identity_routes
from guest import booking_view
from analytics import occupancy
import maintenance
from payments import reference_image_ext, save_reference_image
from admin import save_image
import errors
from identity_ocr import (
    APP_TZ, today,
    ID_TYPES,
    ID_TYPE_KEYWORDS,
    ID_TYPE_SCHEMAS,
    OCR_FIELD_LABELS,
    IDENTITY_MONTHS,
    OCR_LABEL_PATTERNS,
    OCR_NAME_COMPONENTS,
    identity_clean,
    parse_identity_date,
    detect_identity_type,
    parse_mrz_date,
    OCR_UI_NOISE,
    extract_national_number,
    parse_identity_ocr,
    hybrid_identity_fields,
    checked_mrz,
    structured_fields,
    NAME_KEYS,
    FIELD_KEYS,
    separate_qr_names,
    clean_field_crop,
    crop_fields,
    labeled_name_fields,
    merge_scan_fields,
    consensus_identity_fields,
    age_from_dob,
    identity_ocr_problems,
    normalize_identity_number,
    valid_identity_number,
    identity_field_problems,
    parse_descriptor,
    descriptor_distance,
)
import lazaro_enhancements as enhance
import lazaro_rooms as rooms
from flask import render_template
from werkzeug.security import generate_password_hash
from werkzeug.security import check_password_hash
import sqlite3
import secrets
import json
import time
import re
import hashlib

init_db()
if os.environ.get("LAZARO_AUTO_BACKUP", "1") != "0":
    safe_backup("startup")
enhance.register(app, sys.modules[__name__])

if __name__ == '__main__':
    import threading
    if os.environ.get("LAZARO_AUTO_BACKUP", "1") != "0":
        threading.Thread(target=_auto_backup_loop, name="db-auto-backup", daemon=True).start()
    app.run(host='127.0.0.1', port=int(os.environ.get('PORT', 5000)), debug=os.environ.get('FLASK_DEBUG') == '1')
