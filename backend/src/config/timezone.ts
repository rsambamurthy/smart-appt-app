import { calendarDay } from '@integrata/server-kit';

/** Associations are in India: scheduled jobs run on IST and "today" in a job is the IST calendar day. */
export const ASSOCIATION_TZ = 'Asia/Kolkata';

/** Today in IST; `date` is UTC midnight of that day, the value a @db.Date column holds. */
export const istToday = (at?: Date) => calendarDay(ASSOCIATION_TZ, at);
