// Monthly dues: configuration, bills for every flat, an offline payment with its receipt and journal entry, undo.
import { beforeAll, describe, expect, it } from 'vitest';
import { API, as, prisma, society, type Society } from './helpers';

let s: Society;
const now = new Date();
const month = now.getMonth() + 1, year = now.getFullYear();

beforeAll(async () => {
  s = await society();
  const r = await as(s.treasurer).put(`${API}/dues/config`, { charge_type: 'FIXED', monthly_charge: 3000, due_day: 10, penalty_type: 'FLAT', penalty_value: 100, penalty_grace_days: 5 });
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
});

describe('dues', () => {
  it('generates one bill per flat for the month, once', async () => {
    const r = await as(s.treasurer).post(`${API}/dues/bills/generate`, { month, year });
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    const bills = await prisma.bill.findMany({ where: { association_id: s.associationId, period_month: month, period_year: year, one_time_due_id: null } });
    expect(bills).toHaveLength(s.units.length);
    for (const b of bills) expect(Number(b.base_amount)).toBe(3000);
    // Again: no duplicates.
    await as(s.treasurer).post(`${API}/dues/bills/generate`, { month, year });
    expect(await prisma.bill.count({ where: { association_id: s.associationId, period_month: month, period_year: year, one_time_due_id: null } })).toBe(s.units.length);
  });

  it("a resident sees their own flat's bill only", async () => {
    const r = await as(s.residents[0]).get(`${API}/dues/bills/my`).expect(200);
    const text = JSON.stringify(r.body);
    expect(text).toContain(s.units[0].id);
    expect(text).not.toContain(s.units[1].id);
  });

  it('records an offline payment, marks the bill paid and posts a balanced journal entry; undo reverses it', async () => {
    const bill = await prisma.bill.findFirstOrThrow({ where: { association_id: s.associationId, unit_id: s.units[1].id, period_month: month, period_year: year } });
    const r = await as(s.treasurer).post(`${API}/dues/payments/offline`, { bill_id: bill.id, amount: Number(bill.total_amount), mode: 'CASH', reference_no: 'R-1', payment_date: new Date().toISOString() });
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    expect((await prisma.bill.findUniqueOrThrow({ where: { id: bill.id } })).status).toBe('PAID');
    const payment = await prisma.payment.findFirstOrThrow({ where: { bill_id: bill.id } });

    const entries = await prisma.journalEntry.findMany({ where: { association_id: s.associationId }, include: { lines: true } });
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      const dr = e.lines.reduce((t, l) => t + Number(l.debit), 0), cr = e.lines.reduce((t, l) => t + Number(l.credit), 0);
      expect(dr).toBeCloseTo(cr, 2);
    }

    // A payment for another association's bill is refused.
    const other = await society();
    const foreign = await as(other.treasurer).post(`${API}/dues/payments/offline`, { bill_id: bill.id, amount: 1, mode: 'CASH', payment_date: new Date().toISOString() });
    expect(foreign.status).toBeGreaterThanOrEqual(400);

    const u = await as(s.treasurer).post(`${API}/dues/payments/${payment.id}/undo`, { reason: 'entered twice' });
    expect(u.status, JSON.stringify(u.body)).toBeLessThan(300);
    expect((await prisma.bill.findUniqueOrThrow({ where: { id: bill.id } })).status).toBe('UNPAID');
  });

  it('a payment needs a positive amount and a date', async () => {
    const bill = await prisma.bill.findFirstOrThrow({ where: { association_id: s.associationId, unit_id: s.units[2].id } });
    await as(s.treasurer).post(`${API}/dues/payments/offline`, { bill_id: bill.id, amount: -5, mode: 'CASH', payment_date: new Date().toISOString() }).expect(400);
    await as(s.treasurer).post(`${API}/dues/payments/offline`, { bill_id: bill.id, amount: 10, mode: 'CASH' }).expect(400);
  });
});
