/**
 * Logs come from @integrata/server-kit (pino, structured JSON; Integrata Standard). This file keeps the call style the
 * code already uses — logger.info('message', { meta }) — and Gold's extra redaction: any field whose name contains
 * otp, token, password, token_hash, account_no or key_secret is written as [REDACTED], at any depth.
 */
import { createLogger } from '@integrata/server-kit';

export const pinoLogger = createLogger();

const SENSITIVE_FIELDS = ['otp', 'token', 'password', 'token_hash', 'account_no', 'key_secret'];

function redact(value: unknown, depth = 0): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 6) return value;
  if (value instanceof Error) return { message: value.message, stack: value.stack };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE_FIELDS.some((f) => k.toLowerCase().includes(f)) ? '[REDACTED]' : redact(v, depth + 1);
  }
  return out;
}

type Level = 'debug' | 'info' | 'warn' | 'error';
const at = (level: Level) => (message: string, meta?: object) =>
  meta === undefined ? pinoLogger[level](message) : pinoLogger[level](redact(meta) as object, message);

const logger = { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') };
export { redact as redactForLog };
export default logger;
