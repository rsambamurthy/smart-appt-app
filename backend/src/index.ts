// Guard against any unhandled rejections / exceptions crashing the server
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
  // log but do NOT exit — healthcheck must keep responding
});
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
});

import 'dotenv/config';
import { httpServer } from './app';
import prisma from './config/database';
import redis from './config/redis';
import logger from './utils/logger';
import { jobs, SCHEDULES } from './jobs/queue';

const PORT = parseInt(process.env.PORT ?? '3000', 10);

// ── Background jobs ──────────────────────────────────────────────────────────
// Notifications and the scheduled sweeps (bill auto-generation, recurring expenses, provisions, dues reminders, SLA
// breaches, visitor QR expiry) run on Postgres through the server kit's pg-boss queue — see jobs/queue.ts. They start
// once the database is reachable, below; each runs once however many instances are up.

const start = async () => {
  // Start listening FIRST — health check must respond immediately
  await new Promise<void>((resolve) => {
    httpServer.listen(PORT, () => {
      logger.info(`API server running on port ${PORT}`, { env: process.env.NODE_ENV });
      resolve();
    });
  });

  // Connect to DB — log failure but don't crash
  try {
    await prisma.$connect();
    logger.info('Database connected');
  } catch (err: any) {
    logger.error('Database connection failed', { error: err.message });
  }

  // ── Audit trail self-test ──────────────────────────────────────────────────
  // Audit writes are intentionally non-fatal, which means a broken audit table
  // fails silently. This writes one row at boot and reports the outcome loudly,
  // so a misconfiguration is obvious in the deploy log instead of invisible.
  try {
    const before = await prisma.auditLog.count();
    await prisma.auditLog.create({
      data: {
        entity_type: 'system',
        action: 'CREATE',
        summary: `Backend started (${process.env.NODE_ENV ?? 'unknown'})`,
      },
    });
    const after = await prisma.auditLog.count();
    logger.info(`AUDIT SELF-TEST OK — audit_logs rows: ${before} -> ${after}`);
  } catch (err: any) {
    logger.error('AUDIT SELF-TEST FAILED — audit trail is NOT recording', {
      error: err?.message ?? String(err),
      code: err?.code,
      meta: err?.meta,
    });
  }

  // Start the job queue (workers + schedules). A failure is logged, not fatal: the API keeps serving.
  try {
    await jobs.start(SCHEDULES);
  } catch (err: any) {
    logger.error('Job queue failed to start', { error: err.message });
  }

  // Connect to Redis explicitly (lazyConnect: true means no auto-connect at import)
  try {
    await redis.connect();
    logger.info('Redis connected');
  } catch (err: any) {
    // Already connected (EISCONN) is fine; log anything else
    if ((err as any).message?.includes('EISCONN')) {
      logger.info('Redis already connected');
    } else {
      logger.error('Redis connection failed', { error: err.message });
    }
  }
};

const shutdown = async () => {
  logger.info('Shutting down...');
  httpServer.close();
  try { await jobs.stop(); } catch { /* ignore */ }
  await prisma.$disconnect();
  try { await redis.quit(); } catch { /* ignore */ }
  process.exit(0);
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

start().catch((err) => {
  logger.error('Failed to start server', { error: err.message });
  process.exit(1);
});
