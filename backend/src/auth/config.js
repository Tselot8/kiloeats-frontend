import { ConfigurationError } from '../config.js';

const seconds = (value, fallback, maximum, field) => {
  const raw = value ?? String(fallback);
  if (!/^\d+$/.test(raw) || Number(raw) < 60 || Number(raw) > maximum) throw new ConfigurationError(field);
  return Number(raw);
};

export function loadAuthConfig(env, mode) {
  const origins = (env.TRUSTED_ORIGINS || '').split(',').map((origin) => origin.trim());
  if (!origins.length || origins.some((origin) => {
    try {
      const url = new URL(origin);
      return origin.includes('*') || url.origin !== origin || url.username || url.password || !['http:', 'https:'].includes(url.protocol)
        || (url.protocol === 'http:' && (mode === 'production' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)));
    } catch { return true; }
  })) throw new ConfigurationError('TRUSTED_ORIGINS (explicit origins, no wildcard or paths)');
  const rawSecure = env.SESSION_COOKIE_SECURE;
  if (!['true', 'false'].includes(rawSecure) || (mode === 'production' && rawSecure !== 'true')) throw new ConfigurationError('SESSION_COOKIE_SECURE');
  const secure = rawSecure === 'true';
  const idleSeconds = seconds(env.SESSION_IDLE_SECONDS, 1800, 86400, 'SESSION_IDLE_SECONDS');
  const absoluteSeconds = seconds(env.SESSION_ABSOLUTE_SECONDS, 28800, 604800, 'SESSION_ABSOLUTE_SECONDS');
  if (idleSeconds > absoluteSeconds) throw new ConfigurationError('session expiry (idle must not exceed absolute)');
  return Object.freeze({ origins: Object.freeze([...new Set(origins)]), secure,
    cookieName: secure ? '__Host-kiloeats_session' : 'kiloeats_session',
    idleSeconds, absoluteSeconds, anonymousSeconds: 600 });
}
