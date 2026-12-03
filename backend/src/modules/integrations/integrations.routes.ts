import { Router } from 'express';
import { integrationsController } from './integrations.controller';
import { authenticate } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { createApiKeySchema } from './integrations.schema';
import { can } from '../../middleware/permissions';

const router = Router();
router.use(authenticate);

// Manager-only, same posture as every other System admin screen (Web Menu,
// Mobile Menu, Audit Trail) — gated through the Web Menu by Role config via
// a permission (middleware/permissions.ts) so a Manager can further restrict or delegate it later,
// with today's coded default (Manager only) preserved until they do.
router.get('/api-keys', can('integrations.manage'), (req, res, next) =>
  integrationsController.list(req as never, res, next));

router.post('/api-keys', can('integrations.manage'), validate(createApiKeySchema), (req, res, next) =>
  integrationsController.create(req as never, res, next));

router.post('/api-keys/:id/revoke', can('integrations.manage'), (req, res, next) =>
  integrationsController.revoke(req as never, res, next));

export default router;
