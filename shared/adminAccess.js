export const ADMIN_REASON_LIMIT = 1000;
const controls = value => [...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
export function validateAdminReason(reason, required = false) {
  if (typeof reason !== 'string' || [...reason.trim()].length > ADMIN_REASON_LIMIT || controls(reason)) return 'Use plain text up to 1000 characters without control characters.';
  if (required && [...reason.trim()].length < 10) return 'Give a useful reason of at least 10 characters.';
  return '';
}
