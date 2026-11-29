import process from 'node:process';

export class ConfigurationError extends Error {
  constructor(field) { super(`Invalid or missing ${field}. See backend/.env.example.`); }
}

const integer = (value, fallback, field) => {
  const raw = value ?? String(fallback);
  if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 65535) throw new ConfigurationError(field);
  return Number(raw);
};

// Deliberately local-only. No libpq environment fallback, URL options, sockets,
// remote hosts, or implicit databases. Deployment configuration is a later task.
export function loadConfig(env = process.env) {
  const mode = env.NODE_ENV || 'development';
  if (!['development', 'test', 'production'].includes(mode)) throw new ConfigurationError('NODE_ENV');
  const host = env.HOST || '127.0.0.1';
  if (!['127.0.0.1', '::1'].includes(host)) throw new ConfigurationError('HOST (loopback only)');
  let url;
  try { url = new URL(env.DATABASE_URL); } catch { throw new ConfigurationError('DATABASE_URL'); }
  let user, password, database;
  try {
    user = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
    database = decodeURIComponent(url.pathname.slice(1));
  } catch { throw new ConfigurationError('DATABASE_URL'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || url.search || url.hash || !user || !password
    || /YOUR_|PLACEHOLDER/i.test(user + password)
    || !/^[a-z][a-z0-9_]{0,62}$/.test(database)
    || ['postgres', 'template0', 'template1'].includes(database)) throw new ConfigurationError('DATABASE_URL');
  return Object.freeze({ mode, host, port: integer(env.PORT, 3001, 'PORT'), db: Object.freeze({
    host: url.hostname === '[::1]' ? '::1' : '127.0.0.1',
    port: integer(url.port || undefined, 5432, 'DATABASE_URL port'),
    user, password, database, ssl: false,
    connectionTimeoutMillis: 1500, query_timeout: 3000, statement_timeout: 3000,
    application_name: 'kiloeats-foundations', options: '-c search_path=public',
  }) });
}

export function assertMutableDatabase(config, { seed = false } = {}) {
  const { mode, db } = config;
  const allowed = mode === 'development' ? /^kiloeats_dev(?:_[a-z0-9_]+)?$/.test(db.database)
    : mode === 'test' && /^kiloeats_test_[a-f0-9]{32}$/.test(db.database);
  if (!allowed || (seed && mode !== 'development')) throw new ConfigurationError('local development/test database name and NODE_ENV');
}

export async function assertConnectedDatabase(client, config) {
  const { rows: [row] } = await client.query('SELECT current_database() AS name, host(inet_server_addr()) AS host');
  if (row.name !== config.db.database || !['127.0.0.1', '::1'].includes(row.host)) throw new ConfigurationError('local database connection');
}
