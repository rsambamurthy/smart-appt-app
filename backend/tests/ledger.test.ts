// Integrata Ledger, step 1: the platform operator prepares an association's books in Ledger, migrates Gold's accounting
// into it and compares every year. A stand-in Ledger records what Gold sends and answers as Ledger does.
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setLedgerFetch } from '../src/modules/ledger/ledger.service';
import { API, as, newPhone, prisma, society, type Society } from './helpers';

type Call = { method: string; path: string; body: any; auth: string };
const calls: Call[] = [];
let answer: (c: Call) => { status: number; body: unknown } | undefined = () => undefined;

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
