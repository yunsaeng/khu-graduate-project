import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ejs from 'ejs';
import express from 'express';
import type { RequestHandler, Response } from 'express';
import type { AppDeps } from '../app.js';
import type { AuthMethod } from '../auth/auth-method.js';
import {
  createUser,
  verifyPassword,
  DuplicateUsernameError,
  ValidationError,
} from '../users/users.repo.js';

export type AuthKind = 'session' | 'jwt';

const VIEWS = join(dirname(fileURLToPath(import.meta.url)), 'views');
const LOGIN_FAILED = '아이디 또는 비밀번호가 올바르지 않습니다';
const LOCKED = '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요';

/** view를 layout에 끼워 렌더링합니다. 모든 화면에 SSR 표시와 인증 방식이 들어갑니다. */
export async function renderPage(
  res: Response,
  status: number,
  view: string,
  auth: AuthKind | null,
  data: Record<string, unknown> = {},
): Promise<void> {
  const vars = { render: 'ssr', auth, user: res.locals.user ?? null, title: view, error: null, username: '', ...data };
  const body = await ejs.renderFile(join(VIEWS, `${view}.ejs`), vars);
  const html = await ejs.renderFile(join(VIEWS, 'layout.ejs'), { ...vars, body });
  res.status(status).type('html').send(html);
}

export function renderError(res: Response, auth: AuthKind | null, status: number, message: string): Promise<void> {
  return renderPage(res, status, 'error', auth, { status, message });
}

/** 로그인하지 않았으면 이 라우터의 로그인 화면으로 보냅니다. */
export const requireLogin: RequestHandler = (req, res, next) => {
  if (res.locals.user) return next();
  res.redirect(`${req.baseUrl}/login`);
};

const field = (body: unknown, name: string): string => {
  const value: unknown = (body as Record<string, unknown> | undefined)?.[name];
  return typeof value === 'string' ? value : '';
};

export function createSsrRouter(auth: AuthKind, method: AuthMethod, deps: AppDeps): express.Router {
  const router = express.Router();
  // 이 라우터의 인증 방식만 읽어서, /ssr/jwt/*가 세션 쿠키를 보지 않게 합니다
  router.use(method.authenticate);

  router.get('/register', (_req, res) => renderPage(res, 200, 'register', auth));

  router.post('/register', async (req, res) => {
    const username = field(req.body, 'username');
    try {
      await createUser(deps.pool, { username, password: field(req.body, 'password') });
    } catch (err) {
      if (err instanceof DuplicateUsernameError) {
        return renderPage(res, 200, 'register', auth, { username, error: '이미 있는 아이디입니다' });
      }
      if (err instanceof ValidationError) {
        return renderPage(res, 400, 'register', auth, { username, error: err.message });
      }
      throw err;
    }
    res.redirect(`/ssr/${auth}/login`);
  });

  router.get('/login', (_req, res) => renderPage(res, 200, 'login', auth));

  router.post('/login', async (req, res) => {
    const username = field(req.body, 'username');
    // 잠긴 계정은 비밀번호 검증(bcrypt)을 하지 않고 거절합니다
    if (await deps.loginLimiter.isLocked(username)) {
      return renderPage(res, 429, 'login', auth, { username, error: LOCKED });
    }
    const user = await verifyPassword(deps.pool, username, field(req.body, 'password'));
    if (!user) {
      await deps.loginLimiter.recordFailure(username);
      return renderPage(res, 401, 'login', auth, { username, error: LOGIN_FAILED });
    }
    await deps.loginLimiter.reset(username);
    await method.login(req, res, user);
    res.redirect(`/ssr/${auth}/posts`);
  });

  router.post('/logout', async (req, res) => {
    await method.logout(req, res);
    res.redirect(`/ssr/${auth}/login`);
  });

  // Task 9에서 글쓰기 화면으로 바꿉니다
  router.get('/posts/new', requireLogin, (_req, res) => renderPage(res, 200, 'error', auth, { status: 200, message: '글쓰기' }));

  router.use((_req, res) => renderError(res, auth, 404, '페이지를 찾을 수 없습니다'));

  return router;
}
