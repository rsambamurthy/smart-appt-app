/**
 * Integrata Ledger connection. Staff with accounting.view see their association's status ("Books: Gold / Integrata
 * Ledger", the last migration and comparison, entries waiting); only the platform operator prepares, migrates, compares,
 * switches over and sends everything again, because that creates the association's company in Ledger with the
 * platform token and moves where its books are kept.
 */
import { z } from 'zod';
import { Router, type Response, type NextFunction } from 'express';
import { authenticate } from '../../middleware/auth';
import { can, platformOnly } from '../../middleware/permissions';
import { jobs } from '../../jobs/queue';
import prisma from '../../config/database';
import { ConflictError, NotFoundError, UnprocessableError } from '../../utils/errors';
import { AuthRequest } from '../../types';
import * as ledger from './ledger.service';

const router = Router();
router.use(authenticate);

const h = (fn: (req: AuthRequest, res: Response) => Promise<unknown>) => (req: AuthRequest, res: Response, next: NextFunction) => fn(req, res).catch(next);
const association = async (id: string) => {
  const a = await prisma.association.findUnique({ where: { id }, select: { id: true } });
  if (!a) throw new NotFoundError('Association');
  return a.id;
};

router.get('/', can('accounting.view'), h(async (req, res) => { res.json({ data: await ledger.status(req.user!.association_id) }); }) as never);
// "Open in Integrata Ledger" (read-only screens): a one-time link for the signed-in person; the browser goes there.
const OpenBody = z.object({ returnPath: z.string().max(300).nullish() });
router.post('/open', can('accounting.view'), h(async (req, res) => {
  const body = OpenBody.safeParse(req.body ?? {});
  res.json({ data: await ledger.openInLedger(req.user!.association_id, req.user!, body.success ? body.data.returnPath : null) });
}) as never);

router.get('/associations/:id', platformOnly, h(async (req, res) => { res.json({ data: await ledger.status(await association(req.params.id as string)) }); }) as never);
router.post('/associations/:id/prepare', platformOnly, h(async (req, res) => { res.status(201).json({ data: await ledger.prepare(await association(req.params.id as string)) }); }) as never);
router.post('/associations/:id/migrate', platformOnly, h(async (req, res) => {
  const id = await association(req.params.id as string);
  if ((await ledger.status(id)).status === 'CONNECTED') throw new ConflictError('This association has already switched over to Integrata Ledger.');
  await jobs.enqueue('ledger.migrate', { associationId: id }, { singletonKey: `ledger.migrate:${id}` });
  res.status(202).json({ data: await ledger.status(id), message: 'Migration started; the status shows its progress and the comparison when done.' });
}) as never);
router.post('/associations/:id/connect', platformOnly, h(async (req, res) => {
  const id = await association(req.params.id as string);
  const data = await ledger.connect(id);
  await jobs.enqueue('ledger.sync', { associationId: id }, { singletonKey: `ledger.sync:${id}` });
  res.json({ data: await ledger.status(id), message: data.status === 'CONNECTED' ? 'Switched over: Integrata Ledger now keeps the books.' : undefined });
}) as never);
router.post('/associations/:id/resend', platformOnly, h(async (req, res) => {
  const id = await association(req.params.id as string);
  const s = await ledger.status(id);
  if (s.status !== 'CONNECTED') throw new UnprocessableError('Only a connected association sends its entries to Ledger.');
  await ledger.queueAll(id);
  await jobs.enqueue('ledger.sync', { associationId: id }, { singletonKey: `ledger.sync:${id}` });
  res.status(202).json({ data: await ledger.status(id), message: 'Every entry is being sent again; unchanged ones are left as they are.' });
}) as never);
router.post('/associations/:id/compare', platformOnly, h(async (req, res) => { res.json({ data: await ledger.compare(await association(req.params.id as string)) }); }) as never);

export default router;
