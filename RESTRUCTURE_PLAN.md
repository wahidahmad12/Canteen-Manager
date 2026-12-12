# Canteen-Manager Restructure Plan

Current shape: 363 routes in one `server/routes.ts` (4,600+ lines), 333 methods in one `server/storage.ts` (5,100+ lines), 64 client pages with the biggest (`date-entry-tab.tsx`) at 9,359 lines. The app works; the problem is that every feature shares one giant closure, so a change to `employee-master` means loading the whole file, and there is no seam for tests beyond the few `*.test.ts` files that already exist.

Goal: feature-sliced modules with the same URL surface, so nothing breaks and each slice is testable alone. Migration is incremental — one slice at a time, app runnable after every step.

## Server layout

```
server/
  index.ts                 # boot only: env guards, session, error middleware (already trimmed)
  db.ts                    # unchanged: pool + drizzle
  app.ts                   # NEW: buildExpressApp() — cors, static, parsers, session; index.ts calls it
  errors.ts                # NEW: HttpError class + one error handler returning generic 500s
  middleware/
    auth.ts                # requireAuth, requireAdmin, requirePermission, loadLiveUser
    client-scope.ts        # effectiveClientName, mayAccessEmployee, salesClientScope
    kiosk.ts               # requireKioskToken with timingSafeEqual
    rate-limit.ts          # NEW: express-rate-limit on /api/auth/*
  modules/
    employees/
      routes.ts            # the employee CRUD + import + photo + face + webauthn-cred routes
      storage.ts           # employee-only storage methods
      validation.ts        # photo regex, employee zod schemas (shared with import)
    auth/
      routes.ts            # login, change-password, webauthn login/register
    attendance/            # kiosk + daily attendance + muster roll
    payroll/               # salary, wage rates, slips, leave, fines, advances, overtime
    sales/                 # invoices, purchase orders, pankaj report, dashboard
    canteen/               # coupons, meals, menu, inventory, BOM, P&L
    compliance/            # forms XIII–XXIII, bonus/half-yearly returns, EPFO/ESIC, letters
    admin/                 # users, clients, vendors, items, admin PIN
  whatsapp/               # bot + slip items + message selection (already separate files)
  storage.ts              # becomes a thin aggregator that composes module storages
  routes.ts               # deleted; registerRoutes becomes a loop over module register functions
```

Convention each module follows:

```ts
// server/modules/employees/routes.ts
export function registerEmployeeRoutes(app: Express, deps: { storage: EmployeeStorage }) {
  app.get("/api/employees", requirePermission("labour_employee_master"), async (req, res) => { ... });
}
```

`server/routes.ts` keeps a temporary `registerRoutes` that calls each module in order; delete files only when their slice is fully moved. The `@shared/permissions` `API_TAB_RULES` mapping stays the source of truth for which permission a path needs — modules just call `requirePermission("tab_key")` and the mapping still resolves method-specific keys.

## Client layout

The 1,534-line `employee-master.tsx` splits along the seams the file already has:

```
client/src/pages/employee-master/
  index.tsx                # page shell: filters, table, mobile cards, selection state
  employee-form-dialog.tsx # the add/edit dialog + photo encode/preview
  employee-table.tsx       # desktop table + selection checkboxes
  employee-card.tsx        # renderEmployeeCardSides + print helpers (already escaping correctly)
  print-documents.ts       # week-of report, master print, QR sheet — pure HTML builders, testable
  use-employee-mutations.ts# the four react-query mutations + invalidation
  qr-dialog.tsx            # QR preview + PNG download
```

`print-documents.ts` becomes the highest-value extraction: it takes `(employees, options)` and returns an HTML string, so the escaping rules get unit tests instead of living in a 1,500-line component. Keep `escapeHtml` in `client/src/lib/html.ts` and import it everywhere.

Apply the same pattern later to `date-entry-tab.tsx` (9,359 lines — split per client tab first: UBL, Unichem, Cipla, HUL) and `sales-invoice.tsx` (3,540 — table, dialog, payment history, dashboard are already visually separate).

## Migration order (each step is shippable)

1. **Error middleware first** (`server/errors.ts`). It unblocks every later move because module handlers can start throwing `HttpError` instead of `try/catch` + `err.message` echoes (this also closes audit finding 6).
2. **Move middleware out** (`server/middleware/*`). Pure cut-and-paste, no behaviour change.
3. **Employees module** (the page you asked about): routes + storage + validation. Run the existing `server/employee-import-routes.test.ts` and `server/change-password.test.ts` after.
4. **Auth module** next: it is small and everything else depends on it.
5. Remaining modules one PR each, biggest risk last (payroll, sales).
6. Client `employee-master/` split, then the other two big pages.
7. Delete `server/routes.ts` and the module-less `storage.ts` body once empty.

## Verification per step

- `npm run check` (tsc) green.
- `npm test` green (the repo already ships vitest-style `*.test.ts` files for the moved areas).
- Manual smoke: login, employee list, add/edit employee, print card, week-of report, QR sheet.
- `npm run build` and a Render deploy of the bundle.

## Things to decide before step 3

- Do you want the PII projection split now (audit finding 9)? It changes what the list endpoint returns, so the client table needs the detail endpoint anyway — cheapest to do inside the employees module move.
- Rate limiting needs `express-rate-limit` in `package.json` (audit finding 5) — approve the dependency add.
- `sameSite: none` + GitHub Pages origin: keep cross-origin cookies, or move the client onto the Render domain and switch to `lax` (audit finding 8)? The latter kills the CSRF surface and the CORS config together.
