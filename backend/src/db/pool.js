import pg from 'pg';
import { env } from '../config/env.js';

const { Pool, types } = pg;

// 统一日期输出格式：DATE(1082) 列直接返回 PostgreSQL 的 'YYYY-MM-DD' 文本。
// 默认 pg 会把它解析成本地零点的 JS Date，JSON 序列化后变成 UTC ISO 串
// （如 2021-12-31 在东八区变成 2021-12-30T16:00:00.000Z，前端直接展示会既带时间又跨日）。
types.setTypeParser(1082, (value) => value);

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: env.PGPOOL_MAX,
  ssl: env.PGSSL === 'true' ? { rejectUnauthorized: false } : false,
  application_name: 'enterprise-medical-reimbursement'
});

export async function query(text, params = []) {
  return pool.query(text, params);
}

export async function withTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function closePool() {
  await pool.end();
}
