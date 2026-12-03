import { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/errors';
import logger from '../utils/logger';

export const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  const requestId = req.headers['x-request-id'] as string;

  // Body sent as `error` and `code` (the Integrata Standard's error shape) next to the fields the web and mobile apps
  // already read (title, message, detail, status) — the old fields stay until every client reads `error`.
  if (err instanceof AppError) {
    res.status(err.status).json({
      error: err.detail,
      code: err.code,
      type: `https://smartappt.app/errors/${err.code.toLowerCase()}`,
      title: err.message,
      message: err.detail,   // alias so frontend err.data.message always works
      status: err.status,
      detail: err.detail,
      instance: req.path,
      request_id: requestId,
    });
    return;
  }

  // A request the server could not read (bad JSON, too large, upload limits): the caller's mistake, not a 500.
  const e = err as Error & { status?: number; statusCode?: number; type?: string; code?: string };
  const clientStatus = e.status ?? e.statusCode;
  if (e.name === 'MulterError' || (clientStatus && clientStatus >= 400 && clientStatus < 500)) {
    const status = e.name === 'MulterError' ? 400 : clientStatus!;
    const detail = e.name === 'MulterError'
      ? (e.code === 'LIMIT_FILE_SIZE' ? 'The file is too large.' : 'The upload could not be read.')
      : e.type === 'entity.too.large' ? 'The request is too large.'
      : e.type === 'entity.parse.failed' ? 'The request could not be read.'
      : 'The request could not be processed.';
    res.status(status).json({ error: detail, code: 'BAD_REQUEST', title: 'Bad Request', message: detail, status, detail, instance: req.path, request_id: requestId });
    return;
  }

  // Unexpected errors
  const errorId = crypto.randomUUID();
  logger.error('Unhandled error', {
    error_id: errorId,
    message: err.message,
    stack: err.stack,
    path: req.path,
    method: req.method,
    request_id: requestId,
  });

  res.status(500).json({
    error: 'Something went wrong. Please try again, or contact support with the error id.',
    code: 'INTERNAL_ERROR',
    type: 'https://smartappt.app/errors/internal_error',
    title: 'Internal Server Error',
    status: 500,
    detail: 'An unexpected error occurred. Please contact support with the error_id.',
    error_id: errorId,
    request_id: requestId,
  });
};

export const notFoundHandler = (req: Request, res: Response): void => {
  res.status(404).json({
    error: 'Not found',
    code: 'NOT_FOUND',
    type: 'https://smartappt.app/errors/not_found',
    title: 'Not Found',
    status: 404,
    detail: `Route ${req.method} ${req.path} not found`,
    instance: req.path,
  });
};
