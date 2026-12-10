// The authenticated merchant menu contract. ETB amounts never cross this boundary as floats.
export const MENU_LIMITS = Object.freeze({ name: 120, description: 2000, image: 2048, priceMinor: 2147483647 });
export const MENU_FIELDS = Object.freeze(['name', 'description', 'priceMinor', 'image', 'isAvailable']);
const controls = { test: (value) => [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) };
export function validMenuImage(value) {
  if (typeof value !== 'string' || value.length > MENU_LIMITS.image || controls.test(value) || /\s/.test(value)) return false;
  if (!value) return true;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && Boolean(url.hostname) && !url.username && !url.password;
  } catch { return false; }
}
export const canonicalMenuFields = (value) => ({ name: value.name.trim(), description: value.description.trim(),
  priceMinor: value.priceMinor, image: value.image.trim(), isAvailable: value.isAvailable });
export function validateRestaurantMenu(value) {
  const errors = {};
  for (const key of ['name', 'description']) {
    if (typeof value?.[key] !== 'string' || !value[key].trim()) errors[key] = `Enter a ${key === 'name' ? 'food name' : 'description'}.`;
    else if ([...value[key].trim()].length > MENU_LIMITS[key] || controls.test(value[key])) errors[key] = `Use at most ${MENU_LIMITS[key]} characters without control characters.`;
  }
  if (!Number.isInteger(value?.priceMinor) || value.priceMinor < 0 || value.priceMinor > MENU_LIMITS.priceMinor) errors.price = 'Use an ETB price from 0 to 21,474,836.47, with up to two decimal places.';
  if (!validMenuImage(typeof value?.image === 'string' ? value.image.trim() : value?.image)) errors.image = 'Use an http:// or https:// image URL without credentials, up to 2048 characters, or leave blank.';
  if (typeof value?.isAvailable !== 'boolean') errors.isAvailable = 'Choose whether the item is available.';
  return errors;
}
export function menuPriceMinor(value) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return NaN;
  const [whole, fractional = ''] = value.trim().split('.');
  const minor = Number(whole) * 100 + Number(fractional.padEnd(2, '0'));
  return Number.isSafeInteger(minor) && minor <= MENU_LIMITS.priceMinor ? minor : NaN;
}
export const menuPriceInput = (minor) => `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
export const menuDraft = (item) => ({ name: item?.name || '', description: item?.description || '',
  price: item ? menuPriceInput(item.priceMinor) : '', image: item?.image || '', isAvailable: item?.isAvailable ?? true });
export const menuDraftFields = (draft) => ({ name: draft.name, description: draft.description,
  priceMinor: menuPriceMinor(draft.price), image: draft.image, isAvailable: draft.isAvailable });
export const validateMenuDraft = (draft) => validateRestaurantMenu(menuDraftFields(draft));
export const formatMenuETB = (minor) => `${new Intl.NumberFormat('en-ET', { maximumFractionDigits: 0 }).format(Math.floor(minor / 100))}.${String(minor % 100).padStart(2, '0')} ETB`;
