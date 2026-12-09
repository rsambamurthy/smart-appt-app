// Integrata Ledger, step 1: the platform operator prepares an association's books in Ledger, migrates Gold's accounting
// into it and compares every year. A stand-in Ledger records what Gold sends and answers as Ledger does.
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setLedgerFetch, syncAssociation } from '../src/modules/ledger/ledger.service';
import { API, as, newPhone, prisma, society, type Society } from './helpers';

type Call = { method: string; path: string; body: any; auth: string };
const calls: Call[] = [];
let answer: (c: Call) => { status: number; body: unknown } | undefined = () => undefined;
/** What the stand-in Ledger's GET /reports/vouchers answers. */
let ledgerVouchers: unknown[] = [];

/** The stand-in Ledger: platform and migration endpoints with plausible answers. */
const fakeLedger = (async (url: string, init: RequestInit) => {
  const u = new URL(url);
  const c: Call = { method: init.method ?? 'GET', path: u.pathname, body: init.body ? JSON.parse(init.body as string) : undefined, auth: (init.headers as Record<string, string>).authorization };
  calls.push(c);
  const special = answer(c);
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (special) return json(special.status, special.body);
  if (c.path === '/api/platform/companies') return json(201, { id: crypto.randomUUID(), name: c.body.name });
  if (c.path.endsWith('/api-keys')) return json(201, { id: crypto.randomUUID(), key: `lg_${crypto.randomBytes(8).toString('hex')}`, shown: 'lg_…', product: 'gold', productTenant: c.body.productTenant, permissions: c.body.permissions ?? [] });
  if (c.path === '/api/v1/migration/accounts') return json(200, { created: 2, updated: c.body.accounts.length - 2, openingsNotImported: [] });
  if (c.path === '/api/v1/migration/parties') return json(200, { created: c.body.parties.length, updated: 0, problems: [], openingsNotImported: [] });
  if (c.path === '/api/v1/migration/vouchers') return json(200, { imported: c.body.vouchers.length, skipped: 0, problems: [] });
  if (c.path === '/api/v1/migration/years') return json(200, { years: c.body.years.map((y: any) => ({ financialYear: y.financialYear, status: y.status })) });
  if (c.path === '/api/v1/migration/finish') return json(200, { series: [] });
  if (c.method === 'PUT' && c.path.startsWith('/api/v1/vouchers/external/')) return json(200, { result: 'CREATED', voucher: { id: crypto.randomUUID(), number: c.body.number, status: c.body.status } });
  if (c.method === 'POST' && /^\/api\/v1\/vouchers\/external\/[^/]+\/cancel$/.test(c.path)) return json(200, { result: 'CANCELLED', voucher: null });
  if (c.path === '/api/v1/reports/account-totals') return json(200, { from: null, to: '2027-03-31', rows: [{ code: '1001', debit: { amount: '12345.67' }, credit: { amount: '0.00' } }, { code: '3001', debit: { amount: '0.00' }, credit: { amount: '12345.67' } }] });
  if (c.path === '/api/v1/handover') return json(201, { url: 'https://ledger.test/handover/lgh_once', expiresAt: new Date(Date.now() + 120_000).toISOString() });
  if (c.path === '/api/v1/reports/vouchers') return json(200, { from: u.searchParams.get('from'), to: u.searchParams.get('to'), truncated: false, vouchers: ledgerVouchers });
  if (c.path === '/api/v1/migration/compare') return json(200, { matches: true, asOf: c.body.asOf, from: c.body.from, totals: {}, accountDiffs: [], partyDiffs: [], partyDiffCount: 0 });
  return json(404, { error: 'Not found', code: 'NOT_FOUND' });
}) as unknown as typeof fetch;

let s: Society;
let operator: { id: string; association_id: string; role: UserRole; unit_id: string | null };
const account = (code: string) => prisma.account.findFirstOrThrow({ where: { association_id: s.associationId, code } });

beforeAll(async () => {
  process.env.LEDGER_URL = 'https://ledger.test';
  process.env.LEDGER_PLATFORM_TOKEN = 'platform-token-for-tests-0123456789abcdef';
  process.env.SECRETS_KEY = crypto.randomBytes(32).toString('base64');
  setLedgerFetch(fakeLedger);
  s = await society('Park Avenue (Ledger test)');
  operator = await prisma.user.create({ data: { association_id: s.associationId, phone: newPhone(), name: 'Platform Operator', role: UserRole.SUPER_USER, is_active: true } });
});
afterAll(() => setLedgerFetch(undefined));

describe('Integrata Ledger: connect, migrate, compare', () => {
  it("staff see their books are in Gold; only the platform operator can prepare", async () => {
    const r = await as(s.treasurer).get(`${API}/ledger`).expect(200);
    expect(r.body.data).toMatchObject({ status: 'NOT_CONNECTED', books: 'GOLD' });
    await as(s.manager).post(`${API}/ledger/associations/${s.associationId}/prepare`, {}).expect(403);
    await as(s.residents[0]).get(`${API}/ledger`).expect(403);
  });

  it('prepares the company and two keys, keeps the keys sealed, and never shows them', async () => {
    const r = await as(operator).post(`${API}/ledger/associations/${s.associationId}/prepare`, {});
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.data).toMatchObject({ status: 'PREPARED', books: 'GOLD' });
    expect(JSON.stringify(r.body)).not.toMatch(/lg_/);
    const company = calls.find((c) => c.path === '/api/platform/companies')!;
    expect(company.body).toMatchObject({ name: 'Park Avenue (Ledger test)', template: 'ASSOCIATION' });
    expect(company.auth).toBe('Bearer platform-token-for-tests-0123456789abcdef');
    const keys = calls.filter((c) => c.path.endsWith('/api-keys')).map((c) => c.body);
    expect(keys).toEqual([
      expect.objectContaining({ product: 'gold', productTenant: s.associationId }),
      expect.objectContaining({ product: 'gold', permissions: ['migration.run', 'reports.view'] }),
    ]);
    const row = await prisma.ledgerLink.findUniqueOrThrow({ where: { association_id: s.associationId } });
    expect(row.posting_key).not.toMatch(/lg_/);
    expect(row.migration_key).not.toMatch(/lg_/);
    await as(operator).post(`${API}/ledger/associations/${s.associationId}/prepare`, {}).expect(409);
  });

  it("sends Gold's accounts, partners and entries with their numbers, then compares every year", async () => {
    const cash = await account('1001'), income = await account('3001');
    const je = await as(s.treasurer).post(`${API}/accounting/journal`, {
      entry_date: '2026-06-10', narration: 'Hall booking', voucher_type: 'CV',
      lines: [{ account_id: cash.id, debit: 2500, credit: 0 }, { account_id: income.id, debit: 0, credit: 2500 }],
    });
    expect(je.status, JSON.stringify(je.body)).toBeLessThan(300);
    await prisma.businessPartner.create({ data: { association_id: s.associationId, code: 'VEN-T1', name: 'Typo Vendor', bp_category: 'VENDOR', gstin: '33AAAAA0000A1ZZ' } });
    // Ledger refuses that GSTIN the first time; Gold sends the partner again without it and lists it.
    answer = (c) => c.path === '/api/v1/migration/parties' && c.body.parties.some((p: any) => p.gstin === '33AAAAA0000A1ZZ')
      ? { status: 200, body: { created: c.body.parties.length - 1, updated: 0, problems: [{ ref: c.body.parties.find((p: any) => p.gstin === '33AAAAA0000A1ZZ').ref, message: '33AAAAA0000A1ZZ: The GSTIN check digit is wrong' }], openingsNotImported: [] } }
      : undefined;
    calls.length = 0;
    const r = await as(operator).post(`${API}/ledger/associations/${s.associationId}/migrate`, {});
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    answer = () => undefined;

    const sent = (p: string) => calls.filter((c) => c.path === p).map((c) => c.body);
    const accounts = sent('/api/v1/migration/accounts')[0].accounts;
    expect(accounts.find((a: any) => a.code === '1001')).toMatchObject({ name: cash.name, type: 'ASSET' });
    const vouchers = sent('/api/v1/migration/vouchers').flatMap((b) => b.vouchers);
    const entry = await prisma.journalEntry.findFirstOrThrow({ where: { association_id: s.associationId, narration: 'Hall booking' } });
    expect(vouchers.find((v: any) => v.ref === entry.id)).toMatchObject({
      number: entry.reference_code, type: 'CV', date: '2026-06-10', status: entry.status,
      lines: [expect.objectContaining({ accountCode: '1001', debit: '2500.00' }), expect.objectContaining({ accountCode: '3001', credit: '2500.00' })],
    });
    expect(sent('/api/v1/migration/parties')).toHaveLength(2);
    expect(sent('/api/v1/migration/parties')[1].parties).toEqual([expect.objectContaining({ name: 'Typo Vendor', gstin: null, kind: 'SUPPLIER' })]);
    expect(sent('/api/v1/migration/finish')).toHaveLength(1);
    const cmp = sent('/api/v1/migration/compare');
    const fy = cmp.find((b) => b.from === '2026-04-01');
    expect(fy).toMatchObject({ asOf: '2027-03-31', partyKind: 'bp' });
    expect(fy.accounts).toEqual(expect.arrayContaining([{ code: '1001', debit: expect.any(String), credit: expect.any(String) }]));
    expect(Number(fy.accounts.find((a: any) => a.code === '3001').credit)).toBeGreaterThanOrEqual(2500);
    // Every call after prepare used the migration key, never the platform token.
    expect(calls.every((c) => c.auth.startsWith('Bearer lg_'))).toBe(true);

    const st = await as(s.treasurer).get(`${API}/ledger`).expect(200);
    expect(st.body.data).toMatchObject({ status: 'MIGRATED', books: 'GOLD', comparison: { matches: true } });
    expect(st.body.data.migration.parties.withoutGstin).toEqual([expect.objectContaining({ name: 'Typo Vendor', gstin: '33AAAAA0000A1ZZ' })]);
  });

  it('a difference in any year leaves it DIFFERS, with the difference kept', async () => {
    answer = (c) => c.path === '/api/v1/migration/compare' && c.body.from === '2026-04-01'
      ? { status: 200, body: { matches: false, asOf: c.body.asOf, from: c.body.from, totals: {}, accountDiffs: [{ code: '3001', difference: { amount: '-100.00', currency: 'INR' } }], partyDiffs: [], partyDiffCount: 0 } }
      : undefined;
    const r = await as(operator).post(`${API}/ledger/associations/${s.associationId}/compare`, {});
    answer = () => undefined;
    expect(r.status).toBe(200);
    expect(r.body.data.status).toBe('DIFFERS');
    expect(r.body.data.comparison.years.find((y: any) => y.financialYear === '2026-27')).toMatchObject({ matches: false, accountDiffs: [expect.objectContaining({ code: '3001' })] });
  });

  it('says so when Ledger cannot be reached, and keeps Gold as it was', async () => {
    setLedgerFetch((async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch);
    await as(operator).post(`${API}/ledger/associations/${s.associationId}/migrate`, {}).expect(202);
    setLedgerFetch(fakeLedger);
    const st = await as(operator).get(`${API}/ledger/associations/${s.associationId}`).expect(200);
    expect(st.body.data.status).toBe('FAILED');
    expect(st.body.data.migration.error).toMatch(/could not be reached/);
    expect(st.body.data.books).toBe('GOLD');
  });
});

describe('Integrata Ledger: switching over', () => {
  const synced = (ref: string) => calls.filter((c) => c.path === `/api/v1/vouchers/external/${ref}`);
  const queued = () => prisma.ledgerOutbox.count({ where: { association_id: s.associationId } });
  const cash = () => account('1001');
  const income = () => account('3001');
  const entry = async (narration: string, amount: number) => {
    const r = await as(s.treasurer).post(`${API}/accounting/journal`, {
      entry_date: '2026-07-01', narration, voucher_type: 'CV',
      lines: [{ account_id: (await cash()).id, debit: amount, credit: 0 }, { account_id: (await income()).id, debit: 0, credit: amount }],
    });
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    return prisma.journalEntry.findFirstOrThrow({ where: { association_id: s.associationId, narration } });
  };

  it('only the platform operator switches over, and only once every year matches', async () => {
    await as(s.treasurer).post(`${API}/ledger/associations/${s.associationId}/connect`, {}).expect(403);
    // Nothing to open before the books are on Ledger.
    expect((await as(s.treasurer).post(`${API}/ledger/open`, {})).status).toBe(422);
    const notYet = await as(operator).post(`${API}/ledger/associations/${s.associationId}/connect`, {});
    expect(notYet.status).toBe(422);
    expect(notYet.body.message).toMatch(/every year matches/);
  });

  it('switching over sends every entry as it stands, and the books are then in Ledger', async () => {
    await as(operator).post(`${API}/ledger/associations/${s.associationId}/migrate`, {}).expect(202);
    expect((await prisma.ledgerLink.findUniqueOrThrow({ where: { association_id: s.associationId } })).status).toBe('MIGRATED');
    // Not connected yet: Gold's own entries queue nothing.
    await entry('Before switching over', 100);
    expect(await queued()).toBe(0);
    calls.length = 0;
    const r = await as(operator).post(`${API}/ledger/associations/${s.associationId}/connect`, {});
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data).toMatchObject({ status: 'CONNECTED', books: 'LEDGER', waiting: 0 });
    const all = await prisma.journalEntry.findMany({ where: { association_id: s.associationId } });
    for (const e of all) expect(synced(e.id), e.narration).toHaveLength(1);
    const before = all.find((e) => e.narration === 'Before switching over')!;
    expect(synced(before.id)[0].body).toMatchObject({ partyKind: 'bp', number: before.reference_code, type: 'CV', status: 'POSTED',
      lines: [expect.objectContaining({ accountCode: '1001', debit: '100.00' }), expect.objectContaining({ accountCode: '3001', credit: '100.00' })] });
    expect((await as(s.treasurer).get(`${API}/ledger`).expect(200)).body.data).toMatchObject({ status: 'CONNECTED', books: 'LEDGER' });
    await as(operator).post(`${API}/ledger/associations/${s.associationId}/migrate`, {}).expect(409);
  });

  it('every new, changed or deleted entry is queued by the database and sent as it now stands', async () => {
    const e = await entry('Hall booking after switching over', 1800);
    expect(await queued()).toBe(1);
    calls.length = 0;
    await syncAssociation(s.associationId);
    expect(synced(e.id).map((c) => c.body.lines[0].debit)).toEqual(['1800.00']);
    expect(await queued()).toBe(0);

    const edit = await as(s.treasurer).patch(`${API}/accounting/journal/${e.id}`, {
      entry_date: '2026-07-01', narration: 'Hall booking after switching over', voucher_type: 'CV',
      lines: [{ account_id: (await cash()).id, debit: 1900, credit: 0 }, { account_id: (await income()).id, debit: 0, credit: 1900 }],
    });
    expect(edit.status, JSON.stringify(edit.body)).toBeLessThan(300);
    await syncAssociation(s.associationId);
    expect(synced(e.id).map((c) => c.body.lines[0].debit)).toEqual(['1800.00', '1900.00']);

    // Any write path counts, even one that bypasses the journal service.
    await prisma.journalEntry.delete({ where: { id: e.id } });
    expect(await queued()).toBe(1);
    await syncAssociation(s.associationId);
    expect(calls.find((c) => c.path === `/api/v1/vouchers/external/${e.id}/cancel`)?.body).toEqual({ reason: 'Deleted in SmartAppt Gold' });
    expect(await queued()).toBe(0);
  });

  it('sends accounts and partners first when Ledger does not have them yet', async () => {
    const e = await entry('Needs a new head', 50);
    let first = true;
    answer = (c) => (c.method === 'PUT' && first ? ((first = false), { status: 422, body: { error: 'Not in Ledger yet: account 1001', code: 'NOT_IN_LEDGER', details: { accounts: ['1001'], parties: [] } } }) : undefined);
    calls.length = 0;
    await syncAssociation(s.associationId);
    answer = () => undefined;
    expect(calls.map((c) => c.path)).toEqual([`/api/v1/vouchers/external/${e.id}`, '/api/v1/migration/accounts', '/api/v1/migration/parties', `/api/v1/vouchers/external/${e.id}`]);
    expect(await queued()).toBe(0);
  });

  it('a change to the chart in Gold reaches Ledger before the next entries', async () => {
    await prisma.ledgerLink.update({ where: { association_id: s.associationId }, data: { masters_due: false } });
    const head = await account('2005').catch(() => null) ?? await account('3001');
    await prisma.account.update({ where: { id: head.id }, data: { name: `${head.name} (renamed)` } });
    expect((await prisma.ledgerLink.findUniqueOrThrow({ where: { association_id: s.associationId } })).masters_due).toBe(true);
    calls.length = 0;
    await syncAssociation(s.associationId);
    const sentChart = calls.find((c) => c.path === '/api/v1/migration/accounts');
    expect(sentChart?.body.accounts.find((a: { code: string }) => a.code === head.code).name).toBe(`${head.name} (renamed)`);
    expect((await prisma.ledgerLink.findUniqueOrThrow({ where: { association_id: s.associationId } })).masters_due).toBe(false);
  });

  it('an entry Ledger refuses because its chart is out of date goes through after the chart is sent again', async () => {
    const e = await entry('Refused once', 15);
    let first = true;
    answer = (c) => (c.method === 'PUT' && c.path.startsWith('/api/v1/vouchers/external/') && first
      ? ((first = false), { status: 422, body: { error: '2005 Output CGST is not a control account and takes no party', code: 'INVALID_VOUCHER' } }) : undefined);
    calls.length = 0;
    await syncAssociation(s.associationId);
    answer = () => undefined;
    expect(calls.map((c) => c.path)).toEqual([`/api/v1/vouchers/external/${e.id}`, '/api/v1/migration/accounts', '/api/v1/migration/parties', `/api/v1/vouchers/external/${e.id}`]);
    expect(await queued()).toBe(0);
  });

  it('keeps an entry waiting, with the reason, while Ledger cannot be reached; Gold carries on', async () => {
    setLedgerFetch((async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch);
    const e = await entry('While Ledger is away', 75);
    await syncAssociation(s.associationId);
    const st = (await as(s.treasurer).get(`${API}/ledger`).expect(200)).body.data;
    expect(st).toMatchObject({ waiting: 1, failing: 1, syncError: expect.stringMatching(/could not be reached/) });
    setLedgerFetch(fakeLedger);
    calls.length = 0;
    await syncAssociation(s.associationId);
    expect(synced(e.id)).toHaveLength(1);
    expect((await as(s.treasurer).get(`${API}/ledger`).expect(200)).body.data).toMatchObject({ waiting: 0, failing: 0, syncError: null });
  });

  it('"Open in Integrata Ledger": a one-time link for the signed-in person, back to the page they were on', async () => {
    process.env.FRONTEND_URL = 'https://gold.example';
    calls.length = 0;
    const r = await as(s.treasurer).post(`${API}/ledger/open`, { returnPath: '/accounting/trial-balance' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.url).toBe('https://ledger.test/handover/lgh_once');
    const sent = calls.find((c) => c.path === '/api/v1/handover')!;
    expect(sent.body).toMatchObject({ user: { ref: s.treasurer.id, name: expect.any(String) }, returnUrl: 'https://gold.example/accounting/trial-balance' });
    // Only Gold's own pages to go back to.
    await as(s.treasurer).post(`${API}/ledger/open`, { returnPath: '//evil.example/x' }).expect(200);
    expect(calls.filter((c) => c.path === '/api/v1/handover')[1].body.returnUrl).toBe('https://gold.example/accounting');
    await as(s.residents[0]).post(`${API}/ledger/open`, {}).expect(403);
    delete process.env.FRONTEND_URL;
  });

  it("the treasurer sees where the books are kept: Administration → Integrata Ledger, read-only", async () => {
    const me = (await as(s.treasurer).get(`${API}/system/permissions`).expect(200)).body.data;
    expect(me.menuItems.system_ledger).toBe('accounting.view');
    expect(me.permissions).toContain('accounting.view');
    const st = (await as(s.treasurer).get(`${API}/ledger`).expect(200)).body.data;
    expect(st).toMatchObject({ status: 'CONNECTED', books: 'LEDGER', waiting: expect.any(Number), failing: expect.any(Number) });
    expect(st.connectedAt).toBeTruthy();
    expect(JSON.stringify(st)).not.toMatch(/lg_|posting_key|migration_key/);
    await as(s.treasurer).post(`${API}/ledger/associations/${s.associationId}/resend`, {}).expect(403);
  });

  it("a connected association's statements are drawn from Ledger's figures, on Gold's chart", async () => {
    calls.length = 0;
    const tb = (await as(s.treasurer).get(`${API}/accounting/journal/trial-balance?asOf=2027-03-31`).expect(200)).body.data;
    expect(tb).toMatchObject({ books: 'LEDGER', booksNotice: null, isBalanced: true });
    expect(tb.accounts.find((a: any) => a.code === '1001')).toMatchObject({ name: (await cash()).name, totalDebit: 12345.67 });
    expect(calls.find((c) => c.path === '/api/v1/reports/account-totals')).toBeTruthy();
    const ie = (await as(s.treasurer).get(`${API}/accounting/journal/income-expenditure?from=2026-04-01&to=2027-03-31`).expect(200)).body.data;
    expect(ie).toMatchObject({ books: 'LEDGER', totalIncome: 12345.67 });
    const bs = (await as(s.treasurer).get(`${API}/accounting/journal/balance-sheet?asOf=2027-03-31`).expect(200)).body.data;
    expect(bs).toMatchObject({ books: 'LEDGER', netSurplus: 12345.67 });
    const pnl = (await as(s.treasurer).get(`${API}/accounting/journal/pnl?from=2026-04-01&to=2027-03-31`).expect(200)).body.data;
    expect(pnl).toMatchObject({ books: 'LEDGER', totalIncome: 12345.67 });
  });

  it('a report read straight after posting sends what is queued first, so it shows the new entry', async () => {
    const e = await entry('Posted just now', 25);
    expect(await queued()).toBe(1);
    calls.length = 0;
    const tb = (await as(s.treasurer).get(`${API}/accounting/journal/trial-balance?asOf=2027-03-31`).expect(200)).body.data;
    expect(tb).toMatchObject({ books: 'LEDGER', booksNotice: null });
    const order = calls.map((c) => c.path);
    expect(order.indexOf(`/api/v1/vouchers/external/${e.id}`)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(`/api/v1/vouchers/external/${e.id}`)).toBeLessThan(order.indexOf('/api/v1/reports/account-totals'));
    expect(await queued()).toBe(0);
  });

  it("ledgers, sub-ledgers, cash book, day book, receipts and payments and schedules read Ledger's entries", async () => {
    const e = await entry('Dues received, as Ledger has it', 10);
    const cashAcc = await cash(), dues = await account('1004');
    const bp = await prisma.businessPartner.findFirstOrThrow({ where: { association_id: s.associationId } });
    ledgerVouchers = [{
      id: crypto.randomUUID(), number: 'RV-2026-27-0999', type: 'RV', date: '2026-07-01', narration: 'From Ledger', externalRef: e.id, createdAt: new Date().toISOString(),
      lines: [
        { id: crypto.randomUUID(), accountCode: '1001', partyRef: null, partyName: null, debit: { amount: '4321.00' }, credit: { amount: '0.00' }, narration: null },
        { id: crypto.randomUUID(), accountCode: '1004', partyRef: bp.id, partyName: bp.name, debit: { amount: '0.00' }, credit: { amount: '4321.00' }, narration: null },
      ],
    }];
    const fy = 'from=2026-04-01&to=2027-03-31';
    calls.length = 0;
    const ledger = (await as(s.treasurer).get(`${API}/accounting/journal/ledger?account_id=${cashAcc.id}&${fy}`).expect(200)).body.data;
    expect(ledger).toMatchObject({ books: 'LEDGER', closingBalance: 4321 });
    expect(ledger.rows).toEqual([expect.objectContaining({ reference_code: 'RV-2026-27-0999', narration: 'From Ledger', debit: 4321, source: e.source })]);
    expect(calls.find((c) => c.path === '/api/v1/reports/vouchers')).toBeTruthy();
    const cb = (await as(s.treasurer).get(`${API}/accounting/journal/cash-book?kind=CASH&${fy}`).expect(200)).body.data;
    expect(cb).toMatchObject({ books: 'LEDGER', totalReceipts: 4321, rows: [expect.objectContaining({ entry_id: e.id, particulars: dues.name, bp_name: bp.name })] });
    const db = (await as(s.treasurer).get(`${API}/accounting/journal/day-book?${fy}`).expect(200)).body.data;
    expect(db).toMatchObject({ books: 'LEDGER', entryCount: 1, grandTotal: 4321 });
    expect(db.days[0].entries[0].lines[1]).toMatchObject({ account_code: '1004', bp_name: bp.name });
    const rp = (await as(s.treasurer).get(`${API}/accounting/journal/receipts-payments?${fy}`).expect(200)).body.data;
    expect(rp).toMatchObject({ books: 'LEDGER', totalReceipts: 4321, receipts: [expect.objectContaining({ code: '1004', amount: 4321 })] });
    const sub = (await as(s.treasurer).get(`${API}/accounting/journal/ledger/sub?account_id=${dues.id}&${fy}`).expect(200)).body.data;
    expect(sub.books).toBe('LEDGER');
    expect(sub.bps.find((x: any) => x.bp.id === bp.id)).toMatchObject({ closingBalance: -4321 });
    const bs = (await as(s.treasurer).get(`${API}/accounting/journal/balance-sheet?asOf=2027-03-31&schedules=true`).expect(200)).body.data;
    expect(bs.schedules.find((x: any) => x.account.code === '1004').rows).toEqual([expect.objectContaining({ name: bp.name, amount: -4321 })]);
    const all = (await as(s.treasurer).get(`${API}/accounting/journal/ledger/all?${fy}`).expect(200)).body;
    expect(all.books).toBe('LEDGER');
    expect(all.data.find((x: any) => x.account.code === '1001').closingBalance).toBe(4321);
    ledgerVouchers = [];
  });

  it("falls back to Gold's copy, and says so, when Ledger cannot be reached", async () => {
    setLedgerFetch((async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch);
    const tb = (await as(s.treasurer).get(`${API}/accounting/journal/trial-balance?asOf=2027-03-31`).expect(200)).body.data;
    setLedgerFetch(fakeLedger);
    expect(tb).toMatchObject({ books: 'GOLD', booksNotice: expect.stringMatching(/could not be reached/) });
    expect(tb.accounts.find((a: any) => a.code === '1001').totalDebit).not.toBe(12345.67);
    setLedgerFetch((async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch);
    const cb = (await as(s.treasurer).get(`${API}/accounting/journal/cash-book?kind=CASH&from=2026-04-01&to=2027-03-31`).expect(200)).body.data;
    setLedgerFetch(fakeLedger);
    expect(cb).toMatchObject({ books: 'GOLD', booksNotice: expect.stringMatching(/could not be reached/) });
    expect(cb.totalReceipts).toBeGreaterThan(0);
  });

  it('the operator can send everything again; only a connected association can', async () => {
    calls.length = 0;
    const r = await as(operator).post(`${API}/ledger/associations/${s.associationId}/resend`, {});
    expect(r.status).toBe(202);
    expect(calls.filter((c) => c.method === 'PUT' && c.path.startsWith('/api/v1/vouchers/external/')).length).toBe(await prisma.journalEntry.count({ where: { association_id: s.associationId } }));
    expect(calls[0].path).toBe('/api/v1/migration/accounts');
  });
});

describe('Integrata Ledger: which control accounts are sub-ledgers', () => {
  it("dues, vendors' dues and banks stay CONTROL; any other head an association tags is a TAG", async () => {
    const { partyModeOf } = await import('../src/modules/ledger/ledger.service');
    expect(partyModeOf({ code: '1004', type: 'ASSET', bp_type: { name: 'Unit / Flat' } })).toBe('CONTROL');
    expect(partyModeOf({ code: '2004', type: 'LIABILITY', bp_type: { name: 'Vendor' } })).toBe('CONTROL');
    expect(partyModeOf({ code: '1002', type: 'ASSET', bp_type: { name: 'Bank' } })).toBe('CONTROL');
    expect(partyModeOf({ code: '1006', type: 'ASSET', bp_type: { name: 'Vendor' } })).toBe('TAG');
    expect(partyModeOf({ code: '4005', type: 'EXPENSE', bp_type: { name: 'Vendor' } })).toBe('TAG');
  });
});
