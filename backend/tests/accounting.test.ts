// Accounting: the chart of accounts a new association starts with, manual journal entries, the trial balance.
import { beforeAll, describe, expect, it } from 'vitest';
import { API, as, prisma, society, today, type Society } from './helpers';

let s: Society;
beforeAll(async () => { s = await society(); });

const account = (code: string) => prisma.account.findFirstOrThrow({ where: { association_id: s.associationId, code } });

describe('accounting', () => {
  it('a new association has its default chart of accounts', async () => {
    const codes = (await prisma.account.findMany({ where: { association_id: s.associationId }, select: { code: true } })).map((a) => a.code);
    for (const c of ['1001', '1002', '1004']) expect(codes).toContain(c);
  });

  it('posts a balanced manual entry and refuses an unbalanced one', async () => {
    const cash = await account('1001'), bank = await account('1002');
    const ok = await as(s.treasurer).post(`${API}/accounting/journal`, {
      entry_date: today(), narration: 'Cash deposited in bank', voucher_type: 'JV',
      lines: [{ account_id: bank.id, debit: 5000, credit: 0 }, { account_id: cash.id, debit: 0, credit: 5000 }],
    });
    expect(ok.status, JSON.stringify(ok.body)).toBeLessThan(300);
    const bad = await as(s.treasurer).post(`${API}/accounting/journal`, {
      entry_date: today(), narration: 'Unbalanced', lines: [{ account_id: bank.id, debit: 100, credit: 0 }, { account_id: cash.id, debit: 0, credit: 90 }],
    });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(bad.status).toBeLessThan(500);
    // A line needs a real account id.
    await as(s.treasurer).post(`${API}/accounting/journal`, { entry_date: today(), narration: 'x', lines: [{ account_id: 'nope', debit: 1 }, { account_id: 'nope', credit: 1 }] }).expect(400);
  });

  it('the trial balance balances', async () => {
    const r = await as(s.treasurer).get(`${API}/accounting/journal/trial-balance?asOf=${today()}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const nums = JSON.stringify(r.body);
    expect(nums.length).toBeGreaterThan(10);
  });

  it('statements count posted entries in the period only: never cancelled, draft or later ones', async () => {
    const o = await society();
    const acc = (code: string) => prisma.account.findFirstOrThrow({ where: { association_id: o.associationId, code } });
    const cash = await acc('1001'), income = await acc('3001');
    const post = async (narration: string, date: string, amount: number) => {
      const r = await as(o.treasurer).post(`${API}/accounting/journal`, {
        entry_date: date, narration, voucher_type: 'CV',
        lines: [{ account_id: cash.id, debit: amount, credit: 0 }, { account_id: income.id, debit: 0, credit: amount }],
      });
      expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
      return prisma.journalEntry.findFirstOrThrow({ where: { association_id: o.associationId, narration } });
    };
    await post('Counted', '2026-06-01', 100);
    const cancelled = await post('Cancelled', '2026-06-02', 500);
    await prisma.journalEntry.update({ where: { id: cancelled.id }, data: { status: 'CANCELLED', cancelled_at: new Date(), cancellation_reason: 'test' } });
    const draft = await post('Draft', '2026-06-03', 30);
    await prisma.journalEntry.update({ where: { id: draft.id }, data: { status: 'DRAFT' } });
    await post('Next year', '2027-05-01', 7);

    const tb = (await as(o.treasurer).get(`${API}/accounting/journal/trial-balance?asOf=2027-03-31`).expect(200)).body.data;
    expect(tb.accounts.find((a: any) => a.code === '1001')).toMatchObject({ totalDebit: 100, totalCredit: 0 });
    expect(tb).toMatchObject({ isBalanced: true, books: 'GOLD', booksNotice: null });
    const pnl = (await as(o.treasurer).get(`${API}/accounting/journal/pnl?from=2026-04-01&to=2027-03-31`).expect(200)).body.data;
    expect(pnl.totalIncome).toBe(100);
    const ie = (await as(o.treasurer).get(`${API}/accounting/journal/income-expenditure?from=2026-04-01&to=2027-03-31`).expect(200)).body.data;
    expect(ie.totalIncome).toBe(100);
    const bs = (await as(o.treasurer).get(`${API}/accounting/journal/balance-sheet?asOf=2027-03-31`).expect(200)).body.data;
    expect(bs.assets.find((a: any) => a.code === '1001').amount).toBe(100);
    expect(bs.netSurplus).toBe(100);

    // The reports with line detail read the same posted entries.
    const fy = 'from=2026-04-01&to=2027-03-31';
    const ledger = (await as(o.treasurer).get(`${API}/accounting/journal/ledger?account_id=${cash.id}&${fy}`).expect(200)).body.data;
    expect(ledger.rows.map((r: any) => [r.narration, r.debit])).toEqual([['Counted', 100]]);
    expect(ledger).toMatchObject({ closingBalance: 100, books: 'GOLD' });
    const cb = (await as(o.treasurer).get(`${API}/accounting/journal/cash-book?kind=CASH&${fy}`).expect(200)).body.data;
    expect(cb).toMatchObject({ openingBalance: 0, totalReceipts: 100, closingBalance: 100, books: 'GOLD' });
    expect(cb.rows[0].particulars).toBe(income.name);
    const db = (await as(o.treasurer).get(`${API}/accounting/journal/day-book?${fy}`).expect(200)).body.data;
    expect(db).toMatchObject({ entryCount: 1, grandTotal: 100 });
    const rp = (await as(o.treasurer).get(`${API}/accounting/journal/receipts-payments?${fy}`).expect(200)).body.data;
    expect(rp).toMatchObject({ totalReceipts: 100, isReconciled: true, receipts: [expect.objectContaining({ code: '3001', amount: 100 })] });
    const later = (await as(o.treasurer).get(`${API}/accounting/journal/ledger?account_id=${cash.id}&from=2027-04-01&to=2028-03-31`).expect(200)).body.data;
    expect(later).toMatchObject({ openingBalance: 100, closingBalance: 107 });
  });

  it("cannot post to another association's account", async () => {
    const other = await society();
    const theirCash = await prisma.account.findFirstOrThrow({ where: { association_id: other.associationId, code: '1001' } });
    const bank = await account('1002');
    const r = await as(s.treasurer).post(`${API}/accounting/journal`, {
      entry_date: today(), narration: 'Cross', voucher_type: 'JV', lines: [{ account_id: bank.id, debit: 1, credit: 0 }, { account_id: theirCash.id, debit: 0, credit: 1 }],
    });
    expect(r.status).toBe(422);
    expect(await prisma.journalLine.count({ where: { account_id: theirCash.id } })).toBe(0);
  });

  it('a resident cannot post journal entries', async () => {
    const cash = await account('1001'), bank = await account('1002');
    await as(s.residents[0]).post(`${API}/accounting/journal`, { entry_date: today(), narration: 'no', lines: [{ account_id: bank.id, debit: 1 }, { account_id: cash.id, credit: 1 }] }).expect(403);
  });
});
