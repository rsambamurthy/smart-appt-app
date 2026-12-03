import type { NextFunction, Request, Response } from 'express';
import logger from '../utils/logger';

/** One structured log line per request (method, path, status, time) — replaces morgan's text lines. */
export function requestLog(req: Request, res: Response, next: NextFunction): void {
  if (req.path === '/health' || req.path === '/api/health') return next();
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    logger.info('request', {
      method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, ms: Math.round(ms),
      request_id: req.headers['x-request-id'],
    });
  });
  next();
}
