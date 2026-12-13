import { loadConfig, type Config } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';
import { createRedis, type RedisClient } from '../src/redis.js';
import type { AppDeps } from '../src/app.js';
import { createSessionStore } from '../src/auth/session/store.js';
import { RefreshStore } from '../src/auth/jwt/refresh-store.js';
import { LoginLimiter } from '../src/auth/login-limiter.js';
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
    // 테스트는 테이블을 TRUNCATE하고 Redis를 flush하므로 개발용 DB를 가리키면 중단합니다
    const dbName = new URL(config.mysqlUrl).pathname.slice(1);
    if (!dbName.endsWith('_test')) {
      throw new Error(`테스트 MySQL DB 이름은 _test로 끝나야 합니다: ${dbName}`);
    }
    const redisDb = Number(new URL(config.redisUrl).pathname.slice(1) || '0');
    if (!(redisDb > 0)) {
      throw new Error('테스트 Redis URL은 0이 아닌 DB 번호를 지정해야 합니다 (예: redis://localhost:6379/1)');
    }
    return { pool: createPool(config.mysqlUrl), redis: await createRedis(config.redisUrl), config };
  })();
  return deps;
}

/** 테스트용 전체 AppDeps를 만듭니다. 필요한 값만 overrides로 바꿉니다. */
export async function appDeps(overrides: Partial<AppDeps> = {}): Promise<AppDeps> {
  const { pool, redis, config } = await testDeps();
  return {
    config,
    pool,
    redis,
    sessionStore: createSessionStore(config.sessionStore, { pool, redis }),
    refreshStore: new RefreshStore(redis, config.refreshTokenTtlSeconds),
    loginLimiter: new LoginLimiter(redis, config),
    ...overrides,
  };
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
  const { config } = await testDeps();
  await migrate(config.mysqlUrl);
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
