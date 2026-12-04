/**
 * Background jobs on Postgres through @integrata/server-kit (pg-boss): each job runs once even with several API
 * instances, retries with back-off and survives restarts. This replaces Bull (Redis) and node-cron, which ran every
 * schedule in every instance and dropped notifications whenever REDIS_URL was missing.
 *
 * Schedules are in IST (Asia/Kolkata): 00:05 bills, 06:00 recurring expenses, 09:00 dues reminders, 23:30 month-end
 * provisions, every minute journal entries to Integrata Ledger, 02:40 the nightly Ledger comparison. The jobs work out "today" as the IST day too (`istToday`, config/timezone.ts).
 * Tests and scripts (NODE_ENV=test or JOBS_ENABLED=false) run an enqueued job straight away instead.
 */
import { createJobs, type Jobs, type Schedule } from '@integrata/server-kit';
import { NotificationJob } from '../types';
import { pinoLogger } from '../utils/logger';
import { processNotificationJob } from './workers/notification-dispatcher';
import { runRecurringExpensePoller } from './workers/recurring-expense-poller';
import { runExpenseProvisioner } from './workers/expense-provisioner';
import { runDuesReminder } from './workers/dues-reminder';
import { runSlaBreachChecker } from './workers/sla-breach-checker';
import { runVisitorQrExpiry } from './workers/visitor-qr-expiry';
import { runAutoGenerateBills } from '../services/scheduler.service';
import { ASSOCIATION_TZ } from '../config/timezone';
import { compareConnected, migrate as migrateToLedger, syncAll as syncLedger, syncAssociation } from '../modules/ledger/ledger.service';

export const jobs: Jobs = createJobs({
  databaseUrl: process.env.DATABASE_URL ?? '',
  enabled: process.env.NODE_ENV !== 'test' && process.env.JOBS_ENABLED !== 'false',
  tz: ASSOCIATION_TZ,
  logger: pinoLogger,
});

// Notifications: three tries with back-off, as with Bull before.
jobs.defineJob<NotificationJob>('notification.dispatch', processNotificationJob, { retryLimit: 2, retryDelay: 2 });

// Daily and frequent sweeps: one run at a time, no retries (the next run picks up what was missed).
const sweep = { policy: 'singleton' as const, retryLimit: 0, expireInSeconds: 30 * 60 };
jobs.defineJob('dues.autoGenerate', () => runAutoGenerateBills(), sweep);
jobs.defineJob('expenses.recurringPoll', () => runRecurringExpensePoller(), sweep);
jobs.defineJob('expenses.provision', () => runExpenseProvisioner(), sweep);
jobs.defineJob('dues.reminder', () => runDuesReminder(), sweep);
jobs.defineJob('tickets.slaBreach', () => runSlaBreachChecker(), sweep);
jobs.defineJob('visitors.qrExpiry', () => runVisitorQrExpiry(), sweep);
// Integrata Ledger: one association's migration and comparison (started by the platform operator; re-run by hand).
jobs.defineJob<{ associationId: string }>('ledger.migrate', async ({ associationId }) => { await migrateToLedger(associationId); }, { retryLimit: 0, expireInSeconds: 2 * 60 * 60 });
// After switching over: send queued journal entries (every minute, or at once for one association), and compare
// every connected association's books with Ledger's each night.
jobs.defineJob<{ associationId?: string }>('ledger.sync', async (d) => { if (d?.associationId) await syncAssociation(d.associationId); else await syncLedger(); }, sweep);
jobs.defineJob('ledger.compare', () => compareConnected(), sweep);

// Not scheduled: runBillGenerator (jobs/workers/bill-generator.ts) overlaps dues.autoGenerate and could make duplicate
// bills; it stays off until the two are reconciled into one path.

export const SCHEDULES: Schedule[] = [
  { name: 'dues.autoGenerate', cron: '5 0 * * *' },
  { name: 'expenses.recurringPoll', cron: '0 6 * * *' },
  { name: 'expenses.provision', cron: '30 23 * * *' },
  { name: 'dues.reminder', cron: '0 9 * * *' },
  { name: 'tickets.slaBreach', cron: '*/15 * * * *' },
  { name: 'visitors.qrExpiry', cron: '0 * * * *' },
  { name: 'ledger.sync', cron: '* * * * *' },
  { name: 'ledger.compare', cron: '40 2 * * *' },
];
