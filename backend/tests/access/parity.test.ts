// Who may call each route, before and after the move from roles to permissions (December 2026). The snapshot in
// tests/fixtures/access-before.json was recorded from the old requireRoles / requireMenuFeature guards; every route
// must still allow exactly those built-in roles with their default permissions (and the same API key scope).
import { describe, expect, it } from 'vitest';
import before from '../fixtures/access-before.json';
import { app } from '../../src/app';
import { routeGuards, type Guard } from './walk';
import { approverRoles, BUILT_IN_ROLES, permissions, rolePermissions, type Permission } from '../../src/lib/permissions';

/** Agreed differences from the old rules, each with its reason. */
const EXCEPTIONS: Record<string, string> = {
  // The Treasurer could read the compliance items list (its menu default) but not the compliance calendar page that
  // shows it (server: Manager and Committee). The page is governance.view's, so the Treasurer has neither now.
  'GET /api/v1/governance/compliance/items': 'MANAGER,COMMITTEE',
  // Reading account heads and business partners needs only accounting.view (December 2026): the Ledger's account list
  // was empty for anyone who could see the books but not post to them.
  'GET /api/v1/accounting/accounts': 'MANAGER,TREASURER,COMMITTEE',
  'GET /api/v1/accounting/bp-types': 'MANAGER,TREASURER,COMMITTEE',
  'GET /api/v1/accounting/service-types': 'MANAGER,TREASURER,COMMITTEE',
  'GET /api/v1/accounting/bp-masters': 'MANAGER,TREASURER,COMMITTEE',
  'GET /api/v1/accounting/bp-masters/units': 'MANAGER,TREASURER,COMMITTEE',
  'GET /api/v1/accounting/bp-masters/units/with-balances': 'MANAGER,TREASURER,COMMITTEE',
};

function allows(role: string, g: Guard): boolean {
  if (g.kind === 'platform') return false;
  if (g.kind === 'approver') return approverRoles(g.approval as 'expenses').includes(role);
  const mine = rolePermissions(role);
  const need = g.permissions as Permission[];
  return g.anyOf ? need.some((p) => mine.has(p)) : need.every((p) => mine.has(p));
}

describe('access parity', () => {
  const now = routeGuards(app);

  it('every route allows the same roles as before', () => {
    const was = new Map((before as { key: string; allowed: string[]; apiScope?: string }[]).map((r) => [r.key, r]));
    const diffs: string[] = [];
    for (const { key, guards } of now) {
      const old = was.get(key);
      if (!old) { diffs.push(`${key}: new route — add it to the snapshot on purpose`); continue; }
      const allowed = BUILT_IN_ROLES.filter((role) => guards.every((g) => allows(role, g))).join(',');
      const expected = EXCEPTIONS[key] ?? old.allowed.join(',');
      if (allowed !== expected) diffs.push(`${key}: before ${expected || '(platform only)'}, now ${allowed || '(platform only)'}`);
      const scope = guards.map((g) => g.apiScope).find(Boolean) ?? undefined;
      if (scope !== old.apiScope) diffs.push(`${key}: API key scope before ${old.apiScope}, now ${scope}`);
    }
    for (const k of was.keys()) if (!now.some((r) => r.key === k)) diffs.push(`${k}: route gone`);
    expect(diffs).toEqual([]);
  });

  it('no route checks a role any more', () => {
    for (const { guards } of now) for (const g of guards) expect(['can', 'approver', 'platform']).toContain(g.kind);
  });
});

describe('role permissions', () => {
  it('without Web Menu settings, each built-in role has its defaults (which already include what they require)', () => {
    for (const role of BUILT_IN_ROLES) expect([...rolePermissions(role)]).toEqual(permissions.roleDefaults(role));
  });

  it('a Web Menu item switched off takes its permission away; on gives it only when all its items are on', () => {
    expect(rolePermissions('COMMITTEE', { COMMITTEE: { pnl: false } }).has('accounting.view')).toBe(false);
    expect(rolePermissions('COMMITTEE', { COMMITTEE: { chart_of_accounts: true } }).has('accounting.post')).toBe(false);
    expect(rolePermissions('COMMITTEE', { COMMITTEE: { chart_of_accounts: true, business_partners: true, journal_entries_create: true } }).has('accounting.post')).toBe(true);
    expect(rolePermissions('MANAGER', { MANAGER: { system_branding: true } }).has('branding.manage')).toBe(true);
    expect(rolePermissions('TREASURER', { COMMITTEE: { pnl: false } }).has('accounting.view')).toBe(true);
  });

  it('expense approvers come from the approval setting, Committee by default', () => {
    expect(approverRoles('expenses')).toEqual(['COMMITTEE']);
    expect(approverRoles('expenses', { MANAGER: { expense_approval: true }, COMMITTEE: { expense_approval: false } })).toEqual(['MANAGER']);
  });
});
