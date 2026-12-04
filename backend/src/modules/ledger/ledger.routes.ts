/**
 * Integrata Ledger connection. Staff with accounting.view see their association's status ("Books: Gold / Integrata
 * Ledger", the last migration and comparison); only the platform operator prepares, migrates and compares, because
 * that creates the association's company in Ledger with the platform token.
 */
import { Router, type Response, type NextFunction } from 'express';
import { authenticate } from '../../middleware/auth';
import { can, platformOnly } from '../../middleware/permissions';
import { jobs } from '../../jobs/queue';
import prisma from '../../config/database';
import { NotFoundError } from '../../utils/errors';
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

router.get('/associations/:id', platformOnly, h(async (req, res) => { res.json({ data: await ledger.status(await association(req.params.id as string)) }); }) as never);
router.post('/associations/:id/prepare', platformOnly, h(async (req, res) => { res.status(201).json({ data: await ledger.prepare(await association(req.params.id as string)) }); }) as never);
router.post('/associations/:id/migrate', platformOnly, h(async (req, res) => {
  const id = await association(req.params.id as string);
  await ledger.status(id);
  await jobs.enqueue('ledger.migrate', { associationId: id }, { singletonKey: `ledger.migrate:${id}` });
  res.status(202).json({ data: await ledger.status(id), message: 'Migration started; the status shows its progress and the comparison when done.' });
}) as never);
router.post('/associations/:id/compare', platformOnly, h(async (req, res) => { res.json({ data: await ledger.compare(await association(req.params.id as string)) }); }) as never);

export default router;
