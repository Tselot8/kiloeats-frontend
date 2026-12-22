import express from 'express';
import { ApiError } from './auth/errors.js';

export function createApp({ checkReadiness, reportError = () => {}, auth = null, profiles = null, menus = null, catalog = null, adminRestaurants = null, verification = null, delivery = null, studentOrders = null, restaurantOrders = null }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use((_req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); res.set('Referrer-Policy', 'no-referrer'); next(); });
  app.use(express.json({ limit: '8kb' }));
  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/ready', async (_req, res) => {
    try {
      if (!await checkReadiness()) return res.status(503).json({ status: 'unavailable' });
      res.json({ status: 'ready' });
    } catch { res.status(503).json({ status: 'unavailable' }); }
  });
  if (auth) app.use('/auth', auth.router);
  if (verification) app.use('/api', verification);
  if (delivery) app.use('/api', delivery);
  if (studentOrders) app.use('/api', studentOrders);
  if (restaurantOrders) app.use('/api', restaurantOrders);
  if (catalog) app.use('/api/public', catalog);
  if (adminRestaurants) app.use('/api/admin', adminRestaurants);
  if (menus) app.use('/api', menus);
  if (profiles) app.use('/api', profiles);
  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } }));
  // Do not expose stack traces, SQL, URLs, request bodies or credentials.
  // Express recognizes error handlers by their four-argument signature.
  // eslint-disable-next-line no-unused-vars
  app.use((error, _req, res, _next) => {
    if (error instanceof ApiError) {
      if (error.status === 429) res.set('Retry-After', '3600');
      if (error.code === 'AUTH_BUSY') res.set('Retry-After', '1');
      return res.status(error.status).json({ error: { code: error.code, message: error.message } });
    }
    const status = error.type === 'entity.parse.failed' ? 400 : error.type === 'entity.too.large' ? 413 : 500;
    if (status === 500) reportError('Unexpected server error.');
    const code = status === 400 ? 'INVALID_JSON' : status === 413 ? 'BODY_TOO_LARGE' : 'INTERNAL_ERROR';
    const message = status === 400 ? 'Invalid JSON body.' : status === 413 ? 'Request body too large.' : 'Unexpected server error.';
    res.status(status).json({ error: { code, message } });
  });
  return app;
}
