import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { UnprocessableError } from '../../utils/errors';
import { postTypedOpenings, typedOpenings } from './opening-entries.service';
import multer from 'multer';
import { accountingController }  from './accounting.controller';
import { journalController }     from './journal.controller';
import { bpMasterController }    from './bp-master.controller';
import { unitOBController }      from './unit-ob.controller';
import { serviceTypeController }  from './service-type.controller';
import { vendorUploadController } from './vendor-upload.controller';
import { bankUploadController }   from './bank-upload.controller';
import { fyClosureController }    from './fy-closure.controller';
import { authenticate }  from '../../middleware/auth';
import { requireModule, requireModuleFull } from '../../middleware/entitlement';
import { UserRole, ModuleKey } from '@prisma/client';
import { can } from '../../middleware/permissions';
import type { Permission } from '../../lib/permissions';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const router = Router();

// The account heads and business partners are read by every accounting screen (the Ledger's account list, sub-ledger
// filters…), so reading them needs only accounting.view; changing them needs accounting.post.
const READ_MASTERS: Permission[] = ['accounting.view', 'accounting.post'];

const viewRoles    = [UserRole.MANAGER, UserRole.TREASURER, UserRole.COMMITTEE, UserRole.SUPER_USER];

router.use(authenticate);

// Accounting is a paid module. Applied at the router so every endpoint below
// is covered — including any added later, which is the point of putting it
// here rather than on each route. Reads still work for a lapsed subscription;
// writes return 402.
router.use(requireModule(ModuleKey.ACCOUNTING));

// ── Chart of Accounts ─────────────────────────────────────────────────────────
router.get   ('/accounts',             can(READ_MASTERS, { anyOf: true }), accountingController.listAccounts);
router.post  ('/accounts/seed',        can('accounting.post'), accountingController.seedDefaults);
router.post  ('/accounts',             can('accounting.post'), ...accountingController.createAccount);
router.patch ('/accounts/:id',         can('accounting.post'), ...accountingController.updateAccount);
router.patch ('/accounts/:id/toggle',  can('accounting.post'), accountingController.toggleActive);
router.delete('/accounts/:id',         can('accounting.post'), accountingController.deleteAccount);

// ── BP Types ──────────────────────────────────────────────────────────────────
router.get   ('/bp-types',          can(READ_MASTERS, { anyOf: true }), accountingController.listBPTypes);
router.post  ('/bp-types',          can('accounting.post'), accountingController.createBPType);
router.patch ('/bp-types/:id/toggle', can('accounting.post'), accountingController.toggleBPType);

// ── Vendor Service Types ───────────────────────────────────────────────────────
router.get   ('/service-types',             can(READ_MASTERS, { anyOf: true }), serviceTypeController.list);
router.post  ('/service-types',             can('accounting.post'), serviceTypeController.create);
router.patch ('/service-types/:id',         can('accounting.post'), serviceTypeController.update);
router.patch ('/service-types/:id/toggle',  can('accounting.post'), serviceTypeController.toggle);
router.delete('/service-types/:id',         can('accounting.post'), serviceTypeController.delete);

// ── BP Master ─────────────────────────────────────────────────────────────────
router.get   ('/bp-masters',             can(READ_MASTERS, { anyOf: true }), bpMasterController.list);
router.post  ('/bp-masters',             can('accounting.post'), bpMasterController.create);
router.patch ('/bp-masters/:id',         can('accounting.post'), bpMasterController.update);
router.patch ('/bp-masters/:id/toggle',  can('accounting.post'), bpMasterController.toggle);
router.delete('/bp-masters/:id',         can('accounting.post'), bpMasterController.delete);
router.get   ('/bp-masters/units',                can(READ_MASTERS, { anyOf: true }), bpMasterController.listUnits);
router.get   ('/bp-masters/units/with-balances',  can(READ_MASTERS, { anyOf: true }), unitOBController.listWithBalances);
router.get   ('/bp-masters/units/template',        requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.post'), unitOBController.downloadTemplate);
router.post  ('/bp-masters/units/upload/preview',  can('accounting.post'), upload.single('file'), unitOBController.previewUpload);
router.post  ('/bp-masters/units/upload/apply',    can('accounting.post'), unitOBController.applyUpload);

// ── Vendor Bulk Upload ────────────────────────────────────────────────────────
router.get ('/vendors/template',        requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.post'), vendorUploadController.downloadTemplate);
router.post('/vendors/upload/preview',  can('accounting.post'), upload.single('file'), vendorUploadController.previewUpload);
router.post('/vendors/upload/apply',    can('accounting.post'), vendorUploadController.applyUpload);

// ── Bank Bulk Upload ──────────────────────────────────────────────────────────
router.get ('/banks/template',        requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.post'), bankUploadController.downloadTemplate);
router.post('/banks/upload/preview',  can('accounting.post'), upload.single('file'), bankUploadController.previewUpload);
router.post('/banks/upload/apply',    can('accounting.post'), bankUploadController.applyUpload);

// ── Financial Year Config & Closure ───────────────────────────────────────────
// fy_closure's own coded default (Layout.tsx NAV_GROUPS) is narrower than the
// generic `viewRoles` these two endpoints used to share with every other
// journal/report route — deliberately no COMMITTEE, since closing a
// financial year is more sensitive than viewing one. Using fy_closure's own
// default here (rather than reusing viewRoles) actually tightens this: a
// COMMITTEE user could call these two GETs directly today even though they
// can't reach the page.
router.get  ('/fy/config',    can('accounting.close'), fyClosureController.getConfig);
router.patch('/fy/config',    can('accounting.close'), fyClosureController.updateConfig);
router.get  ('/fy/list',      can('accounting.close'), fyClosureController.listFYs);
router.get  ('/fy/preview',   can('accounting.close'), fyClosureController.previewClosure);
router.post ('/fy/close',     can('accounting.close'), fyClosureController.closeFY);
router.post ('/fy/reopen',    can('accounting.close'), fyClosureController.reopenFY);

// ── Journal Entries ───────────────────────────────────────────────────────────
// Each GET below is the one landing call for its own report page, and each
// menu item's coded default already matches viewRoles exactly, so converting
// these doesn't change who has access today — only who a Manager can
// re-assign it to later via Web Menu Configuration.
router.get ('/journal',         can('accounting.view'), journalController.list);
// Viewing this page and creating/editing a voucher on it are two different
// rights — 'journal_entries' above now includes COMMITTEE (so they can reach
// Pending Approval entries), but that was never meant to also let Committee
// record a voucher. 'journal_entries_create' is its own item for exactly
// that, defaulting to MANAGER/TREASURER (today's actual behavior,
// unchanged) so a Manager can still re-assign it later.
router.post('/journal',         can('accounting.post'), ...journalController.createManual);

// Opening balances typed on account / partner records: review, then post them as journal entries.
const AsOn = z.object({ asOn: z.iso.date({ error: 'Give the date the opening balances are as on, like 2026-04-01.' }) });
router.get ('/opening-balances',      requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.view'), (async (req, res, next) => {
  try { res.json({ data: await typedOpenings((req as never as { user: { association_id: string } }).user.association_id) }); } catch (e) { next(e); }
}) as RequestHandler);
router.post('/opening-balances/post', requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.post'), (async (req, res, next) => {
  try {
    const user = (req as never as { user: { id: string; association_id: string } }).user;
    const parsed = AsOn.safeParse(req.body);
    if (!parsed.success) throw new UnprocessableError(parsed.error.issues[0].message);
    res.json({ data: await postTypedOpenings(user.association_id, user.id, parsed.data.asOn) });
  } catch (e) { next(e); }
}) as RequestHandler);
router.get ('/journal/ledger',     requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.view'), journalController.getLedger);
router.get ('/journal/ledger/all', requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.view'), journalController.getAllLedger);
router.get ('/journal/ledger/sub', requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.view'), journalController.getSubLedger);
router.get ('/journal/pnl',           requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.view'), journalController.getPnL);
router.get ('/journal/balance-sheet', requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.view'), journalController.getBalanceSheet);
router.get ('/journal/trial-balance', requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.view'), journalController.getTrialBalance);
router.get ('/journal/day-book',      requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.view'), journalController.getDayBook);
router.get ('/journal/cash-book',     requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.view'), journalController.getCashBook);
router.get ('/journal/receipts-payments', requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.view'), journalController.getReceiptsAndPayments);
router.get ('/journal/income-expenditure', requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.view'), journalController.getIncomeExpenditure);
router.post('/journal/backfill',         can('accounting.post'), journalController.backfill);
router.post('/journal/backfill-bp-tags', can('accounting.post'), journalController.backfillBPTags);
// Supporting document for a voucher — invoice, receipt, bank slip. Uploading
// and deleting are edit-adjacent (same 'journal_entries_create' right);
// downloading is a read and stays open to anyone who can view the page.
router.post  ('/journal/:id/attachment', can('accounting.post'), upload.single('file'), journalController.uploadAttachment);
router.get   ('/journal/:id/attachment', requireModuleFull(ModuleKey.ACCOUNTING), can('accounting.view'),    journalController.downloadAttachment);
router.delete('/journal/:id/attachment', can('accounting.post'), journalController.deleteAttachment);

router.patch('/journal/:id',          can('accounting.post'), ...journalController.updateEntry);

export default router;
