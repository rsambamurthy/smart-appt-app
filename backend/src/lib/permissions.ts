/**
 * Gold's permission catalogue (Integrata Standard 2.6, the kit's `definePermissions`): every API route checks a
 * permission here, never a role. Roles bundle permissions; the five built-in roles below carry what each role could
 * do before permissions existed (tests/access/parity.test.ts proves it route by route).
 *
 * Until Administration → Roles exists, an association changes its roles through Web Menu by Role: each menu item
 * belongs to one permission (`items`), and `rolePermissions` works out a role's permissions from those settings.
 * SUPER_USER is the platform operator and is outside association roles (`platformOnly`, and every permission).
 */
import { definePermissions } from '@integrata/server-kit';

const M = 'MANAGER', T = 'TREASURER', C = 'COMMITTEE', R = 'RESIDENT', G = 'GATE_STAFF';
export const BUILT_IN_ROLES = [M, T, C, R, G] as const;
export type BuiltInRole = (typeof BUILT_IN_ROLES)[number];

/** code, label, built-in roles that hold it, Web Menu items that switch it, permissions it needs. */
type Row = { code: string; label: string; roles: BuiltInRole[]; items?: string[]; requires?: string[] };
const GROUPS: { name: string; rows: Row[] }[] = [
  { name: 'Dues and receipts', rows: [
    { code: 'dues.view', label: "Every flat's bills, payments, arrears and statements", roles: [M, T, C], items: ['dues_bills', 'dues_one_time', 'dues_arrears', 'dues_statement'] },
    { code: 'dues.dashboard', label: 'Dues dashboard', roles: [M, T, C, R] },
    { code: 'dues.manage', label: 'Raise bills and one-time dues, record payments, penalties, UPI claims', roles: [M, T], items: ['dues_penalties', 'dues_upi_claims'], requires: ['dues.view'] },
    { code: 'dues.delete', label: 'Delete the bills of a one-time due', roles: [T], requires: ['dues.view'] },
    { code: 'dues.config', label: 'Fee configuration and Razorpay', roles: [T], items: ['dues_config', 'razorpay_config'] },
    { code: 'receipts.manage', label: 'Issue and cancel receipts', roles: [T], requires: ['dues.view'] },
  ] },
  { name: 'Expenses', rows: [
    { code: 'expenses.view', label: 'Expenses, budgets and the expense dashboard', roles: [M, T, C] },
    { code: 'expenses.categories', label: 'Expense categories', roles: [M, T, C, R] },
    { code: 'expenses.record', label: 'Record and edit expenses, set budgets', roles: [T], requires: ['expenses.view'] },
    { code: 'expenses.manage', label: 'Categories, recurring expenses and provisions, delete expenses', roles: [M, T], items: ['recurring_expenses'], requires: ['expenses.view'] },
  ] },
  { name: 'Accounting', rows: [
    { code: 'accounting.view', label: 'Journal entries, ledgers, books and financial statements', roles: [M, T, C],
      items: ['journal_entries', 'ledger', 'pnl', 'balance_sheet', 'trial_balance', 'cash_book', 'day_book', 'receipts_payments', 'income_expenditure', 'system_ledger', 'opening_balances'] },
    { code: 'accounting.post', label: 'Create and edit journal entries, chart of accounts, business partners', roles: [M, T], items: ['journal_entries_create', 'chart_of_accounts', 'business_partners'], requires: ['accounting.view'] },
    { code: 'accounting.close', label: 'Close and reopen financial years', roles: [M, T], items: ['fy_closure'], requires: ['accounting.view'] },
  ] },
  { name: 'Units and residents', rows: [
    { code: 'units.view', label: 'All flats and who lives there', roles: [M, T, C] },
    { code: 'units.manage', label: 'Add and edit flats', roles: [M], items: ['admin_units'], requires: ['units.view'] },
  ] },
  { name: 'Governance', rows: [
    { code: 'governance.view', label: 'Meetings, committees, register of members, compliance calendar', roles: [M, C], items: ['gov_meetings', 'gov_committees', 'gov_register', 'gov_compliance'] },
    { code: 'governance.organise', label: 'Run meetings, agendas, attendance, minutes, elections, compliance tasks', roles: [M, C], requires: ['governance.view'] },
    { code: 'governance.admin', label: 'Committees, register changes, compliance items, election results, governance settings', roles: [M], requires: ['governance.view'] },
  ] },
  { name: 'Community', rows: [
    { code: 'announcements.post', label: 'Post announcements, polls and documents', roles: [M, C] },
    { code: 'announcements.admin', label: 'Delete documents, see who has read an announcement', roles: [M], requires: ['announcements.post'] },
    { code: 'polls.vote', label: 'Vote in polls', roles: [C, R] },
  ] },
  { name: 'Maintenance', rows: [
    { code: 'maintenance.view', label: 'Every service request and the dashboard', roles: [M, C] },
    { code: 'maintenance.update', label: 'Change the status of a service request', roles: [M, G] },
    { code: 'maintenance.manage', label: 'Assign and delete service requests', roles: [M], requires: ['maintenance.view'] },
  ] },
  { name: 'Visitors', rows: [
    { code: 'visitors.view', label: 'Visitor log (residents see their own flat)', roles: [M, T, C, R, G], items: ['visitors_log'] },
    { code: 'visitors.gate', label: 'Gate dashboard: walk-ins, deliveries, QR, entry and exit', roles: [G], items: ['visitors_gate'] },
  ] },
  { name: 'Reports', rows: [
    { code: 'reports.view', label: 'Insights', roles: [M, T, C], items: ['reports_insights'] },
  ] },
  { name: 'Administration', rows: [
    { code: 'users.manage', label: 'Users, residents and roles', roles: [M], items: ['admin_users', 'admin_roles', 'system_web_menu', 'system_mobile_menu'] },
    { code: 'settings.manage', label: 'Association settings and the expense threshold', roles: [M], items: ['expense_threshold'] },
    { code: 'branding.manage', label: 'Branding of the apps', roles: [], items: ['system_branding'] },
    { code: 'integrations.manage', label: 'API keys and webhooks', roles: [M], items: ['system_integration_keys'] },
    { code: 'audit.view', label: 'Audit trail', roles: [M], items: ['system_audit_log'] },
  ] },
];

const ROWS = GROUPS.flatMap((g) => g.rows);

const ROLE_TEXT: Record<BuiltInRole, { name: string; description: string }> = {
  MANAGER: { name: 'Manager', description: 'Runs the association day to day: flats, people, roles and settings' },
  TREASURER: { name: 'Treasurer', description: 'Dues, receipts, expenses and the books' },
  COMMITTEE: { name: 'Committee member', description: 'Sees the accounts, runs meetings and approves expenses' },
  RESIDENT: { name: 'Resident', description: 'Own bills, visitors, service requests and announcements' },
  GATE_STAFF: { name: 'Gate staff', description: 'Gate dashboard: visitors, deliveries, entry and exit' },
};
export const builtInRoleText = (key: string) => ROLE_TEXT[key as BuiltInRole];

export const permissions = definePermissions({
  groups: GROUPS.map((g) => ({ name: g.name, items: g.rows.map(({ code, label, requires }) => ({ code, label, requires })) })),
  roles: BUILT_IN_ROLES.map((key) => ({
    key,
    name: ROLE_TEXT[key].name,
    description: ROLE_TEXT[key].description,
    permissions: ROWS.filter((r) => r.roles.includes(key)).map((r) => r.code),
  })),
});
export type Permission = (typeof permissions.codes)[number];

/** Web Menu item → the permission it switches. */
export const MENU_ITEM_PERMISSION: Record<string, Permission> = Object.fromEntries(
  ROWS.flatMap((r) => (r.items ?? []).map((i) => [i, r.code as Permission])),
);

/** Approval levels (not permissions): the Web Menu item that said which roles approve, its default, and its wording. */
export const APPROVERS = { expenses: { item: 'expense_approval', roles: [C] as BuiltInRole[], label: 'Approve expenses above the threshold' } } as const;
export type Approval = keyof typeof APPROVERS;
/** Sidebar / feature items that follow an approval level instead of a permission. */
export const MENU_ITEM_APPROVAL: Record<string, Approval> = Object.fromEntries(
  (Object.entries(APPROVERS) as [Approval, (typeof APPROVERS)[Approval]][]).map(([k, a]) => [a.item, k]),
);

/** Web Menu settings of one association: role → item → on/off (only the cells someone changed). */
export type MenuOverrides = Record<string, Record<string, boolean>>;

/**
 * A built-in role's permissions for an association. A permission switched by menu items is held when every one of
 * its items is on for the role (a setting, else the role's default); the others are the role's defaults.
 */
export function rolePermissions(role: string, overrides: MenuOverrides = {}): Set<Permission> {
  const mine = overrides[role] ?? {};
  const out = new Set<Permission>();
  for (const r of ROWS) {
    const byDefault = (r.roles as string[]).includes(role);
    const held = r.items?.length ? r.items.every((i) => mine[i] ?? byDefault) : byDefault;
    if (held) out.add(r.code as Permission);
  }
  return out;
}

/** The roles that approve at an approval level, for an association. */
export function approverRoles(kind: keyof typeof APPROVERS, overrides: MenuOverrides = {}): string[] {
  const a = APPROVERS[kind];
  return BUILT_IN_ROLES.filter((role) => overrides[role]?.[a.item] ?? (a.roles as string[]).includes(role));
}
