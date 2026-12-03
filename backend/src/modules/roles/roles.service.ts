/**
 * Roles per association and the roles each person holds — the VendorGate model (Integrata Standard 2.6).
 *
 * - The five built-in roles are created the first time an association needs them (`ensureRoles`), from the
 *   association's old Web Menu by Role settings (`rolePermissions`, `approverRoles`), so nobody's access changes.
 *   An association may then change them (except the Manager's Administration permissions — see `LOCKED`) and add its own.
 * - A person holds the roles in `user_roles`; with none, they hold the built-in role named by `users.role`.
 *   `users.role` stays the person's main role for the apps (resident, gate staff…) and is kept in step on save.
 * - What a person may do = every permission of every role they hold (`permissionsFor`).
 */
import { AuditAction, Prisma, UserRole } from '@prisma/client';
import prisma from '../../config/database';
import { auditService } from '../../services/audit.service';
import { ConflictError, NotFoundError, UnprocessableError } from '../../utils/errors';
import {
  APPROVERS, type Approval, approverRoles, BUILT_IN_ROLES, builtInRoleText, type MenuOverrides, type Permission, permissions, rolePermissions,
} from '../../lib/permissions';

/** The Manager role always keeps users.manage, so an association cannot lock itself out of Roles. */
const LOCKED: Record<string, Permission[]> = { MANAGER: ['users.manage'] };
/** Granted by the platform operator, not chosen on the association's Roles screen: kept as it is on every save. */
const PLATFORM_GRANTED: Permission[] = ['branding.manage'];
/** Main role kept in users.role, in order of precedence, when a person holds several built-in roles. */
const MAIN_ORDER: UserRole[] = [UserRole.MANAGER, UserRole.TREASURER, UserRole.COMMITTEE, UserRole.GATE_STAFF, UserRole.RESIDENT];

type RoleRow = Prisma.RoleGetPayload<object>;

async function menuOverrides(associationId: string): Promise<MenuOverrides> {
  const rows = await prisma.menuGroupConfig.findMany({ where: { association_id: associationId }, select: { group_id: true, role: true, enabled: true } });
  const out: MenuOverrides = {};
  for (const r of rows) (out[r.role] ??= {})[r.group_id] = r.enabled;
  return out;
}

/** Creates the built-in roles once (safe when two requests race: the unique key decides). */
export async function ensureRoles(associationId: string): Promise<void> {
  if (await prisma.role.count({ where: { association_id: associationId, built_in: true } }) >= BUILT_IN_ROLES.length) return;
  const overrides = await menuOverrides(associationId);
  await prisma.role.createMany({
    skipDuplicates: true,
    data: BUILT_IN_ROLES.map((key) => ({
      association_id: associationId,
      key,
      name: builtInRoleText(key).name,
      description: builtInRoleText(key).description,
      permissions: [...rolePermissions(key, overrides)],
      approvals: (Object.keys(APPROVERS) as Approval[]).filter((a) => approverRoles(a, overrides).includes(key)),
      built_in: true,
    })),
  });
}

/** The roles a person holds: their grants, else the built-in role of users.role. */
export async function rolesOf(user: { id: string; association_id: string; role: string }): Promise<RoleRow[]> {
  await ensureRoles(user.association_id);
  const grants = await prisma.userRoleGrant.findMany({ where: { user_id: user.id, role: { association_id: user.association_id } }, include: { role: true } });
  if (grants.length) return grants.map((g) => g.role);
  const own = await prisma.role.findUnique({ where: { association_id_key: { association_id: user.association_id, key: user.role } } });
  return own ? [own] : [];
}

export function permissionsOfRoles(roles: RoleRow[]): Set<Permission> {
  return new Set(roles.flatMap((r) => r.permissions).filter((p): p is Permission => permissions.has(p)));
}

export const approvalsOfRoles = (roles: RoleRow[]) => new Set(roles.flatMap((r) => r.approvals));

const keyFor = (name: string) => `CUSTOM_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24)}`;

function cleanPermissions(key: string | null, list: string[], before: readonly string[] = []): string[] {
  const unknown = list.filter((p) => !permissions.has(p));
  if (unknown.length) throw new UnprocessableError(`Unknown permission: ${unknown.slice(0, 20).join(', ')}`);
  const out = new Set<string>(permissions.normalise(list.filter((p) => !(PLATFORM_GRANTED as string[]).includes(p))));
  for (const p of PLATFORM_GRANTED) if (before.includes(p)) out.add(p);
  for (const p of (key && LOCKED[key]) || []) out.add(p);
  return permissions.normalise(out);
}

function cleanApprovals(list: string[] = []): string[] {
  const bad = list.filter((a) => !(a in APPROVERS));
  if (bad.length) throw new UnprocessableError(`Unknown approval: ${bad.join(', ')}`);
  return [...new Set(list)];
}

export const rolesService = {
  /** Every role of the association with how many people hold it, and the catalogue for the screen. */
  async list(associationId: string) {
    await ensureRoles(associationId);
    const roles = await prisma.role.findMany({ where: { association_id: associationId }, orderBy: [{ built_in: 'desc' }, { created_at: 'asc' }] });
    const people = await prisma.user.findMany({
      where: { association_id: associationId, is_active: true, deleted_at: null },
      select: { id: true, role: true, role_grants: { select: { role_id: true } } },
    });
    const holders = (r: RoleRow) => people.filter((u) => (u.role_grants.length ? u.role_grants.some((g) => g.role_id === r.id) : u.role === r.key)).length;
    const order = (k: string) => { const i = (BUILT_IN_ROLES as readonly string[]).indexOf(k); return i < 0 ? 99 : i; };
    return {
      roles: roles
        .sort((a, b) => order(a.key) - order(b.key))
        .map((r) => ({ id: r.id, key: r.key, name: r.name, description: r.description, permissions: r.permissions, approvals: r.approvals, builtIn: r.built_in, alwaysKept: LOCKED[r.key] ?? [], users: holders(r) })),
      groups: permissions.groups
        .map((g) => ({ ...g, items: g.items.filter((i) => !(PLATFORM_GRANTED as string[]).includes(i.code)) }))
        .filter((g) => g.items.length),
      approvals: Object.entries(APPROVERS).map(([code, a]) => ({ code, label: a.label })),
    };
  },

  async create(associationId: string, body: { name: string; description?: string | null; permissions: string[]; approvals?: string[] }) {
    await ensureRoles(associationId);
    const key = keyFor(body.name);
    if (key === 'CUSTOM_') throw new UnprocessableError('Give the role a name.');
    if (await prisma.role.findFirst({ where: { association_id: associationId, OR: [{ key }, { name: { equals: body.name.trim(), mode: 'insensitive' } }] } })) {
      throw new ConflictError(`There is already a role called ${body.name.trim()}.`);
    }
    const role = await prisma.role.create({
      data: { association_id: associationId, key, name: body.name.trim(), description: body.description?.trim() || null, permissions: cleanPermissions(null, body.permissions), approvals: cleanApprovals(body.approvals) },
    });
    await auditService.record({ entity_type: 'role', entity_id: role.id, association_id: associationId, action: AuditAction.CREATE, summary: `Created role ${role.name}`, new_value: { permissions: role.permissions, approvals: role.approvals } });
    return role;
  },

  async update(associationId: string, id: string, body: { name?: string; description?: string | null; permissions?: string[]; approvals?: string[] }) {
    const role = await prisma.role.findFirst({ where: { id, association_id: associationId } });
    if (!role) throw new NotFoundError('Role');
    const data: Prisma.RoleUpdateInput = {};
    if (body.name !== undefined) {
      const name = body.name.trim();
      if (!name) throw new UnprocessableError('Give the role a name.');
      if (await prisma.role.findFirst({ where: { association_id: associationId, id: { not: id }, name: { equals: name, mode: 'insensitive' } } })) throw new ConflictError(`There is already a role called ${name}.`);
      data.name = name;
    }
    if (body.description !== undefined) data.description = body.description?.trim() || null;
    if (body.permissions) data.permissions = cleanPermissions(role.key, body.permissions, role.permissions);
    if (body.approvals) data.approvals = cleanApprovals(body.approvals);
    const saved = await prisma.role.update({ where: { id }, data });
    await auditService.record({
      entity_type: 'role', entity_id: id, association_id: associationId, action: AuditAction.UPDATE, summary: `Changed role ${saved.name}`,
      old_value: { name: role.name, permissions: role.permissions, approvals: role.approvals },
      new_value: { name: saved.name, permissions: saved.permissions, approvals: saved.approvals },
    });
    return saved;
  },

  async remove(associationId: string, id: string) {
    const role = await prisma.role.findFirst({ where: { id, association_id: associationId }, include: { _count: { select: { grants: true } } } });
    if (!role) throw new NotFoundError('Role');
    if (role.built_in) throw new UnprocessableError('Built-in roles cannot be deleted; change their permissions instead.');
    if (role._count.grants) throw new UnprocessableError(`${role.name} is held by ${role._count.grants} ${role._count.grants === 1 ? 'person' : 'people'}. Take it away from them first.`);
    await prisma.role.delete({ where: { id } });
    await auditService.record({ entity_type: 'role', entity_id: id, association_id: associationId, action: AuditAction.DELETE, summary: `Deleted role ${role.name}` });
  },

  /** Who holds which roles (user id → role ids), for the Users screen. */
  async assignments(associationId: string) {
    await ensureRoles(associationId);
    const [roles, people] = await Promise.all([
      prisma.role.findMany({ where: { association_id: associationId }, select: { id: true, key: true } }),
      prisma.user.findMany({ where: { association_id: associationId, deleted_at: null }, select: { id: true, role: true, role_grants: { select: { role_id: true } } } }),
    ]);
    const byKey = new Map(roles.map((r) => [r.key, r.id]));
    return Object.fromEntries(people.map((u) => [u.id, u.role_grants.length ? u.role_grants.map((g) => g.role_id) : [byKey.get(u.role)].filter(Boolean) as string[]]));
  },

  /** Gives a person exactly these roles; their main role (users.role) follows the strongest built-in one. */
  async setUserRoles(associationId: string, userId: string, roleIds: string[], actorId?: string) {
    const user = await prisma.user.findFirst({ where: { id: userId, association_id: associationId, deleted_at: null } });
    if (!user) throw new NotFoundError('User');
    if (user.role === UserRole.SUPER_USER) throw new UnprocessableError('The platform operator has no association roles.');
    const ids = [...new Set(roleIds)];
    if (!ids.length) throw new UnprocessableError('Give the person at least one role.');
    const roles = await prisma.role.findMany({ where: { association_id: associationId, id: { in: ids } } });
    if (roles.length !== ids.length) throw new NotFoundError('Role');
    if (userId === actorId && !roles.some((r) => r.permissions.includes('users.manage'))) {
      throw new UnprocessableError('You would lose access to Users and Roles. Keep a role that has it, or ask another manager.');
    }
    const main = MAIN_ORDER.find((k) => roles.some((r) => r.key === k)) ?? user.role;
    const before = await this.assignments(associationId).then((a) => a[userId] ?? []);
    await prisma.$transaction([
      prisma.userRoleGrant.deleteMany({ where: { user_id: userId } }),
      prisma.userRoleGrant.createMany({ data: ids.map((role_id) => ({ user_id: userId, role_id })) }),
      prisma.user.update({ where: { id: userId }, data: { role: main } }),
    ]);
    await auditService.record({
      entity_type: 'user', entity_id: userId, association_id: associationId, action: AuditAction.UPDATE,
      summary: `Roles of ${user.name}: ${roles.map((r) => r.name).join(', ')}`, old_value: { roles: before }, new_value: { roles: ids, main },
    });
    return { roleIds: ids, main };
  },
};
