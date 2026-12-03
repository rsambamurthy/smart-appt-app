import { jobs } from '../jobs/queue';
import { NotificationJob } from '../types';
import logger from '../utils/logger';

class NotificationService {
  async dispatch(job: NotificationJob): Promise<void> {
    try {
      await jobs.enqueue('notification.dispatch', job);
    } catch (err) {
      logger.error('Failed to enqueue notification', { error: (err as Error).message, type: job.type });
    }
  }
}

export const notificationService = new NotificationService();
