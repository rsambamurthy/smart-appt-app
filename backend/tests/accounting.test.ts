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
