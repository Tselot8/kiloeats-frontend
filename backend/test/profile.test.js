import test from 'node:test';
import assert from 'node:assert/strict';
import { parseProfileUpdate, profileDto } from '../src/restaurants/profile.js';

const fields = { name: 'Synthetic Kitchen', email: 'kitchen@example.test', location: 'Synthetic campus gate', openingHours: 'Mon–Fri 09:00–17:00', cuisineType: 'Ethiopian' };
test('profile update is flat, canonical and limited to the existing business fields plus version', () => {
  assert.deepEqual(parseProfileUpdate({ version: 3, ...fields, name: ' Synthetic Kitchen ' }), { version: 3, ...fields });
  for (const key of ['id', 'restaurantId', 'ownerId', 'staff', 'memberships', 'approvalStatus', 'approval_status', 'campusIds', 'role', 'imageUrl', 'restaurant']) {
    assert.throws(() => parseProfileUpdate({ version: 3, ...fields, [key]: 'not permitted' }), (error) => error.status === 400 && error.code === 'INVALID_PROFILE');
  }
});
test('profile validation bounds versions, types, lengths, email and control characters without imposing an hours format', () => {
  for (const patch of [{ version: 0 }, { version: 1.2 }, { version: '2' }, { version: 2147483647 }, { email: 'bad' }, { email: null }, { location: '' },
    { name: 'x'.repeat(121) }, { openingHours: 'x'.repeat(201) }, { cuisineType: 'x'.repeat(121) }, { location: 'x'.repeat(301) }, { name: 'bad\nname' }]) {
    assert.throws(() => parseProfileUpdate({ version: 1, ...fields, ...patch }), (error) => error.status === 400);
  }
  assert.doesNotThrow(() => parseProfileUpdate({ version: 1, ...fields, name: 'ኢ'.repeat(120), openingHours: 'Hours by arrangement' }));
  assert.throws(() => parseProfileUpdate(null));
  assert.throws(() => parseProfileUpdate([]));
});
test('read DTO exposes only profile fields/ID/version, and missing values stay visibly missing', () => {
  assert.deepEqual(profileDto({ id: 'synthetic', profile_version: 1, name: 'Synthetic Kitchen', email: null,
    location: null, opening_hours: null, cuisine_type: null, approval_status: 'approved', owner_id: 'private' }),
  { id: 'synthetic', version: 1, name: 'Synthetic Kitchen', email: '', location: '', openingHours: '', cuisineType: '' });
});
