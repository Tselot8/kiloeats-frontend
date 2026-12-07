import { isValidEmail } from './validation.js';
import { findCampus } from './studentBrowsing.js';
import { AUTH_CLIENT } from './authClient.js';

// Separate same-origin transport for the documented local session backend.
export const AUTH_SERVICE = AUTH_CLIENT;

const text = (value) => typeof value === 'string' ? value.trim() : '';
const passwordValue = (value) => typeof value === 'string' ? value : '';

export const validateAuthFields = (mode, values = {}) => {
  if (!['signup', 'login'].includes(mode)) throw new Error('Unsupported authentication form.');
  const errors = {};
  if (mode === 'signup' && !text(values.name)) errors.name = 'Enter your name.';
  if (!text(values.email)) errors.email = 'Enter your email address.';
  else if (!isValidEmail(values.email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(values.email)) || values.email.length > 254) errors.email = 'Enter a valid email address (up to 254 characters).';
  if (mode === 'signup') {
    if ([...text(values.name)].length > 120 || [...text(values.name)].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) errors.name = 'Use a name of 1–120 characters without control characters.';
    if (!findCampus(values.campusId)) errors.campusId = 'Choose one of the four supported campuses.';
  }
  if (!passwordValue(values.password)) errors.password = 'Enter your password.';
  else if ([...values.password].length > 128 || new TextEncoder().encode(values.password).length > 512 || (mode === 'signup' && [...values.password].length < 15)) errors.password = mode === 'signup' ? 'Use 15–128 characters (at most 512 UTF-8 bytes). Spaces are allowed.' : 'Use at most 128 characters (512 UTF-8 bytes).';
  if (mode === 'signup') {
    if (!passwordValue(values.confirmPassword)) errors.confirmPassword = 'Confirm your password.';
    else if (values.password !== values.confirmPassword) errors.confirmPassword = 'The passwords do not match.';
  }
  return errors;
};

// Whitelist the backend's exact fields; never forward form role/confirmation data.
export const buildAuthPayload = (mode, values) => {
  if (Object.keys(validateAuthFields(mode, values)).length) throw new Error('Check the required authentication fields.');
  const credentials = { email: text(values.email), password: values.password };
  return mode === 'signup'
    ? { name: text(values.name), ...credentials, campusId: values.campusId }
    : credentials;
};

export const submitAuth = async (mode, values, service = AUTH_SERVICE) => {
  if (service.available !== true) return { state: 'unavailable' };
  try {
    // Explicit fixture adapters remain injectable only through test entries.
    const result = await service.submit(mode, buildAuthPayload(mode, values));
    return { state: 'success', ...(result?.identity ? { identity: result.identity } : {}) };
  } catch (error) {
    // Never render/log arbitrary errors that might echo credentials.
    return { state: 'error', ...(typeof error?.code === 'string' ? { code: error.code, uncertain: error.uncertain === true } : {}) };
  }
};
