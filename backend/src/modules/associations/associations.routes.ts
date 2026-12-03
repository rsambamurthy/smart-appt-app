import { Router } from 'express';
import { associationsController } from './associations.controller';
import { authenticate } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { registerAssociationSchema, updateAssociationSchema } from './associations.schema';
import { platformOnly } from '../../middleware/permissions';

const router = Router();

const superUserOnly = [authenticate, platformOnly];

// ── Public ────────────────────────────────────────────────────────────────────
router.post('/register', validate(registerAssociationSchema), associationsController.register);

// ── SUPER_USER only ───────────────────────────────────────────────────────────
router.get('/',      ...superUserOnly, associationsController.list);
router.get('/:id',   ...superUserOnly, associationsController.getOne);
router.patch('/:id', ...superUserOnly, validate(updateAssociationSchema), associationsController.update);
router.delete('/:id',       ...superUserOnly, associationsController.remove);
router.delete('/:id/hard', ...superUserOnly, associationsController.hardDelete);

export default router;
