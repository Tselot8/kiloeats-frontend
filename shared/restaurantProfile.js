// The new profile API's editable business fields only. No access/approval data.
export const PROFILE_LIMITS = Object.freeze({ name: 120, email: 254, location: 300, openingHours: 200, cuisineType: 120 });
export const PROFILE_KEYS = Object.freeze(Object.keys(PROFILE_LIMITS));
const controls = (value) => [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
export const canonicalProfileFields = (value) => Object.fromEntries(PROFILE_KEYS.map((key) => [key, typeof value?.[key] === 'string' ? value[key].trim() : '']));
export function validateRestaurantProfile(value) {
  const errors = {};
  for (const key of PROFILE_KEYS) {
    if (typeof value?.[key] !== 'string' || !value[key].trim()) errors[key] = 'This field is required.';
    else if ([...value[key].trim()].length > PROFILE_LIMITS[key] || controls(value[key])) errors[key] = `Use at most ${PROFILE_LIMITS[key]} characters without control characters.`;
  }
  if (!errors.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email.trim())) errors.email = 'Enter a valid email address with a domain.';
  return errors;
}
