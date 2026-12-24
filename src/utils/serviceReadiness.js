// Permission to enter an area is distinct from readiness of its backend.
// Only an explicitly mounted isolated test provider can use demo operations;
// no server payload, URL, storage entry or Vite variable selects that provider.
export const operationalServiceReady = (area, operation, isolated = false) =>
  (area === 'student' && operation === 'student-orders') || (area === 'checkout' && operation === 'delivery-quote') || (area === 'merchant' && ['profile', 'menu', 'orders'].includes(operation)) || (area === 'admin' && ['restaurant-access','student-verification'].includes(operation)) || !(['merchant', 'admin', 'checkout'].includes(area) || operation === 'student-orders') || isolated === true;

export const identityScopeKey = (identity) => JSON.stringify([identity?.status, identity?.role, identity?.user?.id,
  identity?.verification?.status, identity?.restaurantId, identity?.memberships]);
