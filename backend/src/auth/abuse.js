import { createHash } from 'node:crypto';
import { ApiError } from './errors.js';

export class AbuseProtection {
  constructor({ now = Date.now, maximumKeys = 10000 } = {}) { this.now = now; this.maximumKeys = maximumKeys; this.buckets = new Map(); }
  consume(key, limit, windowMs) {
    const now = this.now();
    for (const [name, bucket] of this.buckets) if (bucket.until <= now) this.buckets.delete(name);
    let bucket = this.buckets.get(key);
    if (!bucket) {
      if (this.buckets.size >= this.maximumKeys) throw new ApiError(429, 'RATE_LIMITED', 'Too many authentication requests. Try again later.');
      bucket = { count: 0, until: now + windowMs };
      this.buckets.set(key, bucket);
    }
    if (++bucket.count > limit) throw new ApiError(429, 'RATE_LIMITED', 'Too many authentication requests. Try again later.');
  }
  middleware(action) {
    return (req, _res, next) => {
      try {
        const ip = req.ip || req.socket.remoteAddress || 'unknown';
        this.consume(`${action}:ip:${ip}`, { csrf: 60, login: 30, register: 5 }[action], action === 'register' ? 3600000 : 900000);
        if (action === 'login') {
          const email = typeof req.body?.email === 'string' && req.body.email.length <= 254 ? req.body.email.trim().toLowerCase() : '(invalid)';
          this.consume(`login:account:${createHash('sha256').update(email).digest('hex')}`, 10, 900000);
        }
        next();
      } catch (error) { next(error); }
    };
  }
}
