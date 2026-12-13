import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { createRedis } from './redis.js';
import { createSessionStore } from './auth/session/store.js';
import { RefreshStore } from './auth/jwt/refresh-store.js';
import { LoginLimiter } from './auth/login-limiter.js';

const config = loadConfig(process.env);
const pool = createPool(config.mysqlUrl);

// MySQL이 아직 준비되지 않았을 수 있으므로 마이그레이션을 재시도합니다
async function migrateWithRetry(attempts = 30): Promise<string[]> {
  for (let i = 1; ; i++) {
    try {
      return await migrate(config.mysqlUrl);
    } catch (err) {
      if (i >= attempts) throw err;
      console.log(`DB 준비 대기 중 (${i}/${attempts}): ${(err as Error).message}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

const applied = await migrateWithRetry();
console.log(`${config.serverName} migrations applied: ${applied.join(', ') || '(none)'}`);
const redis = await createRedis(config.redisUrl);

const app = createApp({
  config,
  pool,
  redis,
  sessionStore: createSessionStore(config.sessionStore, { pool, redis }),
  refreshStore: new RefreshStore(redis, config.refreshTokenTtlSeconds),
  loginLimiter: new LoginLimiter(redis, config),
});

app.listen(config.port, () => {
  console.log(`${config.serverName} listening on :${config.port}`);
});
