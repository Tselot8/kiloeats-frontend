import express from 'express';
import { ApiError } from './errors.js';
import { AbuseProtection } from './abuse.js';
import { accountDetails, fields } from './validation.js';
import { hashPassword, checkPassword, passwordWork } from './passwords.js';
import { sessionMiddleware, insertSession, setSessionCookie, clearSessionCookie, csrfMatches, lockSession, currentIdentity } from './sessions.js';

export function trustedOrigins(config, methods = ['GET', 'POST']) {
  return (req, res, next) => {
    const origin = req.get('Origin');
    res.vary('Origin');
    if ((origin && !config.origins.includes(origin)) || (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !origin)) {
      return next(new ApiError(403, 'ORIGIN_REJECTED', 'This request origin is not allowed.'));
    }
    if (origin) { res.set('Access-Control-Allow-Origin', origin); res.set('Access-Control-Allow-Credentials', 'true'); }
    if (req.method === 'OPTIONS') {
      if (!origin || !methods.includes(req.get('Access-Control-Request-Method'))
        || (req.get('Access-Control-Request-Headers') || '').split(',').map((header) => header.trim().toLowerCase()).filter(Boolean)
          .some((header) => !['content-type', 'x-csrf-token'].includes(header))) return next(new ApiError(403, 'ORIGIN_REJECTED', 'This request origin is not allowed.'));
      res.set('Access-Control-Allow-Methods', methods.join(', '));
      res.set('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token');
      return res.sendStatus(204);
    }
    next();
  };
}

export function csrfProtection(req, _res, next) {
  if (!req.auth?.session || !csrfMatches(req.auth.session.csrf_token, req.get('X-CSRF-Token'))) {
    return next(new ApiError(403, 'CSRF_REJECTED', 'Refresh the CSRF token before trying again.'));
  }
  next();
}

export function createAuth({ pool, config, abuse = new AbuseProtection() }) {
  const router = express.Router();
  const loadSession = sessionMiddleware(pool, config);
  router.use(trustedOrigins(config));
  router.get('/csrf', abuse.middleware('csrf'), loadSession, async (req, res) => {
    let session = req.auth.session;
    if (!session) {
      const created = await insertSession(pool, config);
      session = created.row;
      setSessionCookie(res, created.raw, session, config);
    }
    res.json({ csrfToken: session.csrf_token });
  });
  router.get('/me', loadSession, (req, res) => res.json(req.auth.identity));
  router.post('/register', abuse.middleware('register'), loadSession, csrfProtection, async (req, res) => {
    if (!req.is('application/json')) throw new ApiError(415, 'JSON_REQUIRED', 'Send an application/json body.');
    const input = accountDetails(req.body, true);
    if (req.auth.session.user_id) throw new ApiError(409, 'SIGN_OUT_REQUIRED', 'Sign out before creating another account.');
    await passwordWork(async () => {
      const hash = await hashPassword(input.password);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await lockSession(client, req.auth.session, req.get('X-CSRF-Token'));
        const campus = await client.query('SELECT id FROM public.campuses WHERE id = $1 FOR KEY SHARE', [input.campusId]);
        if (!campus.rowCount) throw new ApiError(400, 'INVALID_CAMPUS', 'Choose a supported campus.');
        const { rows: [user] } = await client.query(`INSERT INTO public.users (email, display_name, password_hash, account_status, role)
          VALUES ($1, $2, $3, 'active', 'student') RETURNING id`, [input.email, input.name, hash]);
        await client.query('INSERT INTO public.student_profiles (user_id, campus_id) VALUES ($1, $2)', [user.id, input.campusId]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23505') throw new ApiError(409, 'REGISTRATION_UNAVAILABLE', 'Unable to register these account details.');
        throw error;
      } finally { client.release(); }
    });
    res.status(201).json({ status: 'registered' });
  });
  router.post('/login', abuse.middleware('login'), loadSession, csrfProtection, async (req, res) => {
    if (!req.is('application/json')) throw new ApiError(415, 'JSON_REQUIRED', 'Send an application/json body.');
    const input = accountDetails(req.body);
    const created = await passwordWork(async () => {
      const { rows: [candidate] } = await pool.query('SELECT id, password_hash FROM public.users WHERE lower(email) = $1', [input.email]);
      const valid = await checkPassword(candidate?.password_hash, input.password);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Recheck status/hash under lock after expensive verification. A changed
        // password or disabled account cannot win a race with login.
        const { rows: [user] } = candidate ? await client.query('SELECT id, password_hash, account_status FROM public.users WHERE id = $1 FOR UPDATE', [candidate.id]) : { rows: [] };
        if (!valid || !user || user.account_status !== 'active' || !user.password_hash || user.password_hash !== candidate.password_hash) {
          throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
        }
        // Lock user before session, matching account-change revocation order.
        await lockSession(client, req.auth.session, req.get('X-CSRF-Token'));
        const next = await insertSession(client, config, user.id);
        const identity = await currentIdentity(client, user.id);
        if (!identity) throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
        await client.query('DELETE FROM public.sessions WHERE token_hash = $1', [req.auth.session.token_hash]);
        await client.query('COMMIT');
        return { ...next, identity };
      } catch (error) { await client.query('ROLLBACK'); throw error; }
      finally { client.release(); }
    });
    setSessionCookie(res, created.raw, created.row, config);
    res.json({ identity: created.identity, csrfToken: created.row.csrf_token });
  });
  router.post('/logout', loadSession, csrfProtection, async (req, res) => {
    if (req.body !== undefined) fields(req.body, []);
    await pool.query('DELETE FROM public.sessions WHERE token_hash = $1', [req.auth.session.token_hash]);
    clearSessionCookie(res, config);
    res.sendStatus(204);
  });
  return { router, loadSession };
}
