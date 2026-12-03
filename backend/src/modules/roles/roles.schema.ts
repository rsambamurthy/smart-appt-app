import { z } from 'zod';

const perms = z.array(z.string().max(60)).max(100);
const approvals = z.array(z.string().max(40)).max(10);

export const createRoleSchema = z.object({
  name: z.string().trim().min(2, 'Give the role a name.').max(80),
  description: z.string().trim().max(300).nullish(),
  permissions: perms,
  approvals: approvals.optional(),
});

export const updateRoleSchema = z.object({
  name: z.string().trim().min(2, 'Give the role a name.').max(80).optional(),
  description: z.string().trim().max(300).nullish(),
  permissions: perms.optional(),
  approvals: approvals.optional(),
});

export const userRolesSchema = z.object({ roleIds: z.array(z.guid()).min(1, 'Give the person at least one role.').max(20) });
export const idParam = z.object({ id: z.guid() });
export const userIdParam = z.object({ userId: z.guid() });
