import { logger } from '../lib/logger.js';

export function notFound(_req, res) {
  res.status(404).json({ error: 'Route not found.' });
}

export function errorHandler(err, req, res, next) {
  logger.error({ err, path: req.path, method: req.method }, 'Request failed');
  if (res.headersSent) return next(err);
  // Never forward raw database/provider error messages to an untrusted client.
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON request body.' });
  res.status(500).json({ error: 'An unexpected server error occurred.' });
}
