import process from 'node:process';
import { loadConfig, ConfigurationError } from './config.js';
import { createPool } from './db.js';
import { createApp } from './app.js';
import { databaseReady } from './migrations.js';
import { loadAuthConfig } from './auth/config.js';
import { createAuth } from './auth/http.js';
import { createProfileRouter } from './restaurants/profile.js';
import { createMenuRouter } from './restaurants/menu.js';
import { createPublicCatalogRouter } from './public/catalog.js';
import { createAdminRestaurantRouter } from './admin/restaurants.js';
import { createVerificationRouter } from './verification/routes.js';
import { loadVerificationPolicy } from './verification/policy.js';
import { createDeliveryRouter } from './delivery/routes.js';
import { createRestaurantOrderRouter } from './orders/restaurant.js';
import { createStudentOrderRouter } from './orders/submission.js';

try {
  const config = loadConfig();
  const authConfig = loadAuthConfig(process.env, config.mode);
  const policy = loadVerificationPolicy(process.env, config.mode);
  const pool = createPool(config);
  const auth = createAuth({ pool, config: authConfig });
  const profiles = createProfileRouter({ pool, auth, config: authConfig });
  const menus = createMenuRouter({ pool, auth, config: authConfig });
  const catalog = createPublicCatalogRouter({ pool, config: authConfig });
  const adminRestaurants = createAdminRestaurantRouter({ pool, auth, config: authConfig });
  const verification = createVerificationRouter({ pool, auth, config: authConfig, policy });
  const delivery = createDeliveryRouter({pool,auth,config:authConfig});
  const studentOrders = createStudentOrderRouter({pool,auth,config:authConfig});
  const restaurantOrders = createRestaurantOrderRouter({pool,auth,config:authConfig});
  const app = createApp({ auth, profiles, menus, catalog, adminRestaurants, verification, delivery, studentOrders, restaurantOrders, checkReadiness: () => databaseReady(pool), reportError: (message) => console.error(message) });
  const server = app.listen(config.port, config.host, () => console.log(`KiloEats API listening on http://${config.host}:${config.port}`));
  server.on('error', () => { console.error('Unable to start HTTP server.'); process.exitCode = 1; void pool.end(); });
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    const timeout = setTimeout(() => process.exit(1), 5000);
    timeout.unref();
    server.close(() => { void pool.end().finally(() => { clearTimeout(timeout); }); });
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
} catch (error) {
  console.error(error instanceof ConfigurationError ? error.message : 'Unable to start server.');
  process.exitCode = 1;
}
