# FO Driver Check-in — GitHub Pages starter

This is a responsive static front end. GitHub Pages only hosts static files; it does not provide a secure database, private driver lookup, PIN verification, duplicate prevention across phones, or Excel synchronization. Do not upload the driver workbook, PINs, API keys or company data to this repository.

## Publish
1. Create a GitHub repository approved by Fleet Optics IT.
2. Upload `index.html`, `styles.css`, `config.js`, and `app.js` to the repository root.
3. Open repository Settings → Pages; choose Deploy from a branch, select `main` and `/ (root)`, then Save.
4. Wait for GitHub Pages to publish the static site.

A public GitHub Pages URL is accessible to anyone. The page is not operational until a secure HTTPS backend is connected.

## Required secure backend API
Set `API_BASE_URL` in `config.js` to a company-approved HTTPS backend. Required routes:
- `POST /api/checkins` body `{driverId}` (authenticated sorter session); server validates sorter credentials and active driver, generates timestamp, and atomically rejects duplicate driver check-ins for the local date.
- `GET /api/admin/summary` (supervisor authentication required)
- `GET /api/admin/drivers` (supervisor authentication required)
- `POST /api/admin/drivers` body `{driverId, name}` (supervisor authentication required)
- `DELETE /api/admin/drivers/{driverId}` (supervisor authentication required; deactivate, do not erase history)
- `GET /api/admin/arrivals?date=YYYY-MM-DD` (supervisor authentication required)

The admin endpoints must use real supervisor authentication; company Entra ID is one possible option subject to approval. The check-in endpoint must validate approved sorter credentials server-side, rate-limit requests, and never trust a sorter name or PIN supplied by browser JavaScript alone. Remembered sorter names are convenience only, not identity verification. Ask company IT to approve anonymous/guest access and the credential approach.

## Excel
Use a company-approved central data source (such as SharePoint Lists or Dataverse if licensed) as the official record, then connect Excel for reporting. Avoid having multiple phones write directly to one shared workbook because simultaneous edits can cause locking and consistency problems.

## Version 2: sign-in and numbered arrivals
The updated frontend keeps the original dashboard and adds separate sorter/supervisor sign-in, persistent sorter sessions, daily arrival list, confirmed arrival receipt, date selection, and numbered CSV exports. It remains a frontend only; no live data or working authentication is included. The driver workbook is not part of this ZIP.

### Revised backend contract (must implement before use)
All endpoints use HTTPS. Return JSON and no-store cache headers. Restrict CORS to the exact approved frontend origin. Never treat CORS as authentication. Login uses individually assigned accounts (no Microsoft account required if company approves a separate identity provider). Passwords must be securely hashed by the identity provider or backend, never returned or stored in the frontend. Apply rate limits, account revocation, session expiry, audit logs, and explicit server-side role checks.
- POST /api/auth/login: {username,password,role}; returns {token,role,displayName}. Role is "sorter" or "admin"; validate against actual account grants.
- GET /api/auth/session: authenticated; returns {role,displayName}.
- POST /api/auth/logout: revoke the bearer session; returns JSON.
- POST /api/checkins: authenticated sorter, {driverId} only. Derive sorter identity from validated account, not client input. Return {entryNumber,arrivalTime} on successful commit; use 409 for duplicate with message including original number; 404 for invalid/inactive driver.
- GET /api/checkins/today: authenticated sorter; returns {date,arrivals:[{entryNumber,maskedDriverId,arrivalTime}]}. Only minimal information; no master list/full names.
- Existing admin endpoints remain; require admin role. Arrival rows now include entryNumber and ISO timestamp with offset/UTC as arrivalTime; POST driver upsert must preserve historical snapshots.
- The sorter bearer token is remembered locally on that browser (not the password or driver list). This has token-theft risk from malicious scripts or access to the device. Use short bounded, revocable sessions, no third-party scripts, a strict Content Security Policy and explicit sign-out. Prefer a same-site secure HttpOnly cookie architecture in production if available; this requires changing the frontend auth transport. Supervisor tokens are memory-only.
- Server defines the warehouse date using its trusted clock and configured warehouse time zone. The frontend defaults to America/Toronto; confirm actual warehouse time zone before deployment.
- In a single database transaction, validate the active driver and serialize the per-day sequence allocation. Enforce UNIQUE(warehouse_date, driver_id) and UNIQUE(warehouse_date, entry_number). Commit the record and counter together, so failed requests don't consume a number. Reset by date, not by client clock. Return the committed number only. Preserve history; never reuse numbers.
- The queue refreshes every 15 seconds and after submission; it is not a guaranteed prediction of the next number.
- Test simultaneous identical IDs (one success, one conflict), different IDs (distinct sequential numbers), next-day ID (allowed, starts at 1), invalid/deactivated driver (no number), unauthorized and wrong-role requests, session expiry/revocation, and date boundary. The current package cannot execute these integration tests without a backend.
