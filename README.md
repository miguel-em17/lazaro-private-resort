# Lazaro Private Resort — Management, Booking & Business Analytics System

## Current inventory (v21 — real rooms with corrected rates)

The old sample accommodations and the legacy *Demo Family Cottage*, *Day Tour* and *Overnight* rooms were removed. The live guest inventory now has exactly three real options:

| Option | Rate | Capacity | Highlights |
|---|---:|---|---|
| **Whole Resort** | ₱20,000 per booking | **No guest limit** (`capacity = 0`) | The entire house: parking, pool, gazebo, videoke, billiards, table tennis, Wi-Fi, kubo, tables & chairs, grill, 1-gallon water dispenser, clean bathroom |
| **Ground floor** | ₱8,000 per booking | 20 guests | 2 aircon family rooms (18–20 pax), kubo without aircon, 2 CR with shampoo/conditioner/body wash, towels not included, veranda, karaoke, Wi-Fi, living/dining areas, refrigerator, microwave, rice cooker, cookwares, induction-stove formal kitchen, dirty kitchen |
| **2nd floor** | ₱10,000 per booking | 20 guests | 2 aircon family rooms (20 pax), 2 CR with shampoo/conditioner/body wash, towels not included, table & chairs, karaoke, Wi-Fi, living/dining areas, refrigerator, microwave, rice cooker, cookwares, induction-stove formal kitchen, dirty kitchen |

- **No guest limit:** the Whole Resort option stores `capacity = 0`. Validation, availability, booking forms, room cards and admin list all display **No guest limit** instead of a number.
- **Full amenities:** the exact amenity lists are stored on each accommodation and rendered alphabetically on guest pages and in the admin **Rooms & Cottages** table. Admin amenity shortcuts are sorted too.
- **Room detail redesign:** the photo slider and room information are equal 50/50 columns, with an expanded booking table underneath. The slider shows the house first, then amenity photos, and advances only with the left/right arrows — no thumbnails, captions, auto-slide, availability calendar, *Questions about this floor?* or *Good to know* block.
- **Whole Resort gallery:** the house opens the slider, followed by the eight supplied amenity photos. All nine are normalized to **1200×900** and shown in a **4:3** frame so every picture has the same size and fits without distortion.
- **Stay type:** the old *Day-use visit (no overnight stay)* checkbox is replaced by an **Overnight / Day-use** select in the booking table; Day-use hides the check-out date and shows `—` in the table.
- **Track your booking:** the menu link opens a Contact-style pop-up with booking reference + email or number. `/track` stays available as a full-page fallback, and the heading is now **Track your booking** everywhere.
- **Blue guest theme:** the guest menu, welcome banner overlay and page background are blue in both light and dark mode.
- **Data safety:** backups were taken before each write: `backups/lazaro_resort_before_real_rooms_20261125_20261125_142351.db` and `backups/lazaro_resort_before_legacy_rooms_20261125_20261125_184014.db`. Requests tied to removed rooms were kept and re-pointed to real rooms with internal notes; amounts were not rewritten.
- **Verification:** `python tests/run_ui_button_checks.py` → 39/39; compact views 24/24, history hub 17/17, original 161/161, enhancement 63/63, analytics 15/15. Live DB integrity `ok`, foreign-key violations `0`.
- **To apply to another machine:** `python tools/update_rooms_20261125.py`. Fresh databases are seeded from `lazaro_rooms.py` automatically.

## What's new in v19 (self-service reset, pay-through, safer delete and guest limits)
- **Forgot password:** the private login page links to `/forgot-password`. An active staff email receives a signed link valid for 30 minutes; the link cannot be reused after the password changes. Requests and resets are rate-limited and written to the audit log.
- **History hub reset:** both **Reset** buttons now clear every active filter, stay on the tab being viewed, and keep the other panel's revealed state.
- **Accommodation delete:** **Rooms & Cottages** has a confirmed **Delete** action. It deactivates the room (hidden from guests) but keeps reservations, photos, receipts and history; reopening the edit form restores it.
- **Pay through:** **Reservations**, reservation details and guest booking confirmations show **Cash**, the configured bank name/number and QR image, and the GCash number. The Owner sets these in **Profile → Resort information**; booking emails use the same details.
- **Guest maximum:** the per-room capacity is enforced by the booking form, room detail page, availability API and server validation. `capacity = 0` still means **No guest limit**; all requests have a safety ceiling of 500.
- **Verification:** original 161/161, enhancement 63/63, history hub 17/17, compact views 24/24, analytics 15/15 and UI/button 39/39 checks pass. Schema version is 5; older databases are backed up before the additive payment columns are added.

## What's new in v20 (single-screen guest welcome)
- **No scrolling:** the guest welcome page now fills one screen. The gallery and long *About us* block were removed from the home route, and the page height is locked to the viewport on desktop.
- **Equal halves:** the left half keeps **Lazaro Private Resort**, **Your Private Getaway**, **Check Availability** and **Explore Rooms**; the right half shows the **full six-row month grid** at once. Both columns are exactly 50/50 and never stack on the welcome route.
- **Availability popup:** **Check Availability** and any open calendar date open a modal with only the rooms that can be requested on that date. Each open room has a **Book this room** link that carries the selected date into its detail/booking page.
- **Verification:** compact views 24/24; original 161/161, enhancement 63/63, history hub 17/17, analytics 15/15 and UI/button 39/39 still pass.

## What's new in v21 (Book Now calendar, one-group bookings and compact rooms)
- **Book Now:** the availability calendar heading reads **Book Now** on one line in the resort's Playfair Display face, uppercase with a short gold underline. Its card is a theme-aware frosted glass surface (white in light mode, deep blue in dark mode), and the guest menu uses the same 44px links and logo size as the rooms page. The whole six-row month stays on one screen with no page scroll.
- **Adjacent-month dates:** the visible December 1–6 cells in the November grid are real, selectable dates. Clicking one opens the popup and offers a **Book this room** link carrying that date into the room page.
- **One group at a time:** a confirmed stay now closes every accommodation on those dates, not just the room that was booked. The calendar, `/api/day`, `/api/availability`, booking form, staff confirmation and guest confirmation all use the same resort-wide check.
- **Rooms page:** the oversized *Rooms, cottages & packages* heading is gone. The search card and room cards were compacted so all three rooms fit the viewport without scrolling at normal desktop widths.
- **Corrected rates:** Ground floor is **₱8,000** and 2nd floor is **₱10,000** per booking; Whole Resort stays ₱20,000 with no guest limit. The live catalog was updated after a timestamped backup.
- **Verification:** compact views 24/24, original 161/161 (now including a pay-through booking-email body assertion), enhancement 63/63, history hub 17/17, analytics 15/15, UI/button 39/39. Browser check: 42/42 calendar cells visible, no console errors, `/rooms` page height equals viewport.

## Auto-start the public Tailscale URL

`scripts/start_lazaro_tailscale.ps1` starts Flask if port `5000` is free, waits for Tailscale, then re-applies `tailscale funnel --bg 5000`. A shortcut named **Lazaro Tailscale Funnel** was added to the Windows Startup folder, so this runs at every logon. Public URL:

```text
https://lazaroprivateresort.tailf0af98.ts.net
```

Run it manually with `scripts/start_lazaro_tailscale.bat`. Logs go to `logs/tailscale_funnel_startup.log`, `logs/flask.out.log` and `logs/flask.err.log`. To switch back to private-only access: `tailscale funnel --https=443 off`.

## Email on the Tailscale deployment

The app reads email settings from `.env` when Flask starts. A Gmail SMTP template is already at `.env`; replace `MAIL_PASSWORD=your-google-app-password` with the 16-character **Gmail App Password** for `lazaroprivresort@gmail.com`, then run `scripts/start_lazaro_tailscale.bat` — it auto-restarts Flask when `.env` is newer than the running process. Check with `python -c "import app; print(app.mail_configured())"` → must print `True`. Tailscale only provides the URL; email still leaves this PC over the internet.

## What's new in v16 (history hub + cleaner sidebar)
- **Booking History + Activity Log combined:** open **Booking History** from the sidebar, then switch between the **Booking History** and **Activity Log** buttons inside the page.
- **No scrolling between sections:** both buttons are in-place tabs; clicking them swaps panels without a page jump or `#anchor` scroll, and the URL keeps `?tab=history` / `?tab=activity`.
- **Both records stay compact:** each section keeps its own *View All Bookings* / *Show Activity Logs* reveal, filters, pagination and Owner-only access. Staff see Booking History only.
- **Sidebar cleaned:** **Receipts**, **Activity Logs** and **Refunds** are no longer top-level sidebar links. Their focused routes (`/receipts`, `/activity`, `/refunds`) still work, and Receipts/Refunds remain available in the Payments hub.
- **Verification:** `python tests/run_history_hub_checks.py` → 13/13; original 109/109, enhancement 63/63, full-system 118/118, UI/button 18/18 and analytics 16/16 still pass. No DB change.

## What's new in v15 (better analytics dashboard)
- **KPI strip:** Booking requests, active bookings, pending review, overnight occupancy, available rooms and—for the Owner—verified collections and outstanding balance. All values animate from the same database rollup as the charts.
- **At-a-glance insights:** active booking rate, busiest month, most reserved accommodation, pending review and in-house now, with a small status-mix bar under the doughnut.
- **Clearer breakdowns:** ranked accommodation bars, footer totals on the daily/weekly/monthly tables, an occupancy badge with room-nights, and a working *Print report* button for saving the dashboard as PDF.
- **Permissions preserved:** Staff never see revenue KPIs or money charts. The original `#donutChart`, approved Rejected/Completed labels and overnight-occupancy wording are unchanged.
- **Verification:** `python tests/run_analytics_checks.py` → 16/16; `python tests/run_ui_button_checks.py` → 18/18; original 109/109, enhancement 63/63 and full-system 118/118 all still pass.

## What's new in v14 (sample rooms, working print, simpler guest nav)
- **Six sample available rooms were added in v14** — Garden Suite ₱3,200, Family Room ₱4,500, Poolside Villa ₱6,500, Barkada Room ₱2,800, Honeymoon Suite ₱7,200 and Executive Cottage ₱5,500. **Superseded in v18:** they were removed and replaced with the three real options above.
- **Working print button:** the receipt page's *Print receipt* button now calls `window.print()` directly; the *Printable view* link auto-opens the print dialog. Every Receipt action in Payments and Payment history now includes a Print button.
- **Guest navigation simplified:** *My Bookings* was removed from the public nav bar. The focused `/my-bookings` route still works for existing links and tests.
- **Payment history fixed in the hub:** the Payments dashboard now loads ledger rows even without `?show=1`; tab clicks preserve scroll position exactly.
- **Button audit:** new `python tests/run_ui_button_checks.py` → 17/17, alongside 109/109 original, 63/63 enhancement and 118/118 full-system checks.
- **Database:** additive INSERT only; no schema, password, price or status rewrite. Final DB SHA-256: `51b437320aeb65e847fd969f41951d509cf4affb446aea5f641561c6cf2fb236`.

## What's new in v13 (Payments dashboard tabs)
- **Everything in one dashboard:** Receipts and the Owner-only Refunds form/history are now tabs inside the Payments page, alongside Record payment, Revenue dashboard and Payment history.
- **No scrolling between sections:** the tab buttons switch panels in place and update `?tab=` without a page jump or anchor scroll. Refund submissions return to `/payments?tab=refunds`.
- **Focused routes kept:** `/receipts`, `/refunds`, `/revenue` and `/payment-history` still render their original focused views for bookmarks and automated checks.
- **No data change:** no migration, reset or data rewrite. Tests remain `109/109`, `63/63` and `118/118`.

## What's new in v12 (navigation consolidation)
- **Simpler sidebar:** Data Integrity Check, Inventory, Audit Trail and Login Activity are no longer top-level admin links. Their routes, permissions and full views remain available for audits and backups; only the dashboard navigation was removed.
- **One Payments page:** Payment Records, Revenue Dashboard and Payment History are combined under **Payments** (`/payments`). Record a verified collection, review Owner-only revenue totals/trends, and open the filterable payment ledger from one page. `/revenue` and `/payment-history` still render focused compatibility views.
- **No data change:** no migration, reset or data rewrite was performed. Tests remain `109/109`, `63/63` and `118/118` in the full-system harness.

## What's new in v11 (approved corrections)
- **Analytics accuracy:** `Outstanding balance` now respects the selected date range (by check-in date). Occupancy is overnight room-nights only; day-use bookings are excluded, and accommodations that are not `Available` are excluded from capacity.
- **Consistent labels:** the preserved status doughnut/chart now shows **Rejected** and **Completed** instead of raw stored `Declined` / `Checked-out`. Stored database values and the original chart element (`#donutChart`) are unchanged.
- **Navigation:** Booking History sidebar link now highlights correctly on its page. Inventory's focused view is retained but removed from the sidebar in v12.
- **Reliable email audit:** a failed status email remains marked unsent (retryable) and is audited; a successful send marks the history row handled. Plaintext SMTP login on non-SSL ports is refused.
- **Input hardening:** `NaN`/infinite values are rejected for payments, refunds, inventory quantities and accommodation prices.
- **Read-only integrity check:** visiting Data Integrity Check no longer appends an activity-log row.
- **Repository hygiene:** `.env`, `instance/secret_key` and `venv/` are now ignored and untracked from Git without deleting local files. No history rewrite was performed.
- **Tests:** `python tests/run_checks.py` → 109/109; `python tests/run_enhancement_checks.py` → 63/63.

## What's new in v10 (Additive management enhancement)
- **Private staff access:** use `/admin-access`. The old `/login` still works for existing bookmarks, but no Owner/Staff link, shortcut key, or footer hint is exposed on the public guest site. **Logout now returns guests to the public booking page `/`.**
- **Accountability:** Login Activity (`Show Activity Logs`) records successful logins, failed attempts and logouts; a consolidated read-only Audit Trail and an Owner-only Data Integrity Check are included. Audit tables are append-only.
- **Bookings:** every status change is logged with actor, time and reason. Stored values remain `Declined`/`Checked-out` (no data rewrite); the UI displays **Rejected** / **Completed**. A SQLite trigger now blocks overlapping confirmed bookings at the database level.
- **Money:** verified payments generate exactly one printable receipt each and are protected against duplicate submission. Refunds are recorded against the original payment and deducted in the Owner-only revenue panel, now inside the combined Payments page. Collections/date bases are labelled; the Analytics donut chart is preserved and v11 corrects its labels and metric definitions.
- **Show on demand:** compact summaries first; full records appear only after *Show Activity Logs*, *View All Bookings*, *View Payment History*, *View History* (guests), or *View Inventory History*. All full views include search, filters, date range and pagination.
- **Inventory:** stock items, non-negative adjustments, low-stock alerts, transaction history and a new additive `can_inventory` Staff permission.
- **Safety:** schema version 4 is additive; the live database was backed up before migration and every pre-existing row count was verified unchanged. All timestamps now use `Asia/Manila`.
- **Tests:** `python tests/run_checks.py` → 109/109; `python tests/run_enhancement_checks.py` → 49/49 for v10 (63/63 after v11). See `TEST_REPORT.md`, `ENHANCEMENTS.md`, and `MIGRATION_AND_RESTORE.md`.
- **Final delivery:** `FINAL_DELIVERY.md` contains the delivery inventory, installation/run, migration, backup/recovery, testing and limitations.

## What's new in v6 (Premium Dark Tropical Glass)
- **One design system**: `static/lazaro.css` (tokens + all components) replaces `premium.css`; the old HUD frames, dashed/animated turquoise strips, corner brackets and particles were removed. The cursor-follow glow was removed as well.
- **Fixed brand logo** (`static/lazaro-logo.png`, background cleaned) used in sidebar, login, guest nav, hero and opening animation. It no longer depends on an uploaded image (the logo upload field was removed from Profile).
- **Guest view**: jungle opening animation (logo plaque, progress bar, RELAX · UNWIND · RECONNECT), dark theme by default, "Availability" nav link removed, **Contact** opens a pop-up with the resort's phone, Facebook page, email and address (fill them in under Profile → Resort information), bottom "Contact & location" card removed, **Track your booking** opens as a pop-up (full-page `/track` fallback kept).
- **Themed date picker** replaces the plain browser calendar everywhere (guest Rooms search, Reservations, Maintenance, Reports, Analytics). Real `<input type="date">` values are kept.
- **Owner / Staff**: Reservations is its own page (search, status/accommodation dropdowns, date range; no status link counters); Analytics shows the animated charts first (monthly trends, status doughnut, payment trends, payment methods, accommodation performance, count-up numbers) with live period filter; Maintenance status counters removed (status is now a filter dropdown); Rooms & Cottages uses a landscape form with the list below; Reports & Exports redesigned with summary cards. Log out is available at the bottom of the admin sidebar; the single logout control is intentional.
- Tests: `python tests/run_checks.py` → 109/109.


Flask + SQLite web system. Guests book **without an account**; Staff and Owner use one dashboard with three destinations: **Calendar & Bookings, Analytics, Maintenance**.

## What's new in v4 (Glass + Premium)
- **Frosted-glass design** over a blurred resort photo with a slow aurora; same cyan HUD theme in dark and light mode.
- **Opening animation** (logo ring, letter reveal, progress bar, curtain open) once per browser session. Click or press Esc to skip.
- **Room page** (`/rooms/<id>`): photo gallery with thumbnails and full-view, about, amenities, good-to-know, availability calendar (click check-in/check-out) and a live price box with a single *Book This Room* button. Room cards now have one button: *View Room*, so guests see the details before booking.
- **Owner can change pictures**: *Profile → Guest homepage pictures* (hero slideshow on the guest website), and *Rooms & Cottages → Edit → More photos* (room gallery, make-main, remove).
- **Cleaner controls**: no duplicate buttons (sidebar has no Account section; Logout is in the sidebar only).
- New table `accommodation_photos` is created automatically on first start; existing data is untouched.

## What's new in v3.1
- **Guest calendar is interactive**: click any open date (or *Check Availability*) to list the rooms available on that date with a Book Now button (`/api/day`, `static/guest.js`). The "Available" badge beside each room was removed.
- **Owner & Staff**: the menu button is again **Hide sidebar / Show sidebar** (open by default on desktop, remembered).
- **Motion pack** (`static/fx.js` + end of `static/theme.css`): scroll reveals, running-light frames, Ken Burns hero with scan line, neon title, calendar cell wave, page fade transitions and drifting particles. Cursor glow, button ripples and card tilt were removed. All disabled when the OS requests reduced motion.

## What's new in this version (HUD theme v3)
- **New theme** (`static/theme.css`, loaded after `style.css`): neon-cyan HUD frames in dark mode, sky-blue + tropical leaves in light mode; Playfair Display headings with Inter body text; subtle page/frame/button animations (disabled when the OS asks for reduced motion).
- **Guest home**: removed "How booking works", the promo feature cards and the old Check-in/Check-out/Guests filter bar. Only the hero and the large Availability Calendar remain (plus Gallery/Contact). The old "Find your space" room grid was removed too — rooms open from **Explore Rooms** in the hero or the **Rooms** link in the top nav. *Check Availability* jumps straight to the calendar.
- **Owner & Staff**: sidebar is always visible on desktop (no "Hide sidebar" text; icon-only menu button on phones). Logout stays at the bottom of the sidebar. Removed the summary counters on Calendar & Bookings and the stat cards on Analytics. Revenue/collection columns in Analytics summaries are now Owner-only.

## What's new in this version (glass v2)
- **Hide / Show sidebar**: one button at the top-left of every admin page. The sidebar starts hidden (full-width workspace) and remembers your choice on desktop. On phones it opens as a drawer. To make it open by default, change `'open'` handling in `static/app.js` / the head script in `templates/base.html`.
- **No duplicate buttons**: the right-side icon rail on the dashboard only shows while the sidebar is hidden; repeated filters, Reset/Cancel/Report buttons and shortcut links were removed.
- **Glass theme**: aurora background, floating glass sidebar, glowing buttons; light and dark mode.
- **Details added**: dashboard greeting + today's KPIs (pending, arriving, departing, in-house); guest home "Why stay with us" and "How booking works"; resort-photo login page.
- Fixes: peso amounts no longer wrap in Analytics, upload limit now matches the 5 MB message, duplicate Analytics snapshot cards removed.

## Quick start
1. Install Python 3.10+.
2. Windows: double-click `run_windows.bat`. Mac/Linux: `./run_mac_linux.sh`.
3. Open http://127.0.0.1:5000 (guests) and http://127.0.0.1:5000/admin-access (Staff/Owner private login; `/login` still works as a compatibility alias).

## Run (Windows)
1. Extract the ZIP and open the folder in VS Code.
2. Double-click `run_windows.bat` (or run `python -m venv .venv`, `.venv\Scripts\activate`, `python -m pip install -r requirements.txt`, `python app.py`).
3. Open http://127.0.0.1:5000 — guest site. Staff/Owner: http://127.0.0.1:5000/admin-access
(Mac/Linux: `./run_mac_linux.sh`)

## Accounts
- Your existing Owner account in `lazaro_resort.db` was **kept** (same email and password as before).
- Forgot the password? `python tools/reset_owner_password.py`
- A brand-new database (created on first run) starts with `owner@lazaro.local` / `Owner123!` — change it in *Account Settings* right away. No credentials are shown on the login page. The live database is git-ignored and is not published.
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
| Analytics: monthly line graph, status doughnut (all 6 statuses), snapshot cards (cancelled, available accommodations, outstanding, collected, occupancy), date-range filter, daily/weekly/monthly summaries, no "profit" | `analytics.html`, `charts.js` (Chart.js CDN with dependency-free offline SVG fallback) |
| Maintenance: list, date, affected item, description, priority, assigned staff, Pending / In Progress / Completed, action taken, completion date, mark accommodation unavailable (auto-restored when completed), filters, who updated | `maintenance.html` |
| Account and Resort Profile (one page), Account Settings last in navigation, Saved Info removed | `profile.html`, `settings.html` |
| Roles: Guest / Staff / Owner, permissions, CSRF protection, login rate-limit, hashed passwords | `app.py` |
| Notifications + activity log | bookings, status changes, payments, maintenance, arrivals/departures; Owner sees *Activity Logs*, *Login Activity*, *Audit Trail* and *Data Integrity Check* |
| Login activity / show-on-demand history / receipts / refunds / revenue / inventory | `lazaro_enhancements.py` + templates `login_activity*.html`, `booking_history.html`, `payment_history.html`, `my_bookings.html`, `inventory.html`, `receipts.html`, `receipt.html`, `refunds.html`, `revenue.html`, `audit_trail.html`, `integrity_check.html` |
| Database in ZIP, auto-init, upgrade keeps data, backup before upgrade | `init_db()`; backups in `backups/`; Owner can also *Create backup now* in Account Settings |
| Bug fixes | calendar `TypeError` (day items were read from `dict.items`), booking errors, overlap/date logic (day-use overlap was never detected), amount ignoring nights/guests, public leak of other guests' references, missing logout, etc. |

## Decisions you may want to know about
- **Pending overlaps:** two guests may both *request* the same dates (staff see a "Date conflict" flag). Only one can be **Confirmed**; confirming a second one is blocked. Overlap with a *Confirmed/Checked-in* booking is rejected immediately.
- **Pricing** follows the accommodation's rate unit: `per booking` (flat), `per night` (× nights), `per person` (× guests), `per person per night`. No other charges exist in the database, so none are added.
- **Staff access:** Staff get Calendar & Bookings, Analytics and Maintenance. Money figures in Analytics need the *payments* permission. Guest phone/email need *guest records* permission (otherwise masked). Reports, Payments (unless granted), Rooms, Staff and Activity Logs are Owner-only.
- Retired pages (`/favorites`, `/ongoing`, `/pictures`) redirect to the dashboard / Account and Resort Profile. Existing data tables were not deleted.
- Automatic SMS / Facebook messages are **not** included. Email **is** included (see "Email (booking notifications)" below); SMS/Facebook remain a separate integration, as your PDF says.
- Pages work offline; Google Fonts and Chart.js may load from CDNs when online, with system fonts and dependency-free SVG charts as fallbacks.

## Email (booking notifications)
Lazaro can now **send an email on every new booking** - a confirmation to the guest, and a new-booking alert to the Owner plus Staff with the *Calendar & Bookings* permission.

Two providers are supported: `EMAIL_PROVIDER=smtp` (Gmail, for local/paid hosting) and `EMAIL_PROVIDER=resend` (HTTPS API, for Render's Free plan, which blocks SMTP ports 465/587). On Render, use Resend with a verified sending domain; see `DEPLOY_RENDER.md`.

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
- `python tests/run_checks.py` runs the 109 original regression checks; `python tests/run_enhancement_checks.py` runs 63 checks (49 v10 + 14 v11). Both use a throw-away database (see `TEST_REPORT.md`).

Before showing this to the client, replace the DEMO accommodation, rates, photos, contacts and policies with verified Lazaro Private Resort information (Rooms & Cottages, Account and Resort Profile).
