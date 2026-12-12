# Canteen-Manager Security Audit

Scope: `server/`, `shared/`, `client/src/` of the uploaded `Canteen-Manager-main` zip.
Date: 2026-12-12. Static review only (dependencies could not be installed in this sandbox and the live host was not reachable from here).

Severity scale: **Critical** = exploitable now by any logged-in user, **High** = data leak or privilege escalation with normal access, **Medium** = needs a specific precondition, **Low** = defence in depth.

---

## Fixed in this delivery

### 1. Session secret had a hardcoded fallback (High, FIXED)
`server/index.ts:119` used `process.env.SESSION_SECRET || "kpf-delay-cash-expanse-secret"`.
Anyone who read the repo could forge a signed session cookie for any user id, including `admin`. Session cookies are also `sameSite: none` in production, so a forged cookie works from any origin.

Fix applied:
- Production now refuses to boot unless `SESSION_SECRET` is set and at least 32 chars (`server/index.ts`, new guard before `dbReady`).
- Non-production keeps a clearly-labelled dev-only fallback.
- Action for you: set `SESSION_SECRET` in Render → Environment. Generate with
  `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
  Rotating it logs every user out once.

### 2. Employee endpoints leaked and modified other clients' records (High, FIXED)
`GET /api/employees/:id`, `PUT /api/employees/:id`, `DELETE /api/employees/:id`, `PUT /api/employees/:id/face` and `GET /api/employees/:id/webauthn/credentials` only checked `requirePermission("labour_employee_master")`. A non-admin user scoped to client A could read, edit, delete, re-enrol the fingerprint of, or enumerate WebAuthn credentials for **any** employee of client B by incrementing the id. The list route `GET /api/employees` and the photo route already scoped correctly, so this was an inconsistency, not a design choice.

Fix applied: new `mayAccessEmployee(req, emp)` guard in `server/routes.ts`, applied to all five routes. `PUT /api/employees/:id` also refuses to change `clientName` for non-admins (that was the way to move a record into or out of your scope).

`GET /api/employees/face-descriptors` was also taking `clientName` straight from the query string; it now goes through `effectiveClientName`, so a non-admin can only pull descriptors for their own client.

### 3. Stored XSS in the print/QR/card output (High, FIXED)
`client/src/pages/employee-master.tsx` builds HTML strings and writes them into a new window with `document.write`. Several interpolations were raw employee fields: `emp.name`, `emp.employeeCode`, `emp.clientName`, `emp.fatherName`, `emp.designation`, `emp.skills`, `emp.mobile`, `emp.esicNo`, `emp.uanNo`, `emp.weeklyOffDay`, `emp.dailyRate`, plus the `clientLabel` filter value. An employee record imported from a spreadsheet containing `<img src=x onerror=...>` executed in the operator's origin when they printed the week-of report or the QR sheet. That origin has the session cookie, so it is full account takeover for whoever prints.

Fix applied: every one of those interpolations now runs through the existing `escapeHtml` helper. The employee-card path (`renderEmployeeCardSides`) was already escaping correctly and was left alone.

---

## Open findings — ranked, needs your decision

### 4. Admin PIN is stored in plaintext with a default of `1234` (High)
`shared/schema.ts:637` `adminPin varchar default "1234"`, `server/storage.ts:993` seeds `"1234"`, `verifyAdminPin` compares raw strings. The PIN gates master-data configuration (`server/routes.ts:590`) and PIN change (`:603`).

Impact: anyone who knows the default can open the admin panel settings of an install that never changed it, and the PIN is readable by anyone with DB access or a DB backup.

Fix: bcrypt-hash the PIN (reuse `bcryptjs`, already a dependency), force a change on first login, add an attempt counter with a lockout. Needs a migration and a UI change, so I did not apply it silently.

### 5. No rate limiting anywhere (High)
Login (`/api/auth/login`), WebAuthn challenge, and `POST /api/auth/change-password` accept unlimited attempts. Passwords are bcrypt cost 10, so online guessing is slow but unattended, and the kiosk token is compared with `!==` (`server/routes.ts:1850`), which is not constant-time.

Fix: `express-rate-limit` on `/api/auth/*` (e.g. 10 attempts / 15 min / IP + username), and `crypto.timingSafeEqual` for the kiosk token. `express-rate-limit` is not in `package.json`, so this needs a dependency add.

### 6. 156 handlers echo `err.message` to the client (Medium)
`res.status(500).json({ message: err.message })` appears throughout `server/routes.ts`. SQL errors, constraint names, and driver strings reach the browser. That is how the route at `:1660` was written, and the pattern spread.

Fix: one error middleware that logs the real error and returns a generic message; keep `err.message` only for the deliberate `4xx` paths.

### 7. No security headers (Medium)
No `helmet`, so no `X-Content-Type-Options`, no `Referrer-Policy`, no CSP, no HSTS. Combined with finding 3 this was what made stored XSS easy to exploit.

Fix: `helmet()` with a CSP that allows the app's own assets, or at minimum `nosniff`, `frame-ancestors 'none'`, `Referrer-Policy: same-origin`.

### 8. No CSRF protection (Medium)
Cookie session + `sameSite: "none"` in production. State-changing routes accept `application/json` bodies only, which blocks classic form CSRF, but there is no `Origin`/`Referer` check and no CSRF token, and `sameSite: none` means the cookie is sent cross-site.

Fix: block state-changing requests whose `Origin` is not in `CORS_ALLOWED_ORIGINS`. Cheap, no dependency. The `sameSite: none` choice exists because the client is also served from GitHub Pages — switching to `lax` plus a same-origin deployment removes the need entirely.

### 9. Employee PII travels in a list response and in exports (Medium)
`GET /api/employees` returns whole rows including `aadhaarNo`, `panNo`, `accountNo`, `ifscCode`, `bankName`. The page also exports all of them to Excel. That is probably intended for HR staff, but it means anyone holding `labour_employee_master` sees full bank and government IDs.

Fix: split into a summary projection for the list and a detail endpoint for the full record, and gate Aadhaar/PAN/bank behind an extra permission or a re-auth prompt. Product decision, left open.

### 10. `ADMIN_BOOTSTRAP_PASSWORD` has no strength check (Low)
`server/storage.ts:1216` hashes whatever is in the env var. The dev branch still hardcodes `admin123` (`:1241`), which is fine as a dev default but should be loud in logs.

### 11. Photo payload limit vs. body limit (Low)
Photos are validated to `1_400_000` chars (about 1 MB decoded) but `express.json` allows `15mb`. Other routes can therefore accept 15 MB bodies. Lower the global limit and raise it only on the photo routes if needed.

### 12. Dependencies worth inspecting (informational)
`@whiskeysockets/baileys`, `face-api.js`, `html2canvas`, `jspdf`, `xlsx` (aliased to `@e965/xlsx`). `xlsx` is aliased because the npm-published `xlsx` had a prototype-pollution advisory; the alias is the right move, but pin it and confirm the version. `npm audit` could not run in this sandbox.

---

## What was checked and looks fine

- Password login uses `bcrypt.compare`, has a Zod-parsed body, and the change-password handler enforces a real policy (10–72 chars, mixed classes, no username).
- Session cookie is `httpOnly`, `secure` in production, and sessions live in MySQL, not memory.
- `seedAdminUser` refuses to create a default admin outside dev/test unless `ADMIN_BOOTSTRAP_PASSWORD` is set.
- WebAuthn uses `@simplewebauthn/server` with `requireUserVerification: true` and persists the counter (replay protection).
- Kiosk routes fail closed when `KIOSK_SECRET` is unset.
- Most raw SQL uses `?` placeholders; the `WHERE` builder in `/api/canteen-coupons` and friends parameterises values and allow-lists the column names, so no injection was found in the paths reviewed.
- `requirePermission` re-reads the user from the DB on each request, so permission revocation is immediate.
- `escapeHtml` already existed, and the card renderer, the employee print sheet, and the Excel path already used it — the gaps were only in the neighbouring functions.

## Suggested order of work

1. Set `SESSION_SECRET` in Render and redeploy (the boot guard now forces it).
2. Ship the fixes in this delivery; smoke-test the five employee routes as a non-admin user.
3. Rate-limit `/api/auth/*`, hash the admin PIN.
4. Add `helmet` and an `Origin` check for state-changing requests.
5. Centralise error responses.
6. Split the employee list projection from the detail projection.
