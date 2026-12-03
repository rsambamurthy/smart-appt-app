import { Router } from 'express';
import multer from 'multer';
import { expensesController } from './expenses.controller';
import { authenticate } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { can, approver } from '../../middleware/permissions';
import {
  createExpenseSchema, approveExpenseSchema, setBudgetSchema,
  recurringExpenseSchema, categoryConfigSchema, updateCategoryConfigSchema,
} from './expenses.schema';

const router = Router();
router.use(authenticate);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

// ── Category Config ──────────────────────────────────────────────────────────
router.get('/categories', can('expenses.categories'), (req, res, next) =>
  expensesController.listCategories(req as never, res, next));

router.post('/categories', can('expenses.manage'), validate(categoryConfigSchema), (req, res, next) =>
  expensesController.createCategory(req as never, res, next));

router.patch('/categories/:id', can('expenses.manage'), validate(updateCategoryConfigSchema), (req, res, next) =>
  expensesController.updateCategory(req as never, res, next));

router.delete('/categories/:id', can('expenses.manage'), (req, res, next) =>
  expensesController.deleteCategory(req as never, res, next));

// ── Expenses ─────────────────────────────────────────────────────────────────
router.post('/', can('expenses.record'), upload.single('invoice'), validate(createExpenseSchema), (req, res, next) =>
  expensesController.create(req as never, res, next));

router.get('/dashboard', can('expenses.view'), (req, res, next) =>
  expensesController.dashboard(req as never, res, next));

router.get('/total', can('expenses.view'), (req, res, next) =>
  expensesController.total(req as never, res, next));

router.get('/transparency', (req, res, next) =>
  expensesController.transparency(req as never, res, next));

// Gated by the recurring_expenses Web Menu feature — the same decision
// Layout.tsx's sidebar and useMenuItemEnabled('recurring_expenses') already
// apply on the frontend, now actually enforced here too. Every WRITE below
// (create/update/post-now) stays on its own real authorization list — menu
// visibility and "who's allowed to touch the ledger" are different
// questions.
router.get('/recurring', can('expenses.manage'), (req, res, next) =>
  expensesController.listRecurring(req as never, res, next));

router.post('/recurring', can('expenses.manage'), validate(recurringExpenseSchema), (req, res, next) =>
  expensesController.createRecurring(req as never, res, next));

router.patch('/recurring/:id', can('expenses.manage'), (req, res, next) =>
  expensesController.updateRecurring(req as never, res, next));

// POST /expenses/recurring/:id/post-now — create today's draft expense on demand, instead of waiting for the nightly poller
router.post('/recurring/:id/post-now', can('expenses.manage'), (req, res, next) =>
  expensesController.postRecurringNow(req as never, res, next));

// Same feature as GET /recurring above — this feeds the same page's
// month-end accruals section.
router.get('/provisions', can('expenses.manage'), (req, res, next) =>
  expensesController.listProvisions(req as never, res, next));

router.put('/budgets/:category', can('expenses.record'), validate(setBudgetSchema), (req, res, next) =>
  expensesController.setBudget(req as never, res, next));

router.get('/', can('expenses.view'), (req, res, next) =>
  expensesController.list(req as never, res, next));

router.get('/:id', can('expenses.view'), (req, res, next) =>
  expensesController.getOne(req as never, res, next));

router.patch('/:id', can('expenses.record'), validate(createExpenseSchema.partial()), (req, res, next) =>
  expensesController.update(req as never, res, next));

router.delete('/:id', can('expenses.manage'), (req, res, next) =>
  expensesController.remove(req as never, res, next));

// Also callable by a scoped Integration API Key (the BPM/workflow tool) —
// see middleware/permissions.ts. A key never bypasses this: it must carry
// the 'expenses:approve' scope, same as a Committee member needing the role.
//
// Which role(s) may approve — not just reach the Journal Entries page the
// action lives on — is a per-association Web Menu Configuration decision
// (itemId 'expense_approval', see Layout.tsx), same as expense_threshold:
// COMMITTEE is only the *default*, not a hardcoded requirement. This is the
// one route an outside integration is also allowed to call directly, hence
// approver(…, { apiScope }) rather than plain a permission (middleware/permissions.ts).
router.patch('/:id/approve', approver('expenses', { apiScope: 'expenses:approve' }), validate(approveExpenseSchema), (req, res, next) =>
  expensesController.approve(req as never, res, next));

export default router;
