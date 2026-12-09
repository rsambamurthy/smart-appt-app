# SmartAppt Gold — working rules

SmartAppt Gold is the apartment association product (dues, receipts, accounting, expenses, maintenance, visitors,
governance). The live product runs from the `feature/accounting-v2` branch (smartapptgold.integratatech.ai); work
branches from it and comes back to it by pull request.

## Integrata Standard (read first)

This product follows the **Integrata Standard** — `integrata-platform/STANDARD.md` and `GLOSSARY.md`
(https://github.com/rsambamurthy/integrata-platform). VendorGate is the reference implementation.

- Import the standard, never copy it: server set-up from `@integrata/server-kit`, UI from `@integrata/ui`, public API
  and webhooks from `@integrata/api-kit`. If a second product would need it, it goes into a kit first.
- Screen words and status codes come from GLOSSARY.md.
- TypeScript strict, zod on every input (zod 4, one copy shared with the kits), pg-boss for jobs, pino logs, exceljs
  (never `xlsx`), versioned migrations.
- Every change ships with tests: `cd backend && npm test` (API, vitest + supertest), `cd frontend && npm test`.

### Differences from the Integrata Standard
- **Prisma, not Drizzle.** 65 tables, versioned Prisma migrations and live data. Schema changes: edit
  `backend/prisma/schema.prisma`, then `npx prisma migrate dev --name <what>`.
  - Migrations start from `prisma/migrations/20261204000000_baseline` (generated from schema.prisma, plus the partial
    unique indexes and CHECK constraints schema.prisma can't express). The earlier history, which didn't replay on an
    empty database, is kept in `prisma/migrations-history/` for reference only — never move it back.
  - Start-up (`start.sh` → `scripts/migrate-start.js`): a database made before the baseline records it as applied
    once; then `migrate deploy`; **a failed migration stops the start** (nothing is ever marked applied without
    running); drift from schema.prisma is logged. CI builds the test database from the migrations, checks they match
    schema.prisma (`scripts/check-migrations.js`) and runs start-up against a database made before the baseline.
  - Hand-written partial indexes / CHECK constraints go in a migration; the check allows them by name.
- **CommonJS backend.** The kits are ESM; the backend loads them with `require()` (Node 22, `require(esm)`) and
  TypeScript `"module": "nodenext"`. A dynamic `import()` of our own files needs the `.js` extension.
- **The internal API is at `/api/v1`** (web and mobile apps), so it is not the standard's public API path. A public
  API, when added, goes through `@integrata/api-kit` at a separate prefix.
- **Bearer tokens, not cookies.** Sign-in is by phone (OTP / M-PIN) with RS256 access tokens in the `Authorization`
  header and refresh tokens in the body, so the kit's CSRF guard is not needed and not mounted. Staff two-step
  sign-in and "Sign in with Integrata" are the next phase.
- **Error bodies** carry the standard's `error` and `code` beside `title`, `message`, `detail`, `status` — the fields
  the web and mobile apps read today. Drop the old fields once every client reads `error`.
- **Rate limits and OTPs use Redis** (shared across instances, unlike the kit's in-memory limits). Redis is no longer
  used for jobs.
- **Mobile apps** (`frontend` Capacitor build, `mobile`, `mobile-gold` Expo) are not yet on the standard; they keep
  working against the same API.

## Where things live

- Server set-up from the kit:
  - logs: `backend/src/utils/logger.ts` (the kit's pino, the existing `logger.info('msg', meta)` call style, Gold's
    redaction of otp / token / password / account fields); `middleware/requestLog.ts` one line per request.
  - security headers, `no-store` on `/api`, `/api/health` (database check): `backend/src/app.ts`. `/health` stays for
    Railway.
  - jobs: `backend/src/jobs/queue.ts` — pg-boss through `createJobs`: `notification.dispatch` (3 tries) and the
    schedules `dues.autoGenerate`, `expenses.recurringPoll`, `expenses.provision`, `dues.reminder`,
    `tickets.slaBreach`, `visitors.qrExpiry` on IST (Asia/Kolkata); a job's "today" is `istToday()` (`config/timezone.ts`, the kit's `calendarDay`), never `new Date()` + `setHours`, because the server clock is UTC. Never `node-cron` or
    `setInterval` for business work. `runBillGenerator` stays unscheduled until it is reconciled with
    `dues.autoGenerate`.
- Access, as VendorGate: every route checks a **permission**, never a role — `can('dues.manage')`,
  `approver('expenses')`, `platformOnly` (`backend/src/middleware/permissions.ts`). The catalogue is
  `backend/src/lib/permissions.ts` (the kit's `definePermissions`). Roles are per association (`roles`, `user_roles`;
  `modules/roles`): the five built-in ones are created on first use from the old Web Menu by Role settings
  (`ensureRoles`), associations add their own, a person can hold several (`users.role` stays their main role for the
  apps), and approval levels are on roles (`approvals`). Screens: Administration → Roles (`pages/admin/RolesPage.tsx`)
  and the roles on Manage Users, built from `@integrata/ui`'s `RoleCard` / `PermissionPicker` / `RolePicker`
  (`@integrata/ui/roles.css`); the sidebar follows `GET /api/v1/system/permissions` (`hooks/usePermissions.ts`).
  Never add `requireRoles` or a role list to a route. `tests/access/parity.test.ts` checks every route against
  `tests/fixtures/access-before.json`; a new route is added there on purpose. `menu_group_config` is read only to
  create roles; drop it in a later schema change.
- New association sign-ups email the platform owner (`PLATFORM_ALERT_EMAILS`, comma-separated) with the kit's
  `newTenantAlert` — `alertPlatformOwner` in `modules/associations/associations.service.ts`, sent by `sendTextEmail`
  (SendGrid; logged instead while `SENDGRID_API_KEY` is not set). Same alert as VendorGate and Quayly.
- **Integrata Ledger** (the accounting moves there, association by association): `modules/ledger` — `ledger_links` (one
  per association: Ledger company, sealed keys, status, last migration and comparison). The platform operator prepares
  (company + keys through the API kit's `ledgerPlatform`), migrates (job `ledger.migrate`: accounts, business partners,
  every journal entry with its number and status, closed years, finish) and compares every financial year to the
  paisa (`ledgerClient` from `@integrata/api-kit`) — from the association's page (`components/ledger/LedgerCard.tsx`).
  Keys are sealed with the server kit's `secretBox` (`SECRETS_KEY`). Env: `LEDGER_URL`, `LEDGER_PLATFORM_TOKEN`,
  `SECRETS_KEY`. Status PREPARED → MIGRATING → MIGRATED / DIFFERS / FAILED → CONNECTED; until CONNECTED Gold's journal is
  the books and nothing posts to Ledger.
  - **Switch-over** (`connect`, platform operator, only when MIGRATED): Ledger keeps the books. Gold still writes its
    own journal (its screens and reports read it) and mirrors it: the database trigger `ledger_outbox_enqueue` (migration
    `20261204300000_ledger_sync`) queues every insert / change / delete of a connected association's journal entries
    and lines in `ledger_outbox` — never add a write path that skips the tables. Job `ledger.sync` (every minute)
    sends each queued entry as it now stands (`PUT /vouchers/external/:ref`, `voucherOf` shared with the migration;
    a deleted one is cancelled); Ledger replaces a changed posted voucher (`-R2`). The chart and partners follow
    Gold: a trigger (`ledger_masters_due`, migration `20261209000000_ledger_masters_follow`) marks `masters_due` on any
    change to `accounts` / `business_partners`, and the next run sends them before its entries; a refusal that can
    come from Ledger's copy being out of date (`NOT_IN_LEDGER`, `INVALID_VOUCHER`) sends them once and tries again; failures stay queued with their reason (card: waiting / not accepted
    yet). Years follow the entries. Job `ledger.compare` (02:40) compares every connected association nightly.
    "Send everything again" (`resend`) re-queues all entries and the masters. A report read from Ledger first sends
    whatever is still queued (`readFromLedger`), so it shows an entry made a moment ago.
  - **Statements from Ledger:** the trial balance, P&L, income and expenditure and balance sheet are all drawn from one
    `accountTotals` (journal.service.ts; posted entries within the dates only). For a connected association the
    totals come from Ledger (`ledgerTotals` → `GET /reports/account-totals`) on Gold's chart; if Ledger can't be
    reached Gold's copy is shown with a notice. Responses carry `books` / `booksNotice`; screens show them with
    `FiguresFrom`.
  - **Every other report from Ledger:** ledgers (one, all, sub-ledger), day book, cash / bank book, receipts and
    payments and the balance-sheet schedules read posted entries through one `postedEntries`
    (`modules/accounting/books.service.ts`): Gold's journal, or for a connected association Ledger's
    (`ledgerVouchers` → `GET /reports/vouchers`), with accounts and partners put back on Gold's records by code and
    reference. Typed-in opening balances (account / partner records) are still Gold's until posted (Opening balances, below). Never query journal lines
    directly for a report — go through `postedEntries` or `accountTotals`.
  - What staff see (anyone with `accounting.view`): `BooksBanner` above every `/accounting` screen ("Books: Integrata
    Ledger", entries on the way; wording in `frontend/src/lib/books.ts`) and Administration → Integrata Ledger
    (`/admin/ledger`, menu item `system_ledger`, the same `LedgerCard` read-only). Nothing shows without a Ledger link.
    **Open in Integrata Ledger** (`OpenInLedger`, on the banner and the card once CONNECTED): `POST /api/v1/ledger/open`
    → `openInLedger` asks Ledger (`ledgerClient.handover`, the association's key) for a one-time link for the signed-in
    person and the browser goes there; Ledger's screens are read-only and link back to the page (FRONTEND_URL + path). Typed-in openings are listed, not sent. Control accounts go to Ledger as CONTROL (1004 dues, 2004 vendors'
  dues, bank accounts) or TAG (any other head an association marks, e.g. an asset by supplier) — `partyModeOf`. A GSTIN
  Ledger refuses brings the partner in without it, listed. Tests: `tests/ledger.test.ts` (a stand-in Ledger).
- **Opening balances typed on records** (account / business-partner `opening_balance`, from the Chart of Accounts and
  the unit / vendor / bank uploads) are not entries. Accounting → Opening balances (`/accounting/opening-balances`,
  `opening-entries.service.ts`) lists them with where each goes and why one can't go (a group or control account, no
  control account for the partner's type), and posts them: one JV per opening date (reference type `TYPED_OPENINGS`,
  partners on their type's control account, the difference to 5003 / 5001) and clears the typed figures in the same
  transaction, so nothing is counted twice. Then they are ordinary entries (and reach Ledger like any other).
- Uploads of spreadsheets in the browser: one reader, `frontend/src/lib/spreadsheet.ts` (`readSheetRows`,
  `rowsAsObjects`; .xlsx through exceljs, .csv).
- Journal entries: every posting and edit checks that its accounts and business partners belong to the association
  (`assertOwnLines` in `backend/src/modules/accounting/journal.service.ts`).
- Tests: `backend/tests/` — `helpers.ts` (`society()` registers a fresh association with a treasurer, committee
  member, flats and residents; `as(user)` signs requests). Prisma's engines download from binaries.prisma.sh, so the
  tests run in CI (GitHub Actions) when that host is not reachable.
