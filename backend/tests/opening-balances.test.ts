// Opening balances typed on account and business-partner records: reviewed, then posted as journal entries and
// cleared, so they are counted once — in every report and, for a connected association, in Integrata Ledger.
import { beforeAll, describe, expect, it } from 'vitest';
import { API, as, prisma, society, type Society } from './helpers';

let s: Society;
const account = (code: string) => prisma.account.findFirstOrThrow({ where: { association_id: s.associationId, code } });

beforeAll(async () => {
  s = await society();
  const dues = await account('1004');
  const unitBp = await prisma.businessPartner.findFirst({ where: { association_id: s.associationId, bp_type_id: dues.bp_type_id! } })
    ?? await prisma.businessPartner.create({ data: { association_id: s.associationId, code: 'U-OB-1', name: `Flat ${s.units[0].flat_number}`, bp_category: 'UNIT', bp_type_id: dues.bp_type_id!, unit_id: s.units[0].id } });
  await prisma.account.update({ where: { id: (await account('1001')).id }, data: { opening_balance: 5000, opening_balance_type: 'DEBIT', opening_balance_date: new Date('2026-04-01') } });
  await prisma.businessPartner.update({ where: { id: unitBp.id }, data: { opening_balance: 1200, opening_balance_type: 'DEBIT', opening_balance_date: null } });
  // Typed on the control account itself: no partner, so it can't be posted as it stands.
  await prisma.account.update({ where: { id: dues.id }, data: { opening_balance: 300, opening_balance_type: 'DEBIT' } });
});

describe('opening balances typed on records', () => {
  it('lists each with where it goes, and why one cannot be posted yet', async () => {
    const o = (await as(s.committee).get(`${API}/accounting/opening-balances`).expect(200)).body.data;
    expect(o.ready).toBe(2);
    expect(o.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'ACCOUNT', account: expect.objectContaining({ code: '1001' }), amount: 5000, side: 'DEBIT', date: '2026-04-01', problem: null }),
      expect.objectContaining({ kind: 'PARTNER', account: expect.objectContaining({ code: '1004' }), amount: 1200, date: null, problem: null }),
      expect.objectContaining({ kind: 'ACCOUNT', account: expect.objectContaining({ code: '1004' }), problem: expect.stringMatching(/on each partner/) }),
    ]));
    const tb = (await as(s.treasurer).get(`${API}/accounting/journal/trial-balance?asOf=2027-03-31`).expect(200)).body.data;
    expect(tb.warnings.join(' ')).toMatch(/3 opening balance\(s\) typed/);
  });

  it('only those who post journal entries can post them; residents cannot see them', async () => {
    await as(s.committee).post(`${API}/accounting/opening-balances/post`, { asOn: '2026-04-01' }).expect(403);
    await as(s.residents[0]).get(`${API}/accounting/opening-balances`).expect(403);
    const bad = await as(s.treasurer).post(`${API}/accounting/opening-balances/post`, { asOn: 'April' });
    expect(bad.status).toBe(422);
  });

  it('posts one entry per date, the difference to opening balance equity, and clears what was posted', async () => {
    const r = await as(s.treasurer).post(`${API}/accounting/opening-balances/post`, { asOn: '2026-04-01' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data).toMatchObject({ left: 1, posted: [expect.objectContaining({ date: '2026-04-01', lines: 2, toEquity: 6200 })] });

    const entry = await prisma.journalEntry.findFirstOrThrow({ where: { association_id: s.associationId, reference_type: 'TYPED_OPENINGS' }, include: { lines: { include: { account: true } } } });
    expect(entry).toMatchObject({ status: 'POSTED', voucher_type: 'JV', source: 'AUTO' });
    const line = (code: string) => entry.lines.find((l) => l.account.code === code);
    expect(entry.lines).toHaveLength(3);
    expect(line('1001')).toMatchObject({ business_partner_id: null });
    expect(Number(line('1001')!.debit)).toBe(5000);
    expect(line('1004')!.business_partner_id).toBeTruthy();
    expect(Number(line('1004')!.debit)).toBe(1200);
    const equity = entry.lines.find((l) => l.account.code === '5003' || l.account.code === '5001')!;
    expect(Number(equity.credit)).toBe(6200);

    expect((await account('1001')).opening_balance).toBeNull();
    expect((await account('1004')).opening_balance).not.toBeNull();   // the one with a problem stays typed

    // Counted once: in the books, no longer "brought forward" on top.
    const cash = await account('1001');
    const ledger = (await as(s.treasurer).get(`${API}/accounting/journal/ledger?account_id=${cash.id}&from=2026-04-01&to=2027-03-31`).expect(200)).body.data;
    expect(ledger).toMatchObject({ baseOB: 0, closingBalance: 5000 });
    const tb = (await as(s.treasurer).get(`${API}/accounting/journal/trial-balance?asOf=2027-03-31`).expect(200)).body.data;
    expect(tb.accounts.find((a: any) => a.code === '1001')).toMatchObject({ totalDebit: 5000 });
    expect(tb.isBalanced).toBe(true);
    expect(tb.warnings.join(' ')).toMatch(/1 opening balance\(s\) typed/);

    const again = (await as(s.treasurer).get(`${API}/accounting/opening-balances`).expect(200)).body.data;
    expect(again).toMatchObject({ ready: 0, rows: [expect.objectContaining({ account: expect.objectContaining({ code: '1004' }) })] });
    const none = await as(s.treasurer).post(`${API}/accounting/opening-balances/post`, { asOn: '2026-04-01' });
    expect(none.status).toBe(422);
  });
});
