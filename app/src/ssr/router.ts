import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ejs from 'ejs';
import express from 'express';
import type { RequestHandler, Response } from 'express';
import type { AppDeps } from '../app.js';
import type { AuthMethod } from '../auth/auth-method.js';
import { addComment, listComments } from '../blog/comments.repo.js';
import { createPost, deletePost, getPost, listPosts, searchPosts, MAX_SEARCH_LENGTH } from '../blog/posts.repo.js';
import { sanitizePostBody } from '../blog/sanitize.js';
import {
  changePassword,
  createUser,
  verifyPassword,
  DuplicateUsernameError,
  ValidationError,
} from '../users/users.repo.js';

export type AuthKind = 'session' | 'jwt';

const VIEWS = join(dirname(fileURLToPath(import.meta.url)), 'views');
const RENDER_OPTIONS = { cache: process.env.NODE_ENV === 'production' };
const LOGIN_FAILED = '아이디 또는 비밀번호가 올바르지 않습니다';
const MAX_TITLE = 200;
const MAX_COMMENT = 1000;
const LOCKED = '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요';

/** view를 layout에 끼워 렌더링합니다. 모든 화면에 SSR 표시와 인증 방식이 들어갑니다. */
export async function renderPage(
  res: Response,
  status: number,
  view: string,
  auth: AuthKind | null,
  data: Record<string, unknown> = {},
): Promise<void> {
  const vars = { render: 'ssr', auth, user: res.locals.user ?? null, title: view, error: null, username: '', sanitizePostBody, ...data };
  const body = await ejs.renderFile(join(VIEWS, `${view}.ejs`), vars, RENDER_OPTIONS);
  const html = await ejs.renderFile(join(VIEWS, 'layout.ejs'), { ...vars, body }, RENDER_OPTIONS);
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

  router.get('/', (_req, res) => res.redirect(`/ssr/${auth}/posts`));

  router.get('/posts', async (_req, res) => {
    await renderPage(res, 200, 'posts', auth, { posts: await listPosts(deps.pool) });
  });

  router.get('/posts/new', requireLogin, (_req, res) => renderPage(res, 200, 'post-new', auth, { form: { title: '', body: '' } }));

  router.post('/posts', requireLogin, async (req, res) => {
    const form = { title: field(req.body, 'title').trim(), body: field(req.body, 'body') };
    if (form.title.length < 1 || form.title.length > MAX_TITLE) {
      return renderPage(res, 400, 'post-new', auth, { form, error: `제목은 1자 이상 ${MAX_TITLE}자 이하여야 합니다` });
    }
    if (form.body.trim() === '') {
      return renderPage(res, 400, 'post-new', auth, { form, error: '본문을 입력하세요' });
    }
    // 저장은 원문 그대로, 정화는 출력할 때 합니다
    const id = await createPost(deps.pool, { authorId: res.locals.user!.id, title: form.title, bodyHtml: form.body });
    res.redirect(`/ssr/${auth}/posts/${id}`);
  });

  // 정수가 아니거나 없는 글이면 undefined를 돌려주고 404 화면까지 보냅니다
  const loadPost = async (id: string, res: Response) => {
    const post = /^\d+$/.test(id) ? await getPost(deps.pool, Number(id)) : null;
    if (!post) await renderError(res, auth, 404, '글을 찾을 수 없습니다');
    return post ?? undefined;
  };

  const showPost = async (id: string, res: Response, status = 200, commentError: string | null = null, commentBody = '') => {
    const post = await loadPost(id, res);
    if (!post) return;
    const comments = await listComments(deps.pool, post.id);
    await renderPage(res, status, 'post', auth, { post, comments, commentError, commentBody });
  };

  router.get('/posts/:id', (req, res) => showPost(req.params.id, res));

  router.post('/posts/:id/delete', requireLogin, async (req, res) => {
    const id = req.params.id;
    const result = /^\d+$/.test(id) ? await deletePost(deps.pool, Number(id), res.locals.user!.id) : 'not_found';
    if (result === 'not_found') return renderError(res, auth, 404, '글을 찾을 수 없습니다');
    if (result === 'forbidden') return renderError(res, auth, 403, '내 글만 삭제할 수 있습니다');
    res.redirect(`/ssr/${auth}/posts`);
  });

  router.post('/posts/:id/comments', requireLogin, async (req, res) => {
    const post = await loadPost(req.params.id, res);
    if (!post) return;
    const body = field(req.body, 'body');
    if (body.trim() === '' || body.length > MAX_COMMENT) {
      return showPost(req.params.id, res, 400, `댓글은 1자 이상 ${MAX_COMMENT}자 이하여야 합니다`, body);
    }
    await addComment(deps.pool, { postId: post.id, authorId: res.locals.user!.id, body });
    res.redirect(`/ssr/${auth}/posts/${post.id}`);
  });

  router.get('/search', async (req, res) => {
    const raw: unknown = req.query.q;
    const q = (typeof raw === 'string' ? raw : '').trim().slice(0, MAX_SEARCH_LENGTH);
    const posts = q === '' ? [] : await searchPosts(deps.pool, q);
    await renderPage(res, 200, 'search', auth, { q, posts });
  });

  router.get('/password', requireLogin, (_req, res) => renderPage(res, 200, 'password', auth));

  // 현재 비밀번호를 묻지 않습니다. 이 실습에서 일부러 CSRF 공격 대상으로 둔 경로입니다
  router.post('/password', requireLogin, async (req, res) => {
    try {
      await changePassword(deps.pool, res.locals.user!.id, field(req.body, 'password'));
    } catch (err) {
      if (err instanceof ValidationError) return renderPage(res, 400, 'password', auth, { error: err.message });
      throw err;
    }
    // 비밀번호가 실제로 바뀐 뒤에만 다른 기기를 끊습니다. 현재 기기는 로그인을 유지합니다
    await method.logoutOtherDevices(req, res, res.locals.user!);
    res.redirect(`/ssr/${auth}/posts`);
  });

  router.use((_req, res) => renderError(res, auth, 404, '페이지를 찾을 수 없습니다'));

  return router;
}
