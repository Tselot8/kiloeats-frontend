import { ApiError, forbidden } from './errors.js';
import { uuid } from './validation.js';

export function requireAuthenticated(req, _res, next) {
  if (!req.auth?.session?.user_id || req.auth.identity.accountStatus !== 'active') return next(new ApiError(401, 'LOGIN_REQUIRED', 'Sign in to continue.'));
  next();
}
const role = (name) => (req, res, next) => requireAuthenticated(req, res, (error) => {
  if (error) return next(error);
  next(req.auth.identity.role === name ? undefined : forbidden());
});
export const requireStudent = role('student');
export const requireAdmin = role('admin');
export const requireVerifiedStudent = (req, res, next) => requireStudent(req, res, (error) => {
  if (error) return next(error);
  next(req.auth.identity.verification?.status === 'verified' ? undefined : new ApiError(403, 'VERIFICATION_REQUIRED', 'Student verification is required.'));
});
export const requireRestaurantStaff = (restaurantId = (req) => req.params.restaurantId) => (req, res, next) => role('restaurant-staff')(req, res, (error) => {
  if (error) return next(error);
  const id = restaurantId(req);
  const allowed = uuid(id) && req.auth.identity.memberships?.some((membership) => membership.restaurantId === id.toLowerCase()
    && membership.status === 'approved' && membership.restaurantStatus === 'approved');
  next(allowed ? undefined : forbidden());
});
