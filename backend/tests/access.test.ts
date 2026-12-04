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

  it("an association's old Web Menu settings become its built-in roles' permissions", async () => {
    const aid = a.manager.association_id;
    await prisma.role.deleteMany({ where: { association_id: aid } });
    await prisma.menuGroupConfig.create({ data: { association_id: aid, group_id: 'pnl', role: 'COMMITTEE', enabled: false } });
    const r = await as(a.committee).get(`${API}/accounting/journal/ledger/all`);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('FORBIDDEN');
    const committee = await prisma.role.findUniqueOrThrow({ where: { association_id_key: { association_id: aid, key: 'COMMITTEE' } } });
    expect(committee.permissions).not.toContain('accounting.view');
    expect(committee.approvals).toEqual(['expenses']);
    await prisma.menuGroupConfig.deleteMany({ where: { association_id: aid } });
    await prisma.role.update({ where: { id: committee.id }, data: { permissions: [...committee.permissions, 'accounting.view'] } });
  });
});

describe('accounting screens', () => {
  it('whoever can see the books gets the account heads for the Ledger list, but cannot add one', async () => {
    const r = await as(b.committee).get(`${API}/accounting/accounts`);
    expect(r.status).toBe(200);
    await as(b.committee).post(`${API}/accounting/accounts`, { code: '9999', name: 'Test', type: 'EXPENSE' }).expect(403);
    await as(b.residents[0]).get(`${API}/accounting/accounts`).expect(403);
  });

  it('a treasurer whose role lost posting can still list account heads with accounting.view', async () => {
    const aid = b.manager.association_id;
    await as(b.treasurer).get(`${API}/system/permissions`).expect(200); // creates the association's roles
    const t = await prisma.role.findUniqueOrThrow({ where: { association_id_key: { association_id: aid, key: 'TREASURER' } } });
    await prisma.role.update({ where: { id: t.id }, data: { permissions: t.permissions.filter((p) => p !== 'accounting.post') } });
    try {
      expect((await as(b.treasurer).get(`${API}/accounting/accounts`)).status).toBe(200);
    } finally {
      await prisma.role.update({ where: { id: t.id }, data: { permissions: t.permissions } });
    }
  });
});

describe('Administration → Roles (as VendorGate)', () => {
  it('lists the five built-in roles with their permissions and who holds them', async () => {
    const r = await as(b.manager).get(`${API}/roles`).expect(200);
    expect(r.body.data.roles.map((x: { key: string }) => x.key)).toEqual(['MANAGER', 'TREASURER', 'COMMITTEE', 'RESIDENT', 'GATE_STAFF']);
    const t = r.body.data.roles.find((x: { key: string }) => x.key === 'TREASURER');
    expect(t.permissions).toEqual(expect.arrayContaining(['dues.manage', 'dues.config']));
    expect(t.users).toBe(1);
    await as(b.treasurer).get(`${API}/roles`).expect(403);
  });

  it('a new role with chosen permissions, given to a resident beside their own role', async () => {
    const made = await as(b.manager).post(`${API}/roles`, { name: 'Facility manager', description: 'Looks after service requests', permissions: ['maintenance.manage'] }).expect(201);
    expect(made.body.data.permissions).toEqual(['maintenance.view', 'maintenance.manage']);
    const roles = (await as(b.manager).get(`${API}/roles`)).body.data.roles as { id: string; key: string }[];
    const resident = roles.find((x) => x.key === 'RESIDENT')!;
    const who = b.residents[0];
    await as(who).get(`${API}/maintenance/dashboard`).expect(403);
    const saved = await as(b.manager).put(`${API}/roles/users/${who.id}`, { roleIds: [resident.id, made.body.data.id] }).expect(200);
    expect(saved.body.data.main).toBe('RESIDENT');
    expect((await as(who).get(`${API}/maintenance/dashboard`)).status).toBe(200);
    await as(who).put(`${API}/dues/config`, {}).expect(403);
    const mine = (await as(who).get(`${API}/system/permissions`)).body.data.permissions;
    expect(mine).toEqual(expect.arrayContaining(['maintenance.manage', 'dues.dashboard']));
    const assigned = (await as(b.manager).get(`${API}/roles/assignments`)).body.data;
    expect(assigned[who.id].sort()).toEqual([resident.id, made.body.data.id].sort());
    await as(b.manager).del(`${API}/roles/${made.body.data.id}`).expect(422);
  });

  it('the Manager keeps Users and roles, built-in roles cannot be deleted, and a manager cannot remove their own access', async () => {
    const roles = (await as(b.manager).get(`${API}/roles`)).body.data.roles as { id: string; key: string; permissions: string[] }[];
    const manager = roles.find((x) => x.key === 'MANAGER')!;
    const saved = await as(b.manager).patch(`${API}/roles/${manager.id}`, { permissions: ['dues.view'] }).expect(200);
    expect(saved.body.data.permissions).toEqual(expect.arrayContaining(['dues.view', 'users.manage']));
    await as(b.manager).del(`${API}/roles/${manager.id}`).expect(422);
    const resident = roles.find((x) => x.key === 'RESIDENT')!;
    await as(b.manager).put(`${API}/roles/users/${b.manager.id}`, { roleIds: [resident.id] }).expect(422);
    await as(a.manager).patch(`${API}/roles/${manager.id}`, { name: 'Boss' }).expect(404);
    await as(b.manager).patch(`${API}/roles/${manager.id}`, { permissions: manager.permissions }).expect(200);
  });
});
