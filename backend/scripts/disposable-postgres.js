import process from 'node:process';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm, realpath, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { createServer } from 'node:net';
import pg from 'pg';

export function assertOwnedDirectory(root, temp, token, marker) {
  if (dirname(resolve(root)) !== resolve(temp) || !basename(root).startsWith('kiloeats-pg-')
    || !/^[a-f0-9]{32}$/.test(token) || marker !== token) throw new Error('Refusing cleanup of an unowned directory.');
}

export function assertDisposableTarget(db, token, comment) {
  if (!/^[a-f0-9]{32}$/.test(token || '') || !['127.0.0.1', '::1'].includes(db.host)
    || ![`kiloeats_test_${token}`, `kiloeats_dev_${token}`].includes(db.database)
    || comment !== `kiloeats-disposable:${token}`) throw new Error('Refusing an unowned test database.');
}

export async function freePort() {
  const server = createServer();
  await new Promise((resolvePort, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolvePort); });
  const port = server.address().port;
  await new Promise((close) => server.close(close));
  return port;
}

// This runner accepts no database URL. It initializes a new private cluster,
// generates a one-run password, and never connects to the installed service.
export async function createDisposablePostgres() {
  const token = randomBytes(16).toString('hex');
  const root = await mkdtemp(join(tmpdir(), 'kiloeats-pg-'));
  const data = join(root, 'data');
  const markerFile = join(root, '.kiloeats-test-owner');
  await writeFile(markerFile, token, { mode: 0o600, flag: 'wx' });
  const password = randomBytes(24).toString('base64url');
  const binary = (name) => process.env.PG_BIN ? join(process.env.PG_BIN, `${name}${process.platform === 'win32' ? '.exe' : ''}`) : name;
  const run = (name, args) => {
    // On Windows, detached postgres descendants can keep pipe handles open
    // after pg_ctl exits. Use no inherited pipes; postgres has its own log file.
    const result = spawnSync(binary(name), args, { encoding: 'utf8', windowsHide: true, timeout: 45000,
      stdio: name === 'pg_ctl' ? 'ignore' : 'pipe' });
    if (result.error || result.status !== 0) {
      // Only local tool diagnostics, with the generated password redacted. No
      // application URL/credentials are ever passed to these processes.
      const detail = [result.error?.code, result.stdout, result.stderr].filter(Boolean).join('\n').replaceAll(password, '[redacted]').slice(-2500);
      throw new Error(`${name} failed. PostgreSQL 17+ tools must be runnable (PG_BIN or PATH).\n${detail}`);
    }
  };
  let initialized = false, started = false;
  const cleanup = async () => {
    const resolvedRoot = await realpath(root);
    const resolvedTemp = await realpath(tmpdir());
    const marker = await readFile(markerFile, 'utf8');
    assertOwnedDirectory(resolvedRoot, resolvedTemp, token, marker);
    if (resolve(root) !== resolvedRoot) throw new Error('Refusing cleanup through a directory link.');
    if (initialized) {
      let running = false;
      try { await access(join(data, 'postmaster.pid')); running = true; } catch { /* Already stopped. */ }
      if (running) {
        // The only stopped cluster is our newly initialized, marked directory.
        run('pg_ctl', ['-D', data, '-m', 'fast', '-w', '-t', '20', 'stop']);
        try { await access(join(data, 'postmaster.pid')); throw new Error('Test cluster still running.'); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    }
    await rm(root, { recursive: true });
  };
  try {
    const pwfile = join(root, 'init-password');
    await writeFile(pwfile, password, { mode: 0o600, flag: 'wx' });
    run('initdb', ['-D', data, '-U', 'kiloeats_test_owner', '--auth=scram-sha-256', `--pwfile=${pwfile}`, '--encoding=UTF8', '--locale=C']);
    initialized = true;
    await rm(pwfile);
    const port = await freePort();
    run('pg_ctl', ['-D', data, '-l', join(root, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port}`, '-w', '-t', '20', 'start']);
    started = true;
    const db = { host: '127.0.0.1', port, user: 'kiloeats_test_owner', password, database: 'postgres', ssl: false,
      connectionTimeoutMillis: 1500, query_timeout: 3000, application_name: 'kiloeats-disposable-setup' };
    const client = new pg.Client(db);
    await client.connect();
    const databases = {};
    try {
      for (const mode of ['test', 'dev']) {
        // Both identifier and comment consist only of fixed text and random hex.
        const name = `kiloeats_${mode}_${token}`;
        await client.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
        await client.query(`COMMENT ON DATABASE "${name}" IS 'kiloeats-disposable:${token}'`);
        const url = new URL(`postgresql://127.0.0.1:${port}/${name}`);
        url.username = db.user;
        url.password = password;
        databases[mode] = url.href;
      }
    } finally { await client.end(); }
    return { token, databases, cleanup };
  } catch (error) {
    // A failed pg_ctl can have started a process before its timeout. Always
    // inspect/stop our owned cluster before removing files, even in that case.
    try { await cleanup(); } catch { console.error(`Temporary cluster retained for inspection: ${root} (started: ${started}).`); }
    throw error;
  }
}
