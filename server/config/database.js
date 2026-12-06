import mysql from 'mysql2/promise';
import { getEnv } from './env.js';
import { logger } from '../utils/logger.js';

const env = getEnv();

const pool = mysql.createPool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  waitForConnections: true,
  connectionLimit: env.DB_CONNECTION_LIMIT,
  maxIdle: Math.min(env.DB_CONNECTION_LIMIT, 25),
  idleTimeout: 60000,
  queueLimit: 0,
  connectTimeout: 10000,
  enableKeepAlive: true,
  keepAliveInitialDelay: 30000,
  charset: 'utf8mb4',
  dateStrings: true // Jaga string datetime WIB tanpa konversi timezone UTC
});

export async function testConnection() {
  const dbName = env.DB_NAME;
  try {
    const conn = await pool.getConnection();
    await conn.query('SET NAMES utf8mb4');
    conn.release();
    logger.info({ dbName }, 'Koneksi Database MySQL berhasil terhubung');
    return true;
  } catch (err) {
    logger.error({ dbName, err: err.message }, 'Gagal terhubung ke Database MySQL');
    return false;
  }
}

let healthCheckInFlight = null;
let cachedHealthResult = null;
let cachedHealthExpiresAt = 0;

export async function checkHealth(timeoutMs = 2500) {
  const now = Date.now();
  if (cachedHealthResult && cachedHealthExpiresAt > now) {
    return cachedHealthResult;
  }
  if (healthCheckInFlight) {
    return healthCheckInFlight;
  }

  healthCheckInFlight = (async () => {
    let timer;
    try {
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Koneksi database timeout')), timeoutMs);
      });
      const checkPromise = (async () => {
        const conn = await pool.getConnection();
        try {
          await conn.query('SELECT 1');
          return true;
        } finally {
          conn.release();
        }
      })().catch(() => false);
      const ok = await Promise.race([checkPromise, timeoutPromise]);
      const result = { ok: Boolean(ok) };
      cachedHealthResult = result;
      cachedHealthExpiresAt = Date.now() + 1000;
      return result;
    } catch (err) {
      return { ok: false, error: err.message };
    } finally {
      clearTimeout(timer);
      healthCheckInFlight = null;
    }
  })();

  return healthCheckInFlight;
}

export async function query(sql, params = []) {
  const [rows] = await pool.query(sql, params);
  return rows;
}

export async function execute(sql, params = []) {
  const [result] = await pool.execute(sql, params);
  return result;
}

export async function withTransaction(callback) {
  const connection = await pool.getConnection();
  await connection.beginTransaction();
  try {
    const result = await callback(connection);
    await connection.commit();
    return result;
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

export default pool;
