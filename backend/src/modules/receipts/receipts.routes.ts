import { Router } from 'express';
import { receiptsController } from './receipts.controller';
import { authenticate } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { createReceiptSchema } from './receipts.schema';
import { can } from '../../middleware/permissions';

const router = Router();
router.use(authenticate);

router.get('/',
  can('dues.view'),
  (req, res, next) => receiptsController.list(req as never, res, next));

router.post('/',
  can('receipts.manage'),
  validate(createReceiptSchema),
  (req, res, next) => receiptsController.create(req as never, res, next));

router.delete('/:id',
  can('receipts.manage'),
  (req, res, next) => receiptsController.remove(req as never, res, next));

export default router;
