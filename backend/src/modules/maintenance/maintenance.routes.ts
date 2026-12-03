import { Router } from 'express';
import multer from 'multer';
import { maintenanceController } from './maintenance.controller';
import { authenticate } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { can } from '../../middleware/permissions';
import {
  createTicketSchema, assignTicketSchema, updateStatusSchema,
  feedbackSchema, listTicketsQuerySchema,
} from './maintenance.schema';

const router = Router();
router.use(authenticate);

// Multer: memory storage; swap for S3 multer-s3 in production
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 3, fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4'];
    cb(null, allowed.includes(file.mimetype));
  },
});

// POST /maintenance — all authenticated users can raise a service request (mobile: no role difference)
router.post(
  '/',
  upload.array('files', 3),
  validate(createTicketSchema),
  (req, res, next) => maintenanceController.create(req as never, res, next),
);

// GET /maintenance/dashboard
router.get('/dashboard', can('maintenance.view'), (req, res, next) =>
  maintenanceController.dashboard(req as never, res, next));

// GET /maintenance/my — all authenticated users can view their own tickets
router.get('/my', (req, res, next) =>
  maintenanceController.listMine(req as never, res, next));

// GET /maintenance
router.get(
  '/',
  can('maintenance.view'),
  validate(listTicketsQuerySchema, 'query'),
  (req, res, next) => maintenanceController.list(req as never, res, next),
);

// GET /maintenance/:id
router.get('/:id', (req, res, next) =>
  maintenanceController.getOne(req as never, res, next));

// PATCH /maintenance/:id/assign
router.patch(
  '/:id/assign',
  can('maintenance.manage'),
  validate(assignTicketSchema),
  (req, res, next) => maintenanceController.assign(req as never, res, next),
);

// PATCH /maintenance/:id/status — also callable by a scoped Integration API
// Key (the BPM/workflow tool) with the 'maintenance:update_ticket' scope,
// e.g. as the action a ticket-escalation workflow drives once its own
// approval steps clear.
router.patch(
  '/:id/status',
  can('maintenance.update', { apiScope: 'maintenance:update_ticket' }),
  validate(updateStatusSchema),
  (req, res, next) => maintenanceController.updateStatus(req as never, res, next),
);

// POST /maintenance/:id/feedback — all authenticated users can submit feedback
router.post(
  '/:id/feedback',
  validate(feedbackSchema),
  (req, res, next) => maintenanceController.feedback(req as never, res, next),
);

// DELETE /maintenance/:id — Manager only, and only once the ticket is CLOSED (see maintenanceService.deleteTicket)
router.delete(
  '/:id',
  can('maintenance.manage'),
  (req, res, next) => maintenanceController.remove(req as never, res, next),
);

export default router;
