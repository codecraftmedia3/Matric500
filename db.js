'use strict';
const { Pool } = require('pg');
let pool;

function buildConfig() {
  const e = process.env;
  const base = {
    ssl: e.PGSSL === 'true' ? { rejectUnauthorized: e.PGSSL_REJECT_UNAUTHORIZED !== 'false' } : false,
    max: Number(e.PG_POOL_MAX || 10),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  };
  if (e.DATABASE_URL) return { ...base, connectionString: e.DATABASE_URL };
  const missing = ['PGHOST', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'].filter((k) => !e[k]);
  if (missing.length) throw new Error(`Missing database settings: ${missing.join(', ')} (or set DATABASE_URL)`);
  return { ...base, host: e.PGHOST, port: Number(e.PGPORT || 5432), user: e.PGUSER, password: e.PGPASSWORD, database: e.PGDATABASE };
}

/** Connects with retries. Never logs the connection string or password. */
async function connectDb(retries = 5, delayMs = 2000) {
  const cfg = buildConfig();
  pool = new Pool(cfg);
  pool.on('error', (err) => console.error('[db] idle client error:', err.code || err.message));

  let connected = false;
  for (let i = 1; i <= retries; i++) {
    try {
      await pool.query('SELECT 1');
      connected = true;
      console.log('[db] connected');
      break;
    } catch (err) {
      console.error(`[db] connection attempt ${i}/${retries} failed: ${err.code || err.message}`);
      if (i === retries) {
        await pool.end().catch(() => {});
        pool = null;
        throw new Error('Database unreachable. Check DATABASE_URL / PG* settings and that PostgreSQL is running.');
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs * i));
    }
  }

  if (!connected) throw new Error('Database connection could not be established.');
  try {
    const schemaPath = require('path').join(__dirname, 'schema.sql');
    const schema = require('fs').readFileSync(schemaPath, 'utf8');
    await pool.query(schema);
    console.log('[db] schema ready');
  } catch (err) {
    console.error('[db] schema setup failed:', err.code || err.message);
    await pool.end().catch(() => {});
    pool = null;
    throw Object.assign(new Error(`Database schema setup failed: ${err.code || err.message}`), { code: 'SCHEMA_SETUP_FAILED' });
  }
  return pool;
}
const query = (text, params) => (pool ? pool.query(text, params) : Promise.reject(Object.assign(new Error('database not connected'), { code: 'NO_DB' })));
const close = () => pool && pool.end();

async function transaction(work) {
  if (!pool) throw Object.assign(new Error('database not connected'), { code: 'NO_DB' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (rollbackError) {
      console.error('[db] transaction rollback failed:', rollbackError.code || rollbackError.message);
    }
    throw err;
  } finally { client.release(); }
}

module.exports = { connectDb, query, transaction, close };
