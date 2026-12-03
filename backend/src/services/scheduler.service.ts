import prisma from '../config/database';
import { duesService } from '../modules/dues/dues.service';
import logger from '../utils/logger';
import { istToday } from '../config/timezone';

/**
 * Bill auto-generation for associations that opted in (auto_generate_bills on, today = auto_generate_day).
 * Runs daily at 00:05 IST as the job `dues.autoGenerate` (jobs/queue.ts).
 */
export async function runAutoGenerateBills() {
  {
    const ist = istToday();
    const today = ist.day; // day of month in IST, 1–31
    logger.info(`[Scheduler] Auto-generate check — looking for associations scheduled on day ${today}`);

    try {
      const configs = await prisma.duesConfig.findMany({
        where: { auto_generate_bills: true, auto_generate_day: today },
        select: { association_id: true },
      });

      if (configs.length === 0) {
        logger.info('[Scheduler] No associations scheduled for today.');
        return;
      }

      const month = ist.month; // 1–12
      const year = ist.year;

      logger.info(`[Scheduler] Generating bills for ${configs.length} association(s) — ${month}/${year}`);

      for (const config of configs) {
        try {
          await duesService.generateBills(config.association_id, { month, year });
          logger.info(`[Scheduler] ✓ Bills generated for association ${config.association_id}`);
        } catch (err) {
          // Likely bills already exist for this month — log and continue
          logger.warn(`[Scheduler] Skipped association ${config.association_id}: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      logger.error('[Scheduler] Fatal error in auto-generate cron', { error: (err as Error).message });
    }
  }
}
