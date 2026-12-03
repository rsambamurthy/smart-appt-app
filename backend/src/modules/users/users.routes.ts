import { Router } from 'express';
import { usersController } from './users.controller';
import { authenticate } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { can } from '../../middleware/permissions';
import {
  createUnitSchema, updateUnitSchema,
  createUserSchema, updateUserSchema, inviteUserSchema, paginationSchema,
} from './users.schema';

const router = Router();
router.use(authenticate);

// ── Units ─────────────────────────────────────────────────────────────────────
router.get('/units', can('units.view'), (req, res, next) =>
  usersController.listUnits(req as never, res, next));

router.post('/units', can('units.manage'), validate(createUnitSchema), (req, res, next) =>
  usersController.createUnit(req as never, res, next));

router.patch('/units/:unitId', can('units.manage'), validate(updateUnitSchema), (req, res, next) =>
  usersController.updateUnit(req as never, res, next));

router.delete('/units/:unitId', can('units.manage'), (req, res, next) =>
  usersController.deleteUnit(req as never, res, next));

// ── Users ─────────────────────────────────────────────────────────────────────
router.get('/', can('users.manage'), validate(paginationSchema, 'query'), (req, res, next) =>
  usersController.listUsers(req as never, res, next));

router.get('/:userId', can('users.manage'), (req, res, next) =>
  usersController.getUser(req as never, res, next));

router.post('/', can('users.manage'), validate(createUserSchema), (req, res, next) =>
  usersController.createUser(req as never, res, next));

router.patch('/:userId', can('users.manage'), validate(updateUserSchema), (req, res, next) =>
  usersController.updateUser(req as never, res, next));

router.delete('/:userId', can('users.manage'), (req, res, next) =>
  usersController.deactivateUser(req as never, res, next));

// ── Invitations ───────────────────────────────────────────────────────────────
router.post('/invites', can('users.manage'), validate(inviteUserSchema), (req, res, next) =>
  usersController.inviteUser(req as never, res, next));

// ── Bulk import ───────────────────────────────────────────────────────────────
router.post('/bulk-import', can('users.manage'), (req, res, next) =>
  usersController.bulkImport(req as never, res, next));

router.post('/units/bulk-import', can('units.manage'), (req, res, next) =>
  usersController.bulkImportUnits(req as never, res, next));

export default router;
