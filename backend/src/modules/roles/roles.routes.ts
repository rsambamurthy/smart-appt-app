// Administration → Roles: roles bundle permissions; a person can hold several roles (as VendorGate).
import { Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { can } from '../../middleware/permissions';
import { validate } from '../../middleware/validate';
import { AuthRequest } from '../../types';
import { rolesService } from './roles.service';
import { createRoleSchema, idParam, updateRoleSchema, userIdParam, userRolesSchema } from './roles.schema';

const router = Router();
router.use(authenticate);

const aid = (req: AuthRequest) => req.user!.association_id;

router.get('/', can('users.manage'), async (req: AuthRequest, res, next) => {
  try { res.json({ data: await rolesService.list(aid(req)) }); } catch (err) { next(err); }
});

router.post('/', can('users.manage'), validate(createRoleSchema), async (req: AuthRequest, res, next) => {
  try { res.status(201).json({ data: await rolesService.create(aid(req), req.body) }); } catch (err) { next(err); }
});

router.patch('/:id', can('users.manage'), validate(idParam, 'params'), validate(updateRoleSchema), async (req: AuthRequest, res, next) => {
  try { res.json({ data: await rolesService.update(aid(req), String(req.params.id), req.body) }); } catch (err) { next(err); }
});

router.delete('/:id', can('users.manage'), validate(idParam, 'params'), async (req: AuthRequest, res, next) => {
  try { await rolesService.remove(aid(req), String(req.params.id)); res.status(204).end(); } catch (err) { next(err); }
});

router.get('/assignments', can('users.manage'), async (req: AuthRequest, res, next) => {
  try { res.json({ data: await rolesService.assignments(aid(req)) }); } catch (err) { next(err); }
});

router.put('/users/:userId', can('users.manage'), validate(userIdParam, 'params'), validate(userRolesSchema), async (req: AuthRequest, res, next) => {
  try { res.json({ data: await rolesService.setUserRoles(aid(req), String(req.params.userId), req.body.roleIds, req.user!.id) }); } catch (err) { next(err); }
});

export default router;
