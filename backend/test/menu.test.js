import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMenuInput, menuDto } from '../src/restaurants/menu.js';
import { menuPriceMinor, menuPriceInput, validMenuImage } from '../../shared/restaurantMenu.js';
const fields = { name: 'Shiro', description: 'Chickpea stew with injera', priceMinor: 18050, image: '', isAvailable: true };
const operationKey = '18000000-0000-4000-8000-000000000001';
test('menu prices parse decimal strings exactly into bounded integer minor units', () => {
  for (const [input, expected] of [['0', 0], ['0.29', 29], ['1.1', 110], ['21474836.47', 2147483647]]) {
    assert.equal(menuPriceMinor(input), expected); assert.equal(menuPriceMinor(menuPriceInput(expected)), expected);
  }
  for (const input of ['', '-1', '0.001', 'Infinity', '1e2', '21474836.48']) assert.ok(Number.isNaN(menuPriceMinor(input)));
});
test('menu payloads are explicit, canonical and reject identity, ownership and privileged fields', () => {
  assert.deepEqual(parseMenuInput({ ...fields, name: ' Shiro ', operationKey }, 'create'), { operationKey, ...fields });
  for (const key of ['id', 'restaurantId', 'ownerId', 'version', 'archived', 'archivedAt', 'approvalStatus', 'campusIds', 'role']) assert.throws(() => parseMenuInput({ ...fields, operationKey, [key]: 'forbidden' }, 'create'));
  assert.deepEqual(parseMenuInput({ version: 1 }, 'archive'), { version: 1 });
  assert.throws(() => parseMenuInput({ version: 1, name: 'Shiro' }, 'archive'));
});
test('menu field validation bounds strings, types, prices, version and creation keys', () => {
  for (const patch of [{ name: '' }, { name: 'x'.repeat(121) }, { description: 'x'.repeat(2001) }, { name: 'bad\nname' }, { description: null },
    { priceMinor: 0.1 }, { priceMinor: -1 }, { priceMinor: '120' }, { priceMinor: 2147483648 }, { isAvailable: 'true' }, { image: null }, { operationKey: 'bad' }]) assert.throws(() => parseMenuInput({ ...fields, operationKey, ...patch }, 'create'));
  for (const version of [0, 1.1, '1', 2147483647]) assert.throws(() => parseMenuInput({ ...fields, version }, 'edit'));
  assert.throws(() => parseMenuInput([], 'create')); assert.throws(() => parseMenuInput(null, 'create'));
});
test('image references accept existing http(s) contract without uploads, credentials or executable schemes', () => {
  for (const image of ['', 'https://example.test/shiro.jpg', 'http://localhost:5173/photo.png']) assert.equal(validMenuImage(image), true);
  for (const image of ['javascript:alert(1)', 'data:image/png,abc', '/uploads/a.png', 'https://user:secret@example.test/a.jpg', 'https://example.test/a\nb', 'x'.repeat(2049)]) assert.equal(validMenuImage(image), false);
});
test('menu DTO carries only stable identity, version and existing business fields', () => {
  assert.deepEqual(menuDto({ id: operationKey, restaurant_id: operationKey, name: fields.name, description: fields.description, price_minor: fields.priceMinor, image_url: '', is_available: true, archived_at: null, version: 1, owner_password: 'private' }),
    { id: operationKey, restaurantId: operationKey, ...fields, archived: false, version: 1 });
});
