import express from 'express';

export function createApp({ checkReadiness, reportError = () => {} }) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use(express.json({ limit: '8kb' }));
  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/ready', async (_req, res) => {
    try {
      if (!await checkReadiness()) return res.status(503).json({ status: 'unavailable' });
      res.json({ status: 'ready' });
    } catch { res.status(503).json({ status: 'unavailable' }); }
  });
  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } }));
  // Do not expose stack traces, SQL, URLs, request bodies or credentials.
  // Express recognizes error handlers by their four-argument signature.
  // eslint-disable-next-line no-unused-vars
  app.use((error, _req, res, _next) => {
    const status = error.type === 'entity.parse.failed' ? 400 : error.type === 'entity.too.large' ? 413 : 500;
    if (status === 500) reportError('Unexpected server error.');
    const code = status === 400 ? 'INVALID_JSON' : status === 413 ? 'BODY_TOO_LARGE' : 'INTERNAL_ERROR';
    const message = status === 400 ? 'Invalid JSON body.' : status === 413 ? 'Request body too large.' : 'Unexpected server error.';
    res.status(status).json({ error: { code, message } });
  });
  return app;
}
