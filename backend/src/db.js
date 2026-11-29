import pg from 'pg';

export function createPool(config) {
  const pool = new pg.Pool({ ...config.db, max: 5, idleTimeoutMillis: 10000 });
  // Never log driver messages: they can include database/user/query details.
  pool.on('error', () => console.error('Database connection unavailable.'));
  return pool;
}
