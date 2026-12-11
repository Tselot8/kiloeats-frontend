import test from 'node:test';
import assert from 'node:assert/strict';
import { publicRestaurantDto, publicMenuDto } from '../src/public/catalog.js';
test('public restaurant DTO whitelists real business fields without account/contact/access internals', () => {
  assert.deepEqual(publicRestaurantDto({ id: 'restaurant', name: 'Kitchen', campus_ids: ['aau-4k'],
    email: 'private-contact@example.test', approval_status: 'approved', profile_version: 7, staff: ['private'] }),
  { id: 'restaurant', name: 'Kitchen', location: '', openingHours: '', cuisineType: '', campusIds: ['aau-4k'] });
});
test('public menu DTO omits versions, operations, ownership and archival bookkeeping', () => {
  assert.deepEqual(publicMenuDto({ id: 'item', name: 'Shiro', description: 'Chickpea stew', price_minor: 18029, image_url: '', is_available: false,
    version: 3, restaurant_id: 'private', operation_key: 'private', archived_at: null }),
  { id: 'item', name: 'Shiro', description: 'Chickpea stew', priceMinor: 18029, image: '', isAvailable: false });
});
