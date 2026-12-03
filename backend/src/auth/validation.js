import { Buffer } from 'node:buffer';
import { ApiError } from './errors.js';

const invalid = () => new ApiError(400, 'INVALID_INPUT', 'Check the required fields and documented input limits.');
const controls = (value) => [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
export function fields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !allowed.includes(key))) throw invalid();
}
export function accountDetails(body, registration = false) {
  fields(body, registration ? ['name', 'email', 'password', 'campusId'] : ['email', 'password']);
  if (typeof body.email !== 'string' || body.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()) || controls(body.email)) throw invalid();
  if (typeof body.password !== 'string' || !body.password.length || [...body.password].length > 128 || Buffer.byteLength(body.password, 'utf8') > 512) throw invalid();
  if (!registration) return { email: body.email.trim().toLowerCase(), password: body.password };
  if ([...body.password].length < 15 || typeof body.name !== 'string' || !body.name.trim()
    || [...body.name.trim()].length > 120 || controls(body.name)
    || typeof body.campusId !== 'string' || !/^[a-z0-9-]{1,64}$/.test(body.campusId)) throw invalid();
  return { name: body.name.trim(), email: body.email.trim().toLowerCase(), password: body.password, campusId: body.campusId };
}
export const uuid = (value) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
