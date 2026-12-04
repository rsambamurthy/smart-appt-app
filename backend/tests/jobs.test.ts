// Background jobs on Postgres (server kit / pg-boss): every former cron schedule is a defined job, and with the queue
// off (tests) an enqueued job runs straight away.
import { describe, expect, it } from 'vitest';
import { jobs, SCHEDULES } from '../src/jobs/queue';
import { notificationService } from '../src/services/notification.service';
import { ASSOCIATION_TZ, istToday } from '../src/config/timezone';

describe('jobs', () => {
  it('keeps every schedule the API ran with node-cron, on IST', () => {
    expect(SCHEDULES.map((s) => `${s.name} ${s.cron}`)).toEqual([
      'dues.autoGenerate 5 0 * * *',
      'expenses.recurringPoll 0 6 * * *',
      'expenses.provision 30 23 * * *',
      'dues.reminder 0 9 * * *',
      'tickets.slaBreach */15 * * * *',
      'visitors.qrExpiry 0 * * * *',
      'ledger.sync * * * * *',
      'ledger.compare 40 2 * * *',
    ]);
    for (const s of SCHEDULES) expect(jobs.names()).toContain(s.name);
    expect(jobs.names()).toContain('notification.dispatch');
  });

  it('runs on IST and counts the day in IST', () => {
    expect(ASSOCIATION_TZ).toBe('Asia/Kolkata');
    // dues.autoGenerate at 00:05 IST on 5 Dec runs at 18:35 UTC on 4 Dec: it must see day 5.
    const d = istToday(new Date('2026-12-04T18:35:00Z'));
    expect(d.day).toBe(5);
    expect(d.date.toISOString()).toBe('2026-12-05T00:00:00.000Z');
    // expenses.provision at 23:30 IST on 31 Dec is the last day of the month.
    expect(istToday(new Date('2026-12-31T18:00:00Z')).lastOfMonth).toBe(true);
  });

  it('runs a notification inline when the queue is off, without throwing', async () => {
    expect(jobs.running()).toBe(false);
    await expect(notificationService.dispatch({ type: 'DUES_REMINDER', channels: ['PUSH'], recipients: [], data: {} } as never)).resolves.toBeUndefined();
  });
});
