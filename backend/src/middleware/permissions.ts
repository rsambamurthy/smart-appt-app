/**
 * Route guards. Every API route that is not open to all signed-in users checks a permission from the catalogue
 * (lib/permissions.ts) — never a role:
 *
 *   router.post('/bills/generate', can('dues.manage'), …)
 *
 * A person's permissions are every permission of every role they hold in their association (modules/roles), worked
 * out once per request; approval authority comes from the roles' approval levels. SUPER_USER (the platform
 * operator) holds every permission; `platformOnly` is for platform screens. An Integration API Key passes only
 * where the route names its scope (`{ apiScope }`).
 *
 * Each guard carries its rule on `fn.guard`, which tests/access/parity.test.ts reads to prove who may call each route.
 */
import type { NextFunction, Response } from 'express';
import { UserRole } from '@prisma/client';
import { AuthRequest } from '../types';
import { ForbiddenError, UnauthorizedError } from '../utils/errors';
import { type Approval, type Permission, permissions } from '../lib/permissions';
import { approvalsOfRoles, permissionsOfRoles, rolesOf } from '../modules/roles/roles.service';

type Guard = ((req: AuthRequest, res: Response, next: NextFunction) => void) & { guard: Record<string, unknown> };
const DENIED = 'You do not have access to this. Ask your Manager to add it to your role.';

/** The roles the signed-in person holds, read once per request. */
function myRoles(req: AuthRequest) {
  const r = req as AuthRequest & { _roles?: ReturnType<typeof rolesOf> };
  r._roles ??= rolesOf(req.user!);
  return r._roles;
}

/** What the signed-in person may do in their association: every permission of every role they hold. */
export async function permissionsOf(req: AuthRequest): Promise<Set<Permission>> {
  if (!req.user) return new Set();
  if (req.user.role === UserRole.SUPER_USER) return new Set(permissions.codes as Permission[]);
  return permissionsOfRoles(await myRoles(req));
}

/** The approval levels the signed-in person acts on (from their roles). */
export async function approvalsOf(req: AuthRequest): Promise<Set<string>> {
  if (!req.user) return new Set();
  if (req.user.role === UserRole.SUPER_USER) return new Set();
  return approvalsOfRoles(await myRoles(req));
}

function guard(rule: Record<string, unknown>, check: (req: AuthRequest) => Promise<boolean>, apiScope?: string): Guard {
  const fn = ((req: AuthRequest, _res: Response, next: NextFunction) => {
    if (req.apiKey) {
      if (apiScope && req.apiKey.scopes.includes(apiScope)) return next();
      return next(apiScope ? new ForbiddenError(`This API key is not scoped for '${apiScope}'.`) : new UnauthorizedError());
    }
    if (!req.user) return next(new UnauthorizedError());
    if (req.user.role === UserRole.SUPER_USER) return next();
    check(req).then((ok) => next(ok ? undefined : new ForbiddenError(DENIED)), next);
  }) as Guard;
  fn.guard = { ...rule, ...(apiScope ? { apiScope } : {}) };
  return fn;
}

/** The person must hold every permission listed (or, with `anyOf`, one of them). */
export function can(need: Permission | Permission[], opts: { anyOf?: boolean; apiScope?: string } = {}): Guard {
  const list = Array.isArray(need) ? need : [need];
  for (const p of list) if (!permissions.has(p)) throw new Error(`can(): unknown permission ${p}`);
  return guard({ kind: 'can', permissions: list, anyOf: !!opts.anyOf }, async (req) => {
    const mine = await permissionsOf(req);
    return opts.anyOf ? list.some((p) => mine.has(p)) : list.every((p) => mine.has(p));
  }, opts.apiScope);
}

/** Approval authority is not a permission: the roles of an approval level may act (expenses: Committee by default). */
export function approver(kind: Approval, opts: { apiScope?: string } = {}): Guard {
  return guard({ kind: 'approver', approval: kind }, async (req) => approvalsOfRoles(await myRoles(req)).has(kind), opts.apiScope);
}

/** Platform screens (all associations, subscriptions): the platform operator only. */
export const platformOnly: Guard = guard({ kind: 'platform' }, async () => false);
