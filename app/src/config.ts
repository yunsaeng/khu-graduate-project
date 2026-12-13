import { z } from 'zod';

export type SessionStoreKind = 'memory' | 'redis' | 'mysql';

export interface Config {
  port: number;
  serverName: string;
  mysqlUrl: string;
  redisUrl: string;
  sessionStore: SessionStoreKind;
  sessionIdleSeconds: number;
  jwtSecret: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  loginMaxFailures: number;
  loginLockSeconds: number;
}

const positiveInt = (fallback: number) => z.coerce.number().int().positive().default(fallback);

const envSchema = z.object({
  PORT: positiveInt(3000),
  SERVER_NAME: z.string().min(1).default('app'),
  MYSQL_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  SESSION_STORE: z.enum(['memory', 'redis', 'mysql']).default('redis'),
  SESSION_IDLE_SECONDS: positiveInt(1800),
  JWT_SECRET: z.string().min(32),
  ACCESS_TOKEN_TTL_SECONDS: positiveInt(900),
  REFRESH_TOKEN_TTL_SECONDS: positiveInt(1209600),
  LOGIN_MAX_FAILURES: positiveInt(5),
  LOGIN_LOCK_SECONDS: positiveInt(300),
});

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const e = envSchema.parse(env);
  return {
    port: e.PORT,
    serverName: e.SERVER_NAME,
    mysqlUrl: e.MYSQL_URL,
    redisUrl: e.REDIS_URL,
    sessionStore: e.SESSION_STORE,
    sessionIdleSeconds: e.SESSION_IDLE_SECONDS,
    jwtSecret: e.JWT_SECRET,
    accessTokenTtlSeconds: e.ACCESS_TOKEN_TTL_SECONDS,
    refreshTokenTtlSeconds: e.REFRESH_TOKEN_TTL_SECONDS,
    loginMaxFailures: e.LOGIN_MAX_FAILURES,
    loginLockSeconds: e.LOGIN_LOCK_SECONDS,
  };
}
