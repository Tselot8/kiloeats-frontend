import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { ApiError } from './errors.js';

export const digest = (value) => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');
const format = /^[A-Za-z0-9_-]{43}$/;
export function readCookie(header, name) {
  if (typeof header !== 'string' || header.length > 4096) return null;
  const matches = header.split(';').map((part) => part.trim()).filter((part) => part.startsWith(`${name}=`));
  const value = matches.length === 1 ? matches[0].slice(name.length + 1) : '';
  return format.test(value) ? value : null;
}
export const csrfMatches = (expected, received) => typeof received === 'string' && format.test(received)
  && typeof expected === 'string' && format.test(expected) && timingSafeEqual(Buffer.from(expected), Buffer.from(received));

export function cookieOptions(config) { return { httpOnly: true, secure: config.secure, sameSite: 'lax', path: '/' }; }
export function setSessionCookie(res, raw, row, config) {
  res.cookie(config.cookieName, raw, { ...cookieOptions(config), expires: new Date(row.absolute_expires_at) });
}
export function clearSessionCookie(res, config) { res.clearCookie(config.cookieName, cookieOptions(config)); }

export async function insertSession(client, config, userId = null) {
  const raw = token();
  const absolute = userId ? config.absoluteSeconds : config.anonymousSeconds;
  const idle = Math.min(config.idleSeconds, absolute);
  const { rows: [row] } = await client.query(`INSERT INTO public.sessions
    (token_hash, user_id, csrf_token, idle_expires_at, absolute_expires_at)
    VALUES ($1, $2, $3, now() + $4 * interval '1 second', now() + $5 * interval '1 second') RETURNING *`,
  [digest(raw), userId, token(), idle, absolute]);
  return { raw, row };
}

export async function currentIdentity(client, userId) {
  if (!userId) return { status: 'ready', role: 'guest' };
  const { rows: [user] } = await client.query(`SELECT id, display_name, email, role, account_status,
    email_verified_at IS NOT NULL AS email_verified FROM public.users WHERE id = $1 AND account_status = 'active'`, [userId]);
  if (!user) return null;
  const identity = { status: 'ready', role: user.role, accountStatus: user.account_status,
    emailVerified: user.email_verified, user: { id: user.id, name: user.display_name, email: user.email } };
  if (user.role === 'student') {
    const { rows: [profile] } = await client.query('SELECT campus_id, verification_status FROM public.student_profiles WHERE user_id = $1', [user.id]);
    if (!profile) throw new ApiError(503, 'IDENTITY_UNAVAILABLE', 'Account information is temporarily unavailable.');
    identity.user.campusId = profile.campus_id;
    identity.verification = { status: profile.verification_status };
  }
  if (user.role === 'restaurant-staff') {
    const { rows } = await client.query(`SELECT r.id AS "restaurantId", r.name AS "restaurantName",
      m.approval_status AS status, r.approval_status AS "restaurantStatus"
      FROM public.restaurant_staff_memberships m JOIN public.restaurants r ON r.id = m.restaurant_id
      WHERE m.user_id = $1 ORDER BY r.id`, [user.id]);
    identity.memberships = rows;
    const available = rows.filter((membership) => membership.status === 'approved' && membership.restaurantStatus === 'approved');
    if (available.length === 1) {
      identity.restaurantId = available[0].restaurantId;
      identity.restaurantName = available[0].restaurantName;
    }
  }
  return identity;
}

export function sessionMiddleware(pool, config) {
  return async (req, res, next) => {
    req.auth = { identity: { status: 'ready', role: 'guest' }, session: null };
    const raw = readCookie(req.headers.cookie, config.cookieName);
    if (!raw) return next();
    try {
      const hash = digest(raw);
      const { rows: [session] } = await pool.query(`UPDATE public.sessions s
        SET last_seen_at = now(), idle_expires_at = LEAST(absolute_expires_at, now() + $2 * interval '1 second')
        WHERE token_hash = $1 AND idle_expires_at > now() AND absolute_expires_at > now()
          AND (user_id IS NULL OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = s.user_id AND u.account_status = 'active'))
        RETURNING s.*`, [hash, config.idleSeconds]);
      if (!session) {
        await pool.query(`DELETE FROM public.sessions s WHERE token_hash = $1 AND (idle_expires_at <= now()
          OR absolute_expires_at <= now() OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = s.user_id AND u.account_status <> 'active'))`, [hash]);
        // Do not clear a stale cookie here: a concurrent login response may
        // already have installed a rotated ID. Bootstrap replaces stale IDs.
        return next();
      }
      const identity = await currentIdentity(pool, session.user_id);
      if (!identity) { await pool.query('DELETE FROM public.sessions WHERE user_id = $1', [session.user_id]); return next(); }
      req.auth = { identity, session };
      next();
    } catch (error) { next(error); }
  };
}

export async function lockSession(client, session, csrf) {
  const { rows: [row] } = await client.query(`SELECT * FROM public.sessions WHERE token_hash = $1
    AND idle_expires_at > now() AND absolute_expires_at > now() FOR UPDATE`, [session.token_hash]);
  if (!row || !csrfMatches(row.csrf_token, csrf)) throw new ApiError(403, 'CSRF_REJECTED', 'Refresh the CSRF token before trying again.');
  return row;
}
