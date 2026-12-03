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
  - The migration history does not replay on an empty database (a later migration uses a type made outside it), and
    `start.sh` baselines every migration as applied when `migrate deploy` fails. CI reports the replay as a known issue;
    tests build their database with `prisma db push`. To fix before the next schema change.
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
- Access: every route checks a **permission**, never a role — `can('dues.manage')`, `approver('expenses')`,
  `platformOnly` (`backend/src/middleware/permissions.ts`). The catalogue is `backend/src/lib/permissions.ts` (the kit's
  `definePermissions`): codes, the built-in roles' defaults, and which Web Menu item switches each permission
  (`rolePermissions`). Screens read `GET /api/v1/system/permissions`. Never add `requireRoles` or a role list to a route.
  `tests/access/parity.test.ts` checks every route against `tests/fixtures/access-before.json`; a new route is added
  there on purpose. Until Administration → Roles exists, Web Menu by Role is how an association changes a role.
- Uploads of spreadsheets in the browser: one reader, `frontend/src/lib/spreadsheet.ts` (`readSheetRows`,
  `rowsAsObjects`; .xlsx through exceljs, .csv).
- Journal entries: every posting and edit checks that its accounts and business partners belong to the association
  (`assertOwnLines` in `backend/src/modules/accounting/journal.service.ts`).
- Tests: `backend/tests/` — `helpers.ts` (`society()` registers a fresh association with a treasurer, committee
  member, flats and residents; `as(user)` signs requests). Prisma's engines download from binaries.prisma.sh, so the
  tests run in CI (GitHub Actions) when that host is not reachable.
