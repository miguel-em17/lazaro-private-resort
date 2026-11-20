# v6 test notes

Automated checks: 109/109 pass (`python tests/run_checks.py`). Browser click-through (Chromium) of sidebar links, calendar, filters, date pickers, menus, logout, analytics charts, contact pop-up and guest booking search passed for Owner, Staff and Guest with no JavaScript errors.

---

# Test report

Automated: `python tests/run_checks.py` → **108 / 108 passed** (output saved in `tests/last_run_output.txt`).
Browser (Chromium, real clicks): booking form live summary, server-side validation keeping typed data, Confirm / Cancel dialogs with reason, profile menu closed by default, notification bell, hover **and** keyboard-focus tooltips on the icon rail, show/hide password, light/dark toggle (charts redraw), mobile 390 px layout (no horizontal overflow, logout reachable).

Your list of 10 tests:
1. Valid guest booking — passes (saved to DB, 2 nights × ₱2,500 = ₱5,000; owner notified)
2. Invalid dates — passes (same-day / earlier checkout, past date, garbage date, bad phone, over capacity, terms unchecked; data kept)
3. Unavailable accommodation — passes (rejected on form and API)
4. Overlapping requests — passes (confirmed overlap rejected, pending overlap flagged, second confirmation blocked, back-to-back allowed, duplicate blocked)
5. Reference generation/retrieval — passes (unique; track by phone or email; wrong contact reveals nothing)
6. Owner and Staff login — passes (+ staff blocked from owner pages, CSRF, wrong password)
7. Calendar and reservations table — passes (month navigation, search, filters, details, check-in/out, cancel, payments)
8. Analytics graphs vs database values — passes (line total = reservation count, doughnut = DB status counts)
9. Maintenance creation/updates — passes (auto-unavailable, restore on completion, action-taken required)
10. Dark/light, tooltips, bell, logout — passes in browser; structure checks automated

Not tested: real SMS/email/Facebook delivery (not part of the system), Google Fonts loading (needs internet), Safari/Firefox rendering.


## Glass v2 re-test
Automated: `python tests/run_checks.py` -> 108 / 108 passed. Browser click-through (Chromium, 85 checks): login, sidebar hide/show + persistence, rail only when sidebar hidden, every sidebar link, calendar, filters, Confirm/Decline/Check-in/Check-out dialogs, analytics tabs/ranges, maintenance, payments, staff, accommodations, profile, settings/backup, CSV export, logout, guest booking + tracking, mobile drawer and no horizontal overflow: all passed, no JavaScript errors.
