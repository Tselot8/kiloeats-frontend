import { assertMutableDatabase, assertConnectedDatabase } from '../config.js';
import { migrationStatus, DatabaseSetupError } from '../migrations.js';
import { accountDetails, uuid } from './validation.js';
import { hashPassword, passwordWork } from './passwords.js';
import { ApiError } from './errors.js';

async function assign(client, userId, restaurantId) {
  if (!uuid(userId) || !uuid(restaurantId)) throw new ApiError(400, 'INVALID_ASSIGNMENT', 'Enter valid account and restaurant UUIDs.');
  const { rows: [user] } = await client.query("SELECT id FROM public.users WHERE id = $1 AND role = 'restaurant-staff' AND account_status = 'active' FOR UPDATE", [userId]);
  const { rows: [restaurant] } = await client.query("SELECT id FROM public.restaurants WHERE id = $1 AND approval_status = 'approved' FOR UPDATE", [restaurantId]);
  if (!user || !restaurant) throw new ApiError(400, 'INVALID_ASSIGNMENT', 'Assignment requires an active staff account and an approved restaurant.');
  await client.query(`INSERT INTO public.restaurant_staff_memberships(user_id, restaurant_id, approval_status) VALUES ($1, $2, 'approved')
    ON CONFLICT (user_id, restaurant_id) DO UPDATE SET approval_status = 'approved'`, [userId, restaurantId]);
}

export async function provisionAccount(client, config, input) {
  assertMutableDatabase(config);
  if (config.mode !== 'development' && config.mode !== 'test') throw new DatabaseSetupError('Provisioning is local development/test only.');
  await assertConnectedDatabase(client, config);
  if (!(await migrationStatus(client)).current) throw new DatabaseSetupError('Apply migrations before provisioning.');
  if (!['create-admin', 'create-staff', 'assign-staff'].includes(input.action)) throw new ApiError(400, 'INVALID_ACTION', 'Choose a documented provisioning action.');
  let details, hash;
  if (input.action !== 'assign-staff') {
    // Reuse account text/password validation, without creating a student or
    // requiring membership in a campus for privileged staff/admin accounts.
    details = accountDetails({ name: input.name, email: input.email, password: input.password, campusId: 'not-used' }, true);
    hash = await passwordWork(() => hashPassword(details.password));
  }
  await client.query('BEGIN');
  try {
    let userId = input.userId;
    if (details) {
      const role = input.action === 'create-admin' ? 'admin' : 'restaurant-staff';
      const { rows: [row] } = await client.query(`INSERT INTO public.users(email, display_name, password_hash, account_status, role)
        VALUES ($1, $2, $3, 'active', $4) RETURNING id`, [details.email, details.name, hash, role]);
      userId = row.id;
    }
    if (input.action === 'assign-staff' || (input.action === 'create-staff' && input.restaurantId)) await assign(client, userId, input.restaurantId);
    await client.query('COMMIT');
    return { userId };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}
