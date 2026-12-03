// Background jobs on Postgres (server kit / pg-boss): every former cron schedule is a defined job, and with the queue
// off (tests) an enqueued job runs straight away.
import { describe, expect, it } from 'vitest';
import { jobs, SCHEDULES } from '../src/jobs/queue';
import { notificationService } from '../src/services/notification.service';

describe('jobs', () => {
  it('keeps every schedule the API ran with node-cron, at the same UTC times', () => {
    expect(SCHEDULES.map((s) => `${s.name} ${s.cron}`)).toEqual([
      'dues.autoGenerate 5 0 * * *',
      'expenses.recurringPoll 0 6 * * *',
      'expenses.provision 30 23 * * *',
      'dues.reminder 0 9 * * *',
      'tickets.slaBreach */15 * * * *',
      'visitors.qrExpiry 0 * * * *',
    ]);
    for (const s of SCHEDULES) expect(jobs.names()).toContain(s.name);
    expect(jobs.names()).toContain('notification.dispatch');
  });

  it('runs a notification inline when the queue is off, without throwing', async () => {
    expect(jobs.running()).toBe(false);
    await expect(notificationService.dispatch({ type: 'DUES_REMINDER', channels: ['PUSH'], recipients: [], data: {} } as never)).resolves.toBeUndefined();
  });
});
