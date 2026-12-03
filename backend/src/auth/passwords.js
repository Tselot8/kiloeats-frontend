import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { ApiError } from './errors.js';

const options = Object.freeze({ type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1, hashLength: 32 });
let active = 0;
let dummy;
// No unbounded work queue. This cap is per Node process, not distributed.
export async function passwordWork(operation) {
  if (active >= 4) throw new ApiError(503, 'AUTH_BUSY', 'Authentication is busy. Try again shortly.');
  active++;
  try { return await operation(); } finally { active--; }
}
export const hashPassword = (password) => argon2.hash(password, options);
export async function checkPassword(hash, password) {
  dummy ??= hashPassword(randomBytes(32).toString('base64url'));
  const candidate = hash || await dummy;
  try { return await argon2.verify(candidate, password); }
  catch { return false; }
}
