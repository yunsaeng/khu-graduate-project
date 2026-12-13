import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import express from 'express';
import type mysql from 'mysql2/promise';
import type { Config } from './config.js';
import type { RedisClient } from './redis.js';
import { createJwtAuth } from './auth/jwt/jwt.js';
import type { RefreshStore } from './auth/jwt/refresh-store.js';
import type { LoginLimiter } from './auth/login-limiter.js';
import { createSessionAuth } from './auth/session/session.js';
import type { SessionStore } from './auth/session/store.js';
import { createSsrRouter, renderError } from './ssr/router.js';

export interface AppDeps {
  config: Config;
  pool: mysql.Pool;
  redis: RedisClient;
  sessionStore: SessionStore;
  refreshStore: RefreshStore;
  loginLimiter: LoginLimiter;
}

export function createApp(deps: AppDeps): express.Express {
  const app = express();

  app.use((_req, res, next) => {
    res.set('X-Served-By', deps.config.serverName);
    next();
  });
  app.use(cookieParser());
  app.use(express.urlencoded({ extended: false }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.use('/static', express.static(join(dirname(fileURLToPath(import.meta.url)), '../public')));

  app.use('/ssr/session', createSsrRouter('session', createSessionAuth(deps.sessionStore, deps.config, deps.pool), deps));
  app.use('/ssr/jwt', createSsrRouter('jwt', createJwtAuth(deps.refreshStore, deps.config, deps.pool), deps));

  app.use((_req, res) => renderError(res, null, 404, '페이지를 찾을 수 없습니다'));

  // 스택 트레이스는 서버 로그에만 남기고 화면에는 내보내지 않습니다
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(err);
    console.error(err);
    renderError(res, null, 500, '서버 오류가 발생했습니다').catch(next);
  });

  return app;
}
