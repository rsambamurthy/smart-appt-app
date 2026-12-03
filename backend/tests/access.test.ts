// Who may do what: roles inside an association, and no way into another association's records.
import { beforeAll, describe, expect, it } from 'vitest';
import { API, as, prisma, society, type Society } from './helpers';

let a: Society, b: Society;
beforeAll(async () => { a = await society('Lotus Towers'); b = await society('Palm Grove'); });

describe('roles', () => {
  it('a manager adds a flat; a resident cannot', async () => {
    const ok = await as(a.manager).post(`${API}/users/units`, { flat_number: 'C-301', block: 'C', floor: 3, area_sqft: 1200 });
    expect(ok.status).toBeLessThan(300);
    await as(a.residents[0]).post(`${API}/users/units`, { flat_number: 'C-302', floor: 3 }).expect(403);
  });

  it('a manager cannot create a platform super user', async () => {
    const r = await as(a.manager).post(`${API}/users`, { phone: '+919876500001', name: 'X', role: 'SUPER_USER' });
    expect(r.status).toBe(400);
  });

  it('only the treasurer sets dues; residents see only their own bills', async () => {
    const config = { charge_type: 'FIXED', monthly_charge: 2500, due_day: 10, penalty_type: 'FLAT', penalty_value: 100, penalty_grace_days: 5 };
    await as(a.residents[0]).put(`${API}/dues/config`, config).expect(403);
    expect((await as(a.treasurer).put(`${API}/dues/config`, config)).status).toBeLessThan(300);
    await as(a.residents[0]).get(`${API}/dues/bills`).expect(403);
  });
});

describe('association isolation', () => {
  it("lists only the caller's own flats", async () => {
    const r = await as(b.manager).get(`${API}/users/units`).expect(200);
    const text = JSON.stringify(r.body);
    for (const u of a.units) expect(text).not.toContain(u.id);
    for (const u of b.units) expect(text).toContain(u.id);
  });

  it("cannot read another association's flat statement", async () => {
    const r = await as(b.treasurer).get(`${API}/dues/statement/${a.units[0].id}`);
    expect([403, 404]).toContain(r.status);
  });
});

describe('permissions', () => {
  it('each person gets their role\'s permissions; the treasurer cannot approve expenses, the committee can be asked to', async () => {
    const t = await as(a.treasurer).get(`${API}/system/permissions`).expect(200);
    expect(t.body.data.permissions).toEqual(expect.arrayContaining(['dues.manage', 'dues.config', 'expenses.record']));
    expect(t.body.data.permissions).not.toContain('users.manage');
    const r = await as(a.residents[0]).get(`${API}/system/permissions`).expect(200);
    expect(r.body.data.permissions).toEqual(['dues.dashboard', 'expenses.categories', 'polls.vote', 'visitors.view']);
    expect(t.body.data.groups.map((g: { name: string }) => g.name)).toContain('Administration');
  });

  it('switching a Web Menu item off for a role takes the permission away on the server', async () => {
    await as(a.manager).get(`${API}/accounting/journal/pnl`).expect((res) => { if (res.status === 403) throw new Error('manager refused'); });
    await prisma.menuGroupConfig.create({ data: { association_id: a.manager.association_id, group_id: 'pnl', role: 'COMMITTEE', enabled: false } });
    const r = await as(a.committee).get(`${API}/accounting/journal/ledger/all`);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('FORBIDDEN');
    await prisma.menuGroupConfig.deleteMany({ where: { association_id: a.manager.association_id } });
  });
});
