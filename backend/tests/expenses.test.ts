// Expenses: the treasurer records one; amounts over the threshold wait for approval.
import { beforeAll, describe, expect, it } from 'vitest';
import { API, as, prisma, society, type Society } from './helpers';

let s: Society;
beforeAll(async () => { s = await society(); });

describe('expenses', () => {
  it('the treasurer records an expense; a resident cannot', async () => {
    const body = { expense_date: new Date().toISOString(), category: 'Housekeeping', vendor_name: 'Clean Co', amount: 1500, payment_mode: 'CASH', description: 'Monthly cleaning' };
    const r = await as(s.treasurer).post(`${API}/expenses`, body);
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    expect(await prisma.expense.count({ where: { association_id: s.associationId } })).toBe(1);
    await as(s.residents[0]).post(`${API}/expenses`, body).expect(403);
  });

  it('lists expenses for the association only', async () => {
    const other = await society();
    const r = await as(other.treasurer).get(`${API}/expenses`);
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toContain('Clean Co');
  });
});
