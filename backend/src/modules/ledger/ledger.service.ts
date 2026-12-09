/**
 * An association's books in Integrata Ledger: prepare, migrate, compare, then switch over (status CONNECTED), after
 * which every change to Gold's journal is sent to Ledger (see "Switch-over" below).
 *
 * - `prepare` (platform operator): creates the association's company in Ledger and two keys — `gold` (posting, tagged
 *   with the association id) and a migration key — sealed with the server kit's secretBox.
 * - `migrate` (job `ledger.migrate`): sends Gold's chart of accounts, business partners, every journal entry (posted,
 *   cancelled, drafts; numbers and dates kept), closed years, then finish; then `compare`.
 * - `compare`: each financial year's totals per account, and every business partner's balance, against Ledger's, to
 *   the paisa. All years matching → MIGRATED; otherwise DIFFERS with every difference kept on the link.
 * Re-running is safe: Ledger brings nothing in twice.
 *
 * Opening balances typed on account / business-partner records are not sent as balances (Gold's own trial balance
 * leaves them out unless journalised); Ledger lists them back and they are shown for the treasurer to confirm.
 */
import { Prisma } from '@prisma/client';
import { ledgerClient, ledgerPlatform, LedgerError } from '@integrata/api-kit';
import { secretBox } from '@integrata/server-kit';
import prisma from '../../config/database';
import logger from '../../utils/logger';
import { ConflictError, NotFoundError, UnprocessableError } from '../../utils/errors';
import { BP_TYPE_BANK, BP_TYPE_UNIT, BP_TYPE_VENDOR } from '../accounting/bp-type.seed';

const BATCH = 500;

export function ledgerConfig() {
  const url = process.env.LEDGER_URL?.trim();
  const platformToken = process.env.LEDGER_PLATFORM_TOKEN?.trim();
  return { url, platformToken, ready: !!url && !!platformToken && !!process.env.SECRETS_KEY };
}

const box = () => secretBox(process.env.SECRETS_KEY, (process.env.SECRETS_KEY_PREVIOUS ?? '').split(',').filter(Boolean),
  process.env.NODE_ENV === 'production' ? {} : { devFallback: 'smartappt-gold-dev-only' });

/** For tests: replaces fetch in every Ledger call. */
let fetchImpl: typeof fetch | undefined;
export const setLedgerFetch = (f: typeof fetch | undefined) => { fetchImpl = f; };

async function link(associationId: string) {
  const l = await prisma.ledgerLink.findUnique({ where: { association_id: associationId } });
  if (!l) throw new NotFoundError('Ledger connection');
  return l;
}
const clientFor = (l: { ledger_url: string; migration_key: string; posting_key: string }, which: 'migration' | 'posting') =>
  ledgerClient({ url: l.ledger_url, key: box().open(which === 'migration' ? l.migration_key : l.posting_key), fetch: fetchImpl, timeoutMs: 120_000 });

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const amount = (d: Prisma.Decimal | number | null | undefined) => (d == null ? '0.00' : new Prisma.Decimal(d).toFixed(2));

// ── Prepare ──────────────────────────────────────────────────────────────────────────────────────────────────────

export async function prepare(associationId: string) {
  const cfg = ledgerConfig();
  if (!cfg.ready) throw new UnprocessableError('Integrata Ledger is not set up on this server: LEDGER_URL, LEDGER_PLATFORM_TOKEN and SECRETS_KEY are needed.');
  const existing = await prisma.ledgerLink.findUnique({ where: { association_id: associationId } });
  if (existing) throw new ConflictError('This association already has its books in Integrata Ledger.');
  const a = await prisma.association.findUnique({ where: { id: associationId }, include: { config: true } });
  if (!a) throw new NotFoundError('Association');
  const p = ledgerPlatform({ url: cfg.url!, platformToken: cfg.platformToken!, fetch: fetchImpl });
  const company = await p.createCompany({ name: a.name, template: 'ASSOCIATION', fyStartMonth: a.config?.financial_year_start_month ?? 4 });
  const posting = await p.issueKey(company.id, { name: `SmartAppt Gold — ${a.name}`, product: 'gold', productTenant: a.id });
  const migration = await p.issueKey(company.id, { name: `SmartAppt Gold migration — ${a.name}`, product: 'gold', productTenant: a.id, permissions: ['migration.run', 'reports.view'] });
  const sealed = box();
  const row = await prisma.ledgerLink.create({
    data: { association_id: a.id, ledger_url: cfg.url!, company_id: company.id, posting_key: sealed.seal(posting.key), migration_key: sealed.seal(migration.key) },
  });
  logger.info('ledger: prepared', { associationId, companyId: company.id });
  return view(row);
}

// ── Migrate ──────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Which of Gold's control accounts are true sub-ledgers in Ledger (CONTROL: a partner of their own type on every
 * line) and which only name a partner for analysis (TAG: any partner). Gold's sub-ledgers are the ones it seeds: dues
 * receivable 1004 (Unit / Flat), vendors' dues 2004 (Vendor), and bank accounts (Bank). Every other head an
 * association marks as a control account — an asset by supplier (Water Motor), spend per vendor — is a TAG: Gold
 * itself accepts any partner on them.
 */
export function partyModeOf(a: { code: string; type: string; bp_type: { name: string } | null }): 'CONTROL' | 'TAG' {
  const t = a.bp_type?.name;
  if (a.code === '1004' && t === BP_TYPE_UNIT) return 'CONTROL';
  if (a.code === '2004' && t === BP_TYPE_VENDOR) return 'CONTROL';
  if (a.type === 'ASSET' && t === BP_TYPE_BANK) return 'CONTROL';
  return 'TAG';
}

/** Gold's chart of accounts in Ledger's shape (control accounts carry their business-partner type). */
async function accountsOf(associationId: string) {
  const rows = await prisma.account.findMany({ where: { association_id: associationId }, include: { bp_type: true, parent: { select: { code: true } } }, orderBy: [{ sort_order: 'asc' }, { code: 'asc' }] });
  return rows.map((a) => ({
    code: a.code, name: a.name, type: a.type, subType: a.sub_type, parentCode: a.parent?.code ?? null, isGroup: a.is_group, isActive: a.is_active,
    sortOrder: a.sort_order,
    partyType: a.is_control_account && a.bp_type ? { name: a.bp_type.name, side: a.bp_type.side } : null,
    partyMode: a.is_control_account && a.bp_type ? partyModeOf(a) : undefined,
    opening: a.opening_balance != null ? { amount: amount(a.opening_balance), side: a.opening_balance_type ?? 'DEBIT', date: ymd(a.opening_balance_date) } : null,
  }));
}

const KIND = { BANK: 'BANK', VENDOR: 'SUPPLIER', UNIT: 'UNIT' } as const;

async function partiesOf(associationId: string) {
  const rows = await prisma.businessPartner.findMany({ where: { association_id: associationId }, include: { bp_type: true }, orderBy: { code: 'asc' } });
  return rows.map((b) => ({
    ref: b.id, code: b.code, name: b.name, kind: KIND[b.bp_category], partyType: b.bp_type?.name ?? null,
    gstin: b.gstin || null, pan: b.pan || null, bankAccount: b.account_number || null, ifsc: b.ifsc || null, upiVpa: b.upi_vpa || null, upiPayeeName: b.upi_payee_name || null,
    isActive: b.is_active,
    opening: b.opening_balance != null ? { amount: amount(b.opening_balance), side: b.opening_balance_type ?? 'DEBIT', date: ymd(b.opening_balance_date) } : null,
  }));
}

interface MigrationReport {
  startedAt: string; finishedAt?: string;
  accounts?: { created: number; updated: number };
  parties?: { created: number; updated: number; withoutGstin: { ref: string; name: string; gstin: string; reason: string }[]; problems: { ref: string; message: string }[] };
  vouchers?: { imported: number; skipped: number; problems: { ref: string; number?: string | null; message: string }[] };
  years?: { financialYear: string; status: string }[];
  openingsNotImported?: unknown[];
  error?: string;
}

type Client = ReturnType<typeof ledgerClient>;

/** Accounts, then business partners. A GSTIN Ledger refuses (wrong check digit, wrong state) doesn't stop the
 *  partner: it comes in without it and is listed, so history isn't held up by a typing mistake on a master record. */
async function sendMasters(lg: Client, associationId: string) {
  const acc = await lg.migration.accounts({ accounts: await accountsOf(associationId) });
  const parties = await partiesOf(associationId);
  let pr = await lg.migration.parties({ kind: 'bp', parties });
  const bad = new Set(pr.problems.filter((x) => /GSTIN|state code/i.test(x.message)).map((x) => x.ref));
  const withoutGstin = parties.filter((p) => bad.has(p.ref)).map((p) => ({ ref: p.ref, name: p.name, gstin: p.gstin ?? '', reason: pr.problems.find((x) => x.ref === p.ref)!.message }));
  if (bad.size) {
    const again = await lg.migration.parties({ kind: 'bp', parties: parties.filter((p) => bad.has(p.ref)).map((p) => ({ ...p, gstin: null })) });
    pr = { ...pr, created: pr.created + again.created, problems: [...pr.problems.filter((x) => !bad.has(x.ref)), ...again.problems] };
  }
  return {
    accounts: { created: acc.created, updated: acc.updated },
    parties: { created: pr.created, updated: pr.updated, withoutGstin, problems: pr.problems },
    openingsNotImported: [...acc.openingsNotImported, ...pr.openingsNotImported],
  };
}

const accountCodes = async (associationId: string) =>
  new Map((await prisma.account.findMany({ where: { association_id: associationId }, select: { id: true, code: true } })).map((a) => [a.id, a.code]));

type EntryWithLines = Prisma.JournalEntryGetPayload<{ include: { lines: true } }>;

/** One journal entry in Ledger's shape — the same for the migration and for keeping it in step afterwards. */
export function voucherOf(e: EntryWithLines, codes: Map<string, string>) {
  return {
    number: e.status === 'DRAFT' ? null : e.reference_code, type: e.voucher_type, date: ymd(e.entry_date)!, narration: e.narration,
    status: e.status, cancelReason: e.cancellation_reason, postedAt: e.posted_at?.toISOString() ?? null, cancelledAt: e.cancelled_at?.toISOString() ?? null,
    source: e.reference_type ? { type: e.reference_type, id: e.reference_id } : null,
    lines: e.lines.map((x) => ({
      accountCode: codes.get(x.account_id)!, partyRef: x.business_partner_id,
      debit: Number(x.debit) ? amount(x.debit) : undefined, credit: Number(x.credit) ? amount(x.credit) : undefined, narration: x.narration,
    })),
  };
}

/** Closed and reopened years, each with Gold's own closing entry. */
async function sendYears(lg: Client, associationId: string) {
  const closes = await prisma.financialYearClose.findMany({ where: { association_id: associationId } });
  if (!closes.length) return null;
  const closing = await prisma.journalEntry.findMany({ where: { association_id: associationId, reference_code: { in: closes.map((c) => c.closing_entry_id).filter(Boolean) as string[] } }, select: { id: true, reference_code: true } });
  const y = await lg.migration.years({ years: closes.map((c) => ({
    financialYear: c.financial_year, status: c.status === 'REOPENED' ? 'REOPENED' : 'CLOSED', netSurplus: amount(c.net_surplus),
    closingVoucherRef: closing.find((j) => j.reference_code === c.closing_entry_id)?.id ?? null, closedAt: c.closed_at.toISOString(),
  })) });
  return y.years;
}

export async function migrate(associationId: string) {
  const l = await link(associationId);
  if (l.status === 'CONNECTED') throw new ConflictError('This association has already switched over to Integrata Ledger.');
  const report: MigrationReport = { startedAt: new Date().toISOString() };
  await prisma.ledgerLink.update({ where: { id: l.id }, data: { status: 'MIGRATING', migration: report as never } });
  const lg = clientFor(l, 'migration');
  try {
    // 1–2. Accounts and business partners.
    const m = await sendMasters(lg, associationId);
    report.accounts = m.accounts;
    report.parties = m.parties;
    report.openingsNotImported = m.openingsNotImported;

    // 3. Journal entries, oldest first, in batches.
    const codes = await accountCodes(associationId);
    const v = { imported: 0, skipped: 0, problems: [] as NonNullable<MigrationReport['vouchers']>['problems'] };
    for (let skip = 0; ; skip += BATCH) {
      const entries = await prisma.journalEntry.findMany({
        where: { association_id: associationId }, include: { lines: true },
        orderBy: [{ entry_date: 'asc' }, { reference_code: 'asc' }], skip, take: BATCH,
      });
      if (!entries.length) break;
      const r = await lg.migration.vouchers({
        partyKind: 'bp',
        vouchers: entries.map((e) => ({ ref: e.id, ...voucherOf(e, codes) })),
      });
      v.imported += r.imported; v.skipped += r.skipped;
      v.problems.push(...r.problems.map(({ ref, number, message }) => ({ ref, number, message })));
      if (entries.length < BATCH) break;
    }
    report.vouchers = v;

    // 4. Closed years, with Gold's own closing entry.
    const years = await sendYears(lg, associationId);
    if (years) report.years = years;

    // 5. Numbering carries on after Gold's last numbers.
    await lg.migration.finish();
    report.finishedAt = new Date().toISOString();
    await prisma.ledgerLink.update({ where: { id: l.id }, data: { migration: report as never, migrated_at: new Date() } });
    logger.info('ledger: migrated', { associationId, ...report.vouchers, problems: report.vouchers.problems.length });
    return compare(associationId);
  } catch (e) {
    report.error = e instanceof LedgerError ? `${e.message}${e.code ? ` (${e.code})` : ''}` : (e as Error).message;
    report.finishedAt = new Date().toISOString();
    await prisma.ledgerLink.update({ where: { id: l.id }, data: { status: 'FAILED', migration: report as never } });
    logger.error('ledger: migration failed', { associationId, error: report.error });
    throw e;
  }
}

// ── Compare ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Financial years Gold has entries in, with their first and last day. */
async function yearsOf(associationId: string) {
  const cfg = await prisma.associationConfig.findUnique({ where: { association_id: associationId }, select: { financial_year_start_month: true } });
  const start = cfg?.financial_year_start_month ?? 4;
  const rows = await prisma.journalEntry.findMany({ where: { association_id: associationId }, select: { financial_year: true }, distinct: ['financial_year'], orderBy: { financial_year: 'asc' } });
  return rows.map(({ financial_year: fy }) => {
    const y = Number(fy.slice(0, 4));
    const from = `${y}-${String(start).padStart(2, '0')}-01`;
    const end = new Date(Date.UTC(y + 1, start - 1, 0));
    return { fy, from, to: end.toISOString().slice(0, 10) };
  });
}

export async function compare(associationId: string) {
  const l = await link(associationId);
  const lg = clientFor(l, 'migration');
  const years = [];
  for (const y of await yearsOf(associationId)) {
    const accounts = await prisma.$queryRaw<{ code: string; debit: string; credit: string }[]>`
      SELECT a.code, COALESCE(SUM(jl.debit), 0)::text AS debit, COALESCE(SUM(jl.credit), 0)::text AS credit
        FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id JOIN accounts a ON a.id = jl.account_id
       WHERE je.association_id = ${associationId}::uuid AND je.status = 'POSTED'::"JournalStatus"
         AND je.entry_date >= ${y.from}::date AND je.entry_date <= ${y.to}::date
       GROUP BY a.code`;
    const parties = await prisma.$queryRaw<{ ref: string; code: string; balance: string }[]>`
      SELECT jl.business_partner_id::text AS ref, a.code, COALESCE(SUM(jl.debit - jl.credit), 0)::text AS balance
        FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id JOIN accounts a ON a.id = jl.account_id
       WHERE je.association_id = ${associationId}::uuid AND je.status = 'POSTED'::"JournalStatus" AND jl.business_partner_id IS NOT NULL
         AND je.entry_date >= ${y.from}::date AND je.entry_date <= ${y.to}::date
       GROUP BY jl.business_partner_id, a.code`;
    const r = await lg.migration.compare({
      asOf: y.to, from: y.from, partyKind: 'bp',
      accounts: accounts.map((a) => ({ code: a.code, debit: amount(new Prisma.Decimal(a.debit)), credit: amount(new Prisma.Decimal(a.credit)) })),
      parties: parties.map((p) => ({ ref: p.ref, accountCode: p.code, balance: amount(new Prisma.Decimal(p.balance)) })),
    });
    years.push({ financialYear: y.fy, from: y.from, to: y.to, matches: r.matches, totals: r.totals, accountDiffs: r.accountDiffs, partyDiffs: r.partyDiffs.slice(0, 100), partyDiffCount: r.partyDiffCount });
  }
  const matches = years.every((y) => y.matches);
  const comparison = { matches, years, comparedAt: new Date().toISOString() };
  const row = await prisma.ledgerLink.update({ where: { id: l.id }, data: { comparison: comparison as never, compared_at: new Date(), status: l.status === 'CONNECTED' ? 'CONNECTED' : matches ? 'MIGRATED' : 'DIFFERS' } });
  return view(row);
}


// ── Switch-over: Ledger keeps the books ──────────────────────────────────────────────────────────────────────────

/**
 * Switch an association over (platform operator), once every year matches. From then on Ledger holds its books:
 * every journal entry Gold makes, changes, cancels or deletes is queued in `ledger_outbox` by a database trigger
 * (so no write path can be missed) and sent by the job `ledger.sync` as the entry now stands
 * (`PUT /vouchers/external/:ref`). Everything is queued once at the switch, so entries made since the migration go too.
 */
export async function connect(associationId: string) {
  const l = await link(associationId);
  if (l.status === 'CONNECTED') throw new ConflictError('This association has already switched over to Integrata Ledger.');
  if (l.status !== 'MIGRATED') throw new UnprocessableError('Switch over only when every year matches: migrate (or compare) again until the status is "Migrated — every year matches".');
  await prisma.ledgerLink.update({ where: { id: l.id }, data: { status: 'CONNECTED', connected_at: new Date(), sync_error: null } });
  await queueAll(associationId);
  logger.info('ledger: connected', { associationId });
  return status(associationId);
}

/** Queue every entry again (and the masters): "Send everything again". Safe: unchanged entries are left as they are. */
export async function queueAll(associationId: string) {
  await prisma.$executeRaw`
    INSERT INTO ledger_outbox (association_id, journal_entry_id)
    SELECT association_id, id FROM journal_entries WHERE association_id = ${associationId}::uuid
    ON CONFLICT (journal_entry_id) DO UPDATE SET version = ledger_outbox.version + 1, queued_at = now(), tries = 0, last_error = NULL`;
  await prisma.ledgerLink.update({ where: { association_id: associationId }, data: { masters_due: true } });
}

const SYNC_BATCH = 200;
/** Ledger's answers that can come from its copy of the chart or partners being out of date. */
const MASTERS_ERRORS = new Set(['NOT_IN_LEDGER', 'INVALID_VOUCHER']);
const errorText = (e: unknown) => (e instanceof LedgerError ? `${e.message}${e.code ? ` (${e.code})` : ''}` : (e as Error).message);

/**
 * Send what is queued for one connected association, oldest first. Each entry goes as it now stands; its queue row is
 * removed only if nothing changed it meanwhile (same `version`), so a change made during the send goes next time.
 * Accounts and partners Ledger doesn't have yet are sent first and the entry tried again. A failure stays queued with
 * its reason and is retried on the next run; it never stops Gold.
 */
export async function syncAssociation(associationId: string) {
  const l = await prisma.ledgerLink.findUnique({ where: { association_id: associationId } });
  if (!l || l.status !== 'CONNECTED') return { sent: 0, failed: 0 };
  const lg = clientFor(l, 'posting');
  let masters = l.masters_due;
  let mastersSent = masters;
  const mastersClient = () => clientFor(l, 'migration');
  if (masters) { await sendMasters(mastersClient(), associationId); masters = false; await prisma.ledgerLink.update({ where: { id: l.id }, data: { masters_due: false } }); }
  const codes = await accountCodes(associationId);
  let sent = 0, failed = 0;
  const rows = await prisma.ledgerOutbox.findMany({ where: { association_id: associationId }, orderBy: { queued_at: 'asc' }, take: SYNC_BATCH });
  for (const row of rows) {
    try {
      const e = await prisma.journalEntry.findUnique({ where: { id: row.journal_entry_id }, include: { lines: true } });
      const send = async () => (e && e.association_id === associationId
        ? lg.vouchers.syncExternal(e.id, { partyKind: 'bp', ...voucherOf(e, codes) })
        : lg.vouchers.cancelExternal(row.journal_entry_id, 'Deleted in SmartAppt Gold'));
      try {
        await send();
      } catch (err) {
        // Ledger doesn't know an account or partner, or knows it differently (an account renamed or made a control
        // account in Gold): send the chart and partners as they now stand, once, and try again.
        if (!(err instanceof LedgerError && MASTERS_ERRORS.has(err.code ?? '')) || mastersSent) throw err;
        await sendMasters(mastersClient(), associationId);
        mastersSent = true;
        for (const [k, v] of await accountCodes(associationId)) codes.set(k, v);
        await send();
      }
      await prisma.ledgerOutbox.deleteMany({ where: { id: row.id, version: row.version } });
      sent++;
    } catch (err) {
      failed++;
      await prisma.ledgerOutbox.updateMany({ where: { id: row.id, version: row.version }, data: { tries: { increment: 1 }, last_error: errorText(err).slice(0, 1000) } });
      if (err instanceof LedgerError && err.code === 'LEDGER_UNREACHABLE') break;
    }
  }
  // A year closed or reopened in Gold: its status and closing entry follow the entries.
  if (sent) await sendYears(mastersClient(), associationId).catch((err) => { failed++; logger.warn('ledger: years not sent', { associationId, error: errorText(err) }); });
  const firstError = failed ? (await prisma.ledgerOutbox.findFirst({ where: { association_id: associationId, last_error: { not: null } }, orderBy: { queued_at: 'asc' }, select: { last_error: true } }))?.last_error ?? null : null;
  await prisma.ledgerLink.update({ where: { id: l.id }, data: { synced_at: new Date(), sync_error: firstError } });
  if (sent || failed) logger.info('ledger: synced', { associationId, sent, failed });
  return { sent, failed };
}

/** The job `ledger.sync` (every minute): every connected association with something queued. */
export async function syncAll() {
  const due = await prisma.ledgerOutbox.findMany({ distinct: ['association_id'], select: { association_id: true } });
  for (const { association_id } of due) {
    await syncAssociation(association_id).catch((err) => logger.error('ledger: sync failed', { associationId: association_id, error: errorText(err) }));
  }
}

/** The job `ledger.compare` (nightly): each connected association with nothing waiting is compared, year by year. */
export async function compareConnected() {
  const links = await prisma.ledgerLink.findMany({ where: { status: 'CONNECTED' }, select: { association_id: true } });
  for (const { association_id } of links) {
    if (await prisma.ledgerOutbox.count({ where: { association_id } })) continue;
    try {
      const v = await compare(association_id);
      if (!(v.comparison as { matches?: boolean } | null)?.matches) logger.error('ledger: books differ after switching over', { associationId: association_id });
    } catch (err) { logger.error('ledger: nightly comparison failed', { associationId: association_id, error: errorText(err) }); }
  }
}

// ── Open in Integrata Ledger ─────────────────────────────────────────────────────────────────────────────────────

/**
 * "Open in Integrata Ledger": Ledger makes a one-time link (two minutes) that signs this person in to its screens,
 * read-only, for the association's books (`POST /api/v1/handover` with the association's key). "Back to SmartAppt
 * Gold" returns to `returnPath` on Gold's web address (FRONTEND_URL). Only once the association has switched over.
 */
export async function openInLedger(associationId: string, user: { id: string; name: string }, returnPath?: string | null) {
  const l = await link(associationId);
  if (l.status !== 'CONNECTED') throw new UnprocessableError('This association\'s books are not on Integrata Ledger yet.');
  const base = process.env.FRONTEND_URL?.replace(/\/$/, '');
  const path = returnPath && returnPath.startsWith('/') && !returnPath.startsWith('//') ? returnPath : '/accounting';
  const returnUrl = base && /^https:\/\//.test(base) ? `${base}${path}` : null;
  const email = (await prisma.user.findUnique({ where: { id: user.id }, select: { email: true } }))?.email ?? null;
  const r = await clientFor(l, 'posting').handover({ user: { ref: user.id, name: user.name, email }, returnUrl });
  logger.info('ledger: opened by a person', { associationId, userId: user.id });
  return { url: r.url, expiresAt: r.expiresAt };
}

// ── Reports from Ledger ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * Each account's posted debits and credits for a period, from Integrata Ledger, by account code — for an association
 * that has switched over (`journalService.accountTotals` draws the trial balance, P&L, income and expenditure and
 * balance sheet from them on Gold's own chart). `connected: false` → Gold's journal is the books. If Ledger can't be
 * reached the caller falls back to Gold's copy and shows `notice`; entries still on their way are mentioned too.
 */
export async function ledgerTotals(associationId: string, from: string | null, to: string) {
  const r = await readFromLedger(associationId, (lg) => lg.reports.accountTotals({ from: from ?? undefined, to }));
  if (!r.connected) return r;
  return { ...r, totals: r.data ? new Map(r.data.rows.map((x) => [x.code, { debit: Number(x.debit.amount), credit: Number(x.credit.amount) }])) : null };
}

/** Posted vouchers with all their lines from Ledger (`books.service` `postedEntries`), on the same terms. */
export function ledgerVouchers(associationId: string, q: { from?: string; to?: string; accounts?: string[] }) {
  return readFromLedger(associationId, (lg) => lg.reports.vouchers({ ...q, partyKind: 'bp' }));
}

/**
 * Read a report from Ledger for a connected association. Anything still queued is sent first, so the report includes
 * what was just entered. `connected: false` → Gold's journal is the books. `data: null` → Ledger couldn't be reached
 * and the caller shows Gold's copy with `notice`; entries that still couldn't be sent are mentioned too.
 */
async function readFromLedger<T>(associationId: string, read: (lg: Client) => Promise<T>):
  Promise<{ connected: false } | { connected: true; data: T | null; notice: string | null }> {
  const l = await prisma.ledgerLink.findUnique({ where: { association_id: associationId } });
  if (!l || l.status !== 'CONNECTED') return { connected: false };
  // Entries made in Gold moments ago are still queued (the job sends every minute): send them first, so a report read
  // straight after posting already shows them. Safe alongside the job — Ledger takes each entry as it now stands.
  let waiting = await prisma.ledgerOutbox.count({ where: { association_id: associationId } });
  if (waiting) {
    await syncAssociation(associationId).catch((e) => logger.warn('ledger: send before reading failed', { associationId, error: errorText(e) }));
    waiting = await prisma.ledgerOutbox.count({ where: { association_id: associationId } });
  }
  try {
    const data = await read(clientFor(l, 'posting'));
    return { connected: true, data, notice: waiting ? `${waiting} ${waiting === 1 ? 'entry is' : 'entries are'} still on the way to Integrata Ledger; these figures include ${waiting === 1 ? 'it' : 'them'} within a minute.` : null };
  } catch (e) {
    logger.warn('ledger: report not read, Gold\'s copy shown', { associationId, error: errorText(e) });
    return { connected: true, data: null, notice: 'Integrata Ledger could not be reached, so these figures come from Gold\'s copy of the books (the two are compared every night).' };
  }
}

// ── Status ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** What the screens show; never the keys. */
export function view(
  l: { status: string; ledger_url: string; company_id: string; migration: unknown; migrated_at: Date | null; comparison: unknown; compared_at: Date | null; connected_at: Date | null; created_at: Date; synced_at?: Date | null; sync_error?: string | null },
  queue?: { waiting: number; failing: number },
) {
  return {
    syncedAt: l.synced_at ?? null, syncError: l.sync_error ?? null, waiting: queue?.waiting ?? 0, failing: queue?.failing ?? 0,
    status: l.status, ledgerUrl: l.ledger_url, companyId: l.company_id, preparedAt: l.created_at,
    migration: l.migration, migratedAt: l.migrated_at, comparison: l.comparison, comparedAt: l.compared_at, connectedAt: l.connected_at,
    books: l.status === 'CONNECTED' ? 'LEDGER' : 'GOLD',
  };
}

export async function status(associationId: string) {
  const l = await prisma.ledgerLink.findUnique({ where: { association_id: associationId } });
  if (!l) return { status: 'NOT_CONNECTED' as const, books: 'GOLD' as const, ledgerConfigured: ledgerConfig().ready };
  const [waiting, failing] = await Promise.all([
    prisma.ledgerOutbox.count({ where: { association_id: associationId } }),
    prisma.ledgerOutbox.count({ where: { association_id: associationId, tries: { gt: 0 } } }),
  ]);
  return view(l, { waiting, failing });
}
