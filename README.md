# Lazaro Private Resort — Management, Booking & Business Analytics System

## What's new in v6 (Premium Dark Tropical Glass)
- **One design system**: `static/lazaro.css` (tokens + all components) replaces `premium.css`; the old HUD frames, dashed/animated turquoise strips, corner brackets, particles and the big cursor glow were removed. Cursor glow is now small and subtle.
- **Fixed brand logo** (`static/lazaro-logo.png`, background cleaned) used in sidebar, login, guest nav, hero and opening animation. It no longer depends on an uploaded image (the logo upload field was removed from Profile).
- **Guest view**: jungle opening animation (logo plaque, progress bar, RELAX · UNWIND · RECONNECT), dark theme by default, "Availability" nav link removed, **Contact** opens a pop-up with the resort's phone, Facebook page, email and address (fill them in under Profile → Resort information), bottom "Contact & location" card removed, restyled Track Booking page.
- **Themed date picker** replaces the plain browser calendar everywhere (guest Rooms search, Reservations, Maintenance, Reports, Analytics). Real `<input type="date">` values are kept.
- **Owner / Staff**: Reservations is its own page (search, status/accommodation dropdowns, date range; no status link counters); Analytics shows the animated charts first (monthly trends, status doughnut, payment trends, payment methods, accommodation performance, count-up numbers) with live period filter; Maintenance status counters removed (status is now a filter dropdown); Rooms & Cottages uses a landscape form with the list below; Reports & Exports redesigned with summary cards. Log out is always available (sidebar, top bar when the sidebar is hidden, and the profile menu).
- Tests: `python tests/run_checks.py` → 109/109.


Flask + SQLite web system. Guests book **without an account**; Staff and Owner use one dashboard with three destinations: **Calendar & Bookings, Analytics, Maintenance**.

## What's new in v4 (Glass + Premium)
- **Frosted-glass design** over a blurred resort photo with a slow aurora; same cyan HUD theme in dark and light mode.
- **Opening animation** (logo ring, letter reveal, progress bar, curtain open) once per browser session. Click or press Esc to skip.
- **Room page** (`/rooms/<id>`): photo gallery with thumbnails and full-view, about, amenities, good-to-know, availability calendar (click check-in/check-out) and a live price box with a single *Book This Room* button. Room cards now have one button: *View Room*, so guests see the details before booking.
- **Owner can change pictures**: *Profile → Guest homepage pictures* (hero slideshow on the guest website), and *Rooms & Cottages → Edit → More photos* (room gallery, make-main, remove).
- **Cleaner controls**: no duplicate buttons (sidebar has no Account section; Logout is in the sidebar, and in the top bar only while the sidebar is hidden).
- New table `accommodation_photos` is created automatically on first start; existing data is untouched.

## What's new in v3.1
- **Guest calendar is interactive**: click any open date (or *Check Availability*) to list the rooms available on that date with a Book Now button (`/api/day`, `static/guest.js`). The "Available" badge beside each room was removed.
- **Owner & Staff**: the menu button is again **Hide sidebar / Show sidebar** (open by default on desktop, remembered).
- **Motion pack** (`static/fx.js` + end of `static/theme.css`): scroll reveals, running-light frames, Ken Burns hero with scan line, neon title, calendar cell wave, button ripple, card tilt, page fade transitions, drifting particles and cursor glow. All disabled when the OS requests reduced motion.

## What's new in this version (HUD theme v3)
- **New theme** (`static/theme.css`, loaded after `style.css`): neon-cyan HUD frames in dark mode, sky-blue + tropical leaves in light mode; Montserrat headings; subtle page/frame/button animations (disabled when the OS asks for reduced motion).
- **Guest home**: removed "How booking works", the promo feature cards and the old Check-in/Check-out/Guests filter bar. Only the hero, the large Availability Calendar and "Find your space" remain (plus Gallery/Contact). *Check Availability* jumps straight to the calendar, followed by the rooms.
- **Owner & Staff**: sidebar is always visible on desktop (no "Hide sidebar" text; icon-only menu button on phones). Logout stays at the bottom of the sidebar and is also in the profile menu. Removed the summary counters on Calendar & Bookings and the stat cards on Analytics. Revenue/collection columns in Analytics summaries are now Owner-only.

## What's new in this version (glass v2)
- **Hide / Show sidebar**: one button at the top-left of every admin page. The sidebar starts hidden (full-width workspace) and remembers your choice on desktop. On phones it opens as a drawer. To make it open by default, change `'open'` handling in `static/app.js` / the head script in `templates/base.html`.
- **No duplicate buttons**: the right-side icon rail on the dashboard only shows while the sidebar is hidden; repeated filters, Reset/Cancel/Report buttons and shortcut links were removed.
- **Glass theme**: aurora background, floating glass sidebar, glowing buttons; light and dark mode.
- **Details added**: dashboard greeting + today's KPIs (pending, arriving, departing, in-house); guest home "Why stay with us" and "How booking works"; resort-photo login page.
- Fixes: peso amounts no longer wrap in Analytics, upload limit now matches the 5 MB message, duplicate Analytics snapshot cards removed.

## Quick start
1. Install Python 3.10+.
2. Windows: double-click `run_windows.bat`. Mac/Linux: `./run_mac_linux.sh`.
3. Open http://127.0.0.1:5000 (guests) and http://127.0.0.1:5000/login (Staff/Owner).

## Run (Windows)
1. Extract the ZIP and open the folder in VS Code.
2. Double-click `run_windows.bat` (or run `python -m venv .venv`, `.venv\Scripts\activate`, `python -m pip install -r requirements.txt`, `python app.py`).
3. Open http://127.0.0.1:5000 — guest site. Staff/Owner: http://127.0.0.1:5000/login
(Mac/Linux: `./run_mac_linux.sh`)

## Accounts
- Your existing Owner account in `lazaro_resort.db` was **kept** (same email and password as before).
- Forgot the password? `python tools/reset_owner_password.py`
- A brand-new database (if you delete `lazaro_resort.db`) starts with `owner@lazaro.local` / `Owner123!` — change it in *Account Settings* right away. No credentials are shown on the login page.
- Create Staff accounts in *Staff Management* (Owner only).

## What was done (mapped to your requirements PDF)
| Requirement | Where / how |
|---|---|
| Glassmorphism, light + dark, responsive | `static/style.css` (one design system, CSS variables); theme saved in localStorage; charts follow the theme |
| Notification bell, profile dropdown hidden by default, logout always at sidebar bottom, show/hide password | `templates/base.html`, `static/app.js` |
| Guest: no registration/login, home, accommodations (search/filter), details, booking form, summary, confirmation, tracking | `/`, `/rooms`, `/rooms/<id>`, `/book`, `/booking/<ref>`, `/track` |
| Booking validation + availability (accommodation × dates), no overlapping confirmed bookings, Pending conflicts flagged, errors keep entered data, unique reference, correct totals | `validate_booking`, `find_conflicts`, `compute_amount` in `app.py`; live check via `/api/availability` |
| 3 dashboard destinations, right-side icon rail (labels on hover **and** keyboard focus), no shortcut cards | `dashboard.html` + CSS `.icon-rail` |
| Calendar (month nav, booked-date indicators, click a date → reservation details), reservations table with guest info, search/filter, View/Confirm/Decline/Cancel/Check-in/Check-out by status and permission | `dashboard.html`, `dashboard.js` |
| Analytics: monthly line graph, status doughnut (all 6 statuses), snapshot cards (cancelled, available accommodations, outstanding, collected, occupancy), date-range filter, daily/weekly/monthly summaries, no "profit" | `analytics.html`, `charts.js` (offline SVG charts, no CDN) |
| Maintenance: list, date, affected item, description, priority, assigned staff, Pending / In Progress / Completed, action taken, completion date, mark accommodation unavailable (auto-restored when completed), filters, who updated | `maintenance.html` |
| Account and Resort Profile (one page), Account Settings last in navigation, Saved Info removed | `profile.html`, `settings.html` |
| Roles: Guest / Staff / Owner, permissions, CSRF protection, login rate-limit, hashed passwords | `app.py` |
| Notifications + activity log | bookings, status changes, payments, maintenance, arrivals/departures; Owner sees *Activity Logs* |
| Database in ZIP, auto-init, upgrade keeps data, backup before upgrade | `init_db()`; backups in `backups/`; Owner can also *Create backup now* in Account Settings |
| Bug fixes | calendar `TypeError` (day items were read from `dict.items`), booking errors, overlap/date logic (day-use overlap was never detected), amount ignoring nights/guests, public leak of other guests' references, missing logout, etc. |

## Decisions you may want to know about
- **Pending overlaps:** two guests may both *request* the same dates (staff see a "Date conflict" flag). Only one can be **Confirmed**; confirming a second one is blocked. Overlap with a *Confirmed/Checked-in* booking is rejected immediately.
- **Pricing** follows the accommodation's rate unit: `per booking` (flat), `per night` (× nights), `per person` (× guests), `per person per night`. No other charges exist in the database, so none are added.
- **Staff access:** Staff get Calendar & Bookings, Analytics and Maintenance. Money figures in Analytics need the *payments* permission. Guest phone/email need *guest records* permission (otherwise masked). Reports, Payments (unless granted), Rooms, Staff and Activity Logs are Owner-only.
- Retired pages (`/favorites`, `/ongoing`, `/pictures`) redirect to the dashboard / Account and Resort Profile. Existing data tables were not deleted.
- Automatic SMS / Facebook messages are **not** included. Email **is** included (see "Email (booking notifications)" below); SMS/Facebook remain a separate integration, as your PDF says.
- Pages work offline; only the Google Fonts are loaded from the internet (system fonts are the fallback).

## Email (booking notifications)
Lazaro can now **send an email on every new booking** - a confirmation to the guest, and a new-booking alert to the Owner plus Staff with the *Calendar & Bookings* permission.

1. Copy `.env.example` to `.env` and fill in your Gmail details. Use a **Google App Password** (Google Account > Security > 2-Step Verification > App passwords), not your normal password. Port 587 uses TLS; port 465 uses SSL automatically.
2. Restart the app (`run_windows.bat` / `python app.py`).
3. Verify with `python tools/test_email.py you@example.com` - it sends a test message using the same settings.

Notes:
- If `.env` is missing or still has the placeholder values, bookings work exactly as before and emails are silently skipped (logged as `Email skipped`).
- Email sending never blocks or fails a booking; any SMTP error is logged and the guest still sees the confirmation page.
- Emails are plain text (reference, accommodation, dates, guests, estimated total, tracking instructions) and go to the guest address entered in the booking form.
- `.env` is git-ignored; never commit or share it.

## Optional tools
- `python tools/seed_demo.py` adds clearly-labelled DEMO reservations/payments/maintenance so Analytics can be demonstrated; `python tools/seed_demo.py --clear` removes only those. (The shipped database contains **no** demo data.)
- `python tests/run_checks.py` runs the 108 automated checks on a throw-away database (see `TEST_REPORT.md`).

Before showing this to the client, replace the DEMO accommodation, rates, photos, contacts and policies with verified Lazaro Private Resort information (Rooms & Cottages, Account and Resort Profile).
