import { Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { updateAssociationConfigSchema } from './admin.schema';
import prisma from '../../config/database';
import { AuthRequest } from '../../types';
import { can } from '../../middleware/permissions';

const router = Router();
router.use(authenticate);

// GET & PUT /admin/config (the association's settings, e.g. the expense threshold).
// Reading: whoever manages expenses (expenses.manage: Manager and Treasurer by default); changing: settings.manage
// (Manager by default, switched by the Web Menu item 'expense_threshold').
router.get('/config', can('expenses.manage'), async (req: AuthRequest, res, next) => {
  try {
    const config = await prisma.associationConfig.findUnique({ where: { association_id: req.user!.association_id } });
    res.json({ data: config });
  } catch (err) { next(err); }
});

// A plain `update`, not an upsert: the config row is always created inside
// the same transaction that creates the Association itself
// (associations.service.ts), so by the time any user can authenticate and
// reach this route it is guaranteed to already exist. (An upsert here used
// to crash on every partial body — see admin.schema.ts for the story.) The
// validate() call whitelists exactly which fields this endpoint may touch.
router.put('/config', can('settings.manage'), validate(updateAssociationConfigSchema), async (req: AuthRequest, res, next) => {
  try {
    const config = await prisma.associationConfig.update({
      where: { association_id: req.user!.association_id },
      data: req.body,
    });
    res.json({ data: config });
  } catch (err) { next(err); }
});

// GET /admin/vendors
router.get('/vendors', can('accounting.post'), async (req: AuthRequest, res, next) => {
  try {
    const vendors = await prisma.vendor.findMany({ where: { association_id: req.user!.association_id, is_active: true } });
    res.json({ data: vendors });
  } catch (err) { next(err); }
});

// POST /admin/vendors
router.post('/vendors', can('accounting.post'), async (req: AuthRequest, res, next) => {
  try {
    const vendor = await prisma.vendor.create({
      data: { association_id: req.user!.association_id, ...req.body, created_by: req.user!.id },
    });
    res.status(201).json({ data: vendor });
  } catch (err) { next(err); }
});

// GET /admin/audit-logs
router.get('/audit-logs', can('audit.view'), async (req: AuthRequest, res, next) => {
  try {
    const logs = await prisma.auditLog.findMany({
      where: { association_id: req.user!.association_id },
      include: { performer: { select: { name: true, role: true } } },
      orderBy: { created_at: 'desc' },
      take: 100,
    });
    res.json({ data: logs });
  } catch (err) { next(err); }
});

export default router;
