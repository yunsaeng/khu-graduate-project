import { loadConfig, type Config } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';
import { createRedis, type RedisClient } from '../src/redis.js';
import type mysql from 'mysql2/promise';

try {
  process.loadEnvFile(new URL('../.env.test', import.meta.url));
} catch {
  // .env.test가 없으면 이미 설정된 환경 변수를 씁니다
}

export interface TestDeps {
  pool: mysql.Pool;
  redis: RedisClient;
  config: Config;
}

let deps: Promise<TestDeps> | undefined;

export function testDeps(): Promise<TestDeps> {
  deps ??= (async () => {
    const config = loadConfig(process.env);
    return { pool: createPool(config.mysqlUrl), redis: await createRedis(config.redisUrl), config };
  })();
  return deps;
}

export async function resetDb(pool: mysql.Pool): Promise<void> {
  const conn = await pool.getConnection();
  try {
    const [rows] = await conn.query<any[]>(
      `SELECT table_name AS t FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_name <> 'schema_migrations'`,
    );
    await conn.query('SET FOREIGN_KEY_CHECKS=0');
    for (const r of rows) await conn.query(`TRUNCATE TABLE \`${r.t}\``);
    await conn.query('SET FOREIGN_KEY_CHECKS=1');
  } finally {
    conn.release();
  }
}

beforeAll(async () => {
  const { pool } = await testDeps();
  await migrate(pool);
});

beforeEach(async () => {
  const { pool, redis } = await testDeps();
  await resetDb(pool);
  await redis.flushDb();
});

afterAll(async () => {
  if (!deps) return;
  const { pool, redis } = await deps;
  deps = undefined;
  await pool.end();
  await redis.quit();
});
