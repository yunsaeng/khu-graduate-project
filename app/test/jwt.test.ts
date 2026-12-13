import cookieParser from 'cookie-parser';
import express from 'express';
import request from 'supertest';
import { signAccessToken } from '../src/auth/jwt/access-token.js';
import { createJwtAuth } from '../src/auth/jwt/jwt.js';
import { RefreshStore } from '../src/auth/jwt/refresh-store.js';
import { createUser, findUserById } from '../src/users/users.repo.js';
import { testDeps } from './setup.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function cookiesFrom(res: request.Response): Record<string, string> {
  const list = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return Object.fromEntries(list.map((c) => [c.split('=')[0]!, c.split(';')[0]!.slice(c.indexOf('=') + 1)]));
}

function rawCookie(res: request.Response, name: string): string {
  const list = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return list.find((c) => c.startsWith(`${name}=`)) ?? '';
}

async function setup(accessTtl?: number) {
  const { pool, redis, config } = await testDeps();
  const cfg = { ...config, accessTokenTtlSeconds: accessTtl ?? config.accessTokenTtlSeconds };
  const store = new RefreshStore(redis, cfg.refreshTokenTtlSeconds);
  const auth = createJwtAuth(store, cfg, pool);
  const user = await createUser(pool, { username: 'alice', password: 'password-1234' });

  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.post('/login', async (req, res) => {
    await auth.login(req, res, (await findUserById(pool, req.body.userId))!);
    res.sendStatus(204);
  });
  app.post('/relogin', auth.authenticate, async (req, res) => {
    await auth.login(req, res, (await findUserById(pool, req.body.userId))!);
    res.sendStatus(204);
  });
  app.post('/logout', auth.authenticate, async (req, res) => {
    await auth.logout(req, res);
    res.sendStatus(204);
  });
  app.post('/logout-others', auth.authenticate, async (req, res) => {
    await auth.logoutOtherDevices(req, res, res.locals.user!);
    res.sendStatus(204);
  });
  app.get('/me', auth.authenticate, (_req, res) => {
    if (!res.locals.user) return void res.sendStatus(401);
    res.json(res.locals.user);
  });
  return { app, user, pool, store, cfg };
}

const cookieHeader = (c: Record<string, string>) =>
  Object.entries(c)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');

describe('JWT 인증', () => {
  test('로그인하면 두 쿠키를 받고 보호된 경로에 접근할 수 있다', async () => {
    const { app, user } = await setup();
    const login = await request(app).post('/login').send({ userId: user.id });
    const c = cookiesFrom(login);
    expect(c.access_token).toBeTruthy();
    expect(c.refresh_token).toMatch(/^[0-9a-f]{64}$/);

    const res = await request(app).get('/me').set('Cookie', cookieHeader(c));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: user.id, username: 'alice' });
  });

  test('두 쿠키는 HttpOnly, SameSite=Lax, Path=/이고 Max-Age는 토큰 수명과 같다', async () => {
    const { app, user, cfg } = await setup();
    const login = await request(app).post('/login').send({ userId: user.id });
    for (const [name, ttl] of [
      ['access_token', cfg.accessTokenTtlSeconds],
      ['refresh_token', cfg.refreshTokenTtlSeconds],
    ] as const) {
      const raw = rawCookie(login, name);
      expect(raw).toMatch(/HttpOnly/i);
      expect(raw).toMatch(/SameSite=Lax/i);
      expect(raw).toMatch(/Path=\//);
      expect(raw).toContain(`Max-Age=${ttl}`);
    }
  });

  test('쿠키가 없거나 위조된 토큰은 거부된다', async () => {
    const { app } = await setup();
    expect((await request(app).get('/me')).status).toBe(401);
    expect((await request(app).get('/me').set('Cookie', 'access_token=garbage')).status).toBe(401);
  });

  test('access 만료 뒤 refresh 쿠키로 요청하면 자동으로 새 쿠키를 받고 통과한다', async () => {
    const { app, user } = await setup(1);
    const c = cookiesFrom(await request(app).post('/login').send({ userId: user.id }));
    await sleep(2100);

    const res = await request(app).get('/me').set('Cookie', cookieHeader(c));
    expect(res.status).toBe(200);
    const renewed = cookiesFrom(res);
    expect(renewed.access_token).toBeTruthy();
    expect(renewed.refresh_token).toMatch(/^[0-9a-f]{64}$/);
    expect(renewed.refresh_token).not.toBe(c.refresh_token);

    // 새 access token은 refresh 없이도 통과한다
    const again = await request(app).get('/me').set('Cookie', `access_token=${renewed.access_token}`);
    expect(again.status).toBe(200);
  });

  test('access 쿠키가 아예 없어도 refresh 쿠키로 재발급된다', async () => {
    const { app, user } = await setup();
    const c = cookiesFrom(await request(app).post('/login').send({ userId: user.id }));
    const res = await request(app).get('/me').set('Cookie', `refresh_token=${c.refresh_token}`);
    expect(res.status).toBe(200);
    expect(cookiesFrom(res).access_token).toBeTruthy();
  });

  test('사용한 refresh token을 다시 내면 거부되고 두 쿠키가 지워지며 새 토큰도 폐기된다', async () => {
    const { app, user } = await setup();
    const c = cookiesFrom(await request(app).post('/login').send({ userId: user.id }));
    const first = await request(app).get('/me').set('Cookie', `refresh_token=${c.refresh_token}`);
    const renewed = cookiesFrom(first);

    const replay = await request(app).get('/me').set('Cookie', `refresh_token=${c.refresh_token}`);
    expect(replay.status).toBe(401);
    expect(rawCookie(replay, 'access_token')).toMatch(/^access_token=;/);
    expect(rawCookie(replay, 'refresh_token')).toMatch(/^refresh_token=;/);

    const stolenChain = await request(app).get('/me').set('Cookie', `refresh_token=${renewed.refresh_token}`);
    expect(stolenChain.status).toBe(401);
  });

  test('모르는 refresh token은 거부되고 쿠키가 지워진다', async () => {
    const { app } = await setup();
    const res = await request(app).get('/me').set('Cookie', `refresh_token=${'a'.repeat(64)}`);
    expect(res.status).toBe(401);
    expect(rawCookie(res, 'refresh_token')).toMatch(/^refresh_token=;/);
  });

  test('로그아웃 뒤 그 refresh token으로는 재발급되지 않는다', async () => {
    const { app, user } = await setup();
    const c = cookiesFrom(await request(app).post('/login').send({ userId: user.id }));
    const out = await request(app).post('/logout').set('Cookie', cookieHeader(c));
    expect(rawCookie(out, 'access_token')).toMatch(/^access_token=;.*Path=\//);
    expect(rawCookie(out, 'refresh_token')).toMatch(/^refresh_token=;.*Path=\//);

    const res = await request(app).get('/me').set('Cookie', `refresh_token=${c.refresh_token}`);
    expect(res.status).toBe(401);
  });

  test('access가 만료된 채 로그아웃해도 자동 재발급된 refresh token까지 폐기된다', async () => {
    const { app, user, store } = await setup(1);
    const c = cookiesFrom(await request(app).post('/login').send({ userId: user.id }));
    await sleep(2100);

    const out = await request(app).post('/logout').set('Cookie', cookieHeader(c));
    expect(out.status).toBe(204);
    expect(await store.countActive()).toBe(0);
    const renewed = cookiesFrom(out);
    const res = await request(app).get('/me').set('Cookie', `refresh_token=${renewed.refresh_token}`);
    expect(res.status).toBe(401);
  });

  test('로그아웃해도 이미 발급된 access token은 만료 전까지 유효하다', async () => {
    const { app, user } = await setup();
    const c = cookiesFrom(await request(app).post('/login').send({ userId: user.id }));
    await request(app).post('/logout').set('Cookie', cookieHeader(c));
    const res = await request(app).get('/me').set('Cookie', `access_token=${c.access_token}`);
    expect(res.status).toBe(200);
  });

  test('사용자가 삭제되면 로그아웃 상태로 취급하고 쿠키를 지운다', async () => {
    const { app, user, pool, cfg } = await setup();
    await pool.execute('DELETE FROM users WHERE id = ?', [user.id]);
    const res = await request(app).get('/me').set('Cookie', `access_token=${signAccessToken(user.id, cfg)}`);
    expect(res.status).toBe(401);
    expect(rawCookie(res, 'access_token')).toMatch(/^access_token=;/);
    expect(rawCookie(res, 'refresh_token')).toMatch(/^refresh_token=;/);
  });

  test('access token은 유효하지만 사용자가 삭제됐으면 그 사용자의 refresh token도 폐기한다', async () => {
    const { app, user, pool, store } = await setup();
    await request(app).post('/login').send({ userId: user.id });
    expect(await store.countActive()).toBe(1);
    await pool.execute('DELETE FROM users WHERE id = ?', [user.id]);
    const { config } = await testDeps();

    await request(app).get('/me').set('Cookie', `access_token=${signAccessToken(user.id, config)}`);
    expect(await store.countActive()).toBe(0);
  });

  test('다시 로그인하면 이전 refresh token을 폐기한다', async () => {
    const { app, user, store } = await setup();
    const first = cookiesFrom(await request(app).post('/login').send({ userId: user.id }));
    const second = cookiesFrom(
      await request(app).post('/relogin').set('Cookie', cookieHeader(first)).send({ userId: user.id }),
    );
    expect(await store.countActive()).toBe(1);
    const res = await request(app).get('/me').set('Cookie', `refresh_token=${first.refresh_token}`);
    expect(res.status).toBe(401);
    expect((await request(app).get('/me').set('Cookie', cookieHeader(second))).status).toBe(200);
  });

  test('access가 만료된 채 다시 로그인해도 회전된 refresh token까지 폐기한다', async () => {
    const { app, user, store } = await setup(1);
    const first = cookiesFrom(await request(app).post('/login').send({ userId: user.id }));
    await sleep(2100);
    await request(app).post('/relogin').set('Cookie', cookieHeader(first)).send({ userId: user.id });
    expect(await store.countActive()).toBe(1);
  });

  test('다른 기기를 로그아웃하면 다른 기기의 refresh token은 거부되고 현재 기기는 새 토큰으로 유지된다', async () => {
    const { app, user, store } = await setup();
    const phone = cookiesFrom(await request(app).post('/login').send({ userId: user.id }));
    const laptop = cookiesFrom(await request(app).post('/login').send({ userId: user.id }));

    const res = await request(app).post('/logout-others').set('Cookie', cookieHeader(laptop));
    expect(res.status).toBe(204);
    const fresh = cookiesFrom(res);
    expect(fresh.refresh_token).toBeTruthy();
    expect(fresh.refresh_token).not.toBe(laptop.refresh_token);

    expect((await request(app).get('/me').set('Cookie', `refresh_token=${phone.refresh_token}`)).status).toBe(401);
    expect((await request(app).get('/me').set('Cookie', `refresh_token=${laptop.refresh_token}`)).status).toBe(401);
    expect((await request(app).get('/me').set('Cookie', cookieHeader(fresh))).status).toBe(200);
    expect((await request(app).get('/me').set('Cookie', `refresh_token=${fresh.refresh_token}`)).status).toBe(200);
    expect(await store.countActive()).toBe(1);
  });

  test('JWT 한계: 다른 기기를 로그아웃한 뒤에도 그 기기의 access token은 만료 전까지 통과한다', async () => {
    const { app, user } = await setup();
    const phone = cookiesFrom(await request(app).post('/login').send({ userId: user.id }));
    const laptop = cookiesFrom(await request(app).post('/login').send({ userId: user.id }));

    await request(app).post('/logout-others').set('Cookie', cookieHeader(laptop));

    // refresh token은 폐기됐지만 이미 발급된 access token은 서버가 취소할 수 없다
    expect((await request(app).get('/me').set('Cookie', `refresh_token=${phone.refresh_token}`)).status).toBe(401);
    expect((await request(app).get('/me').set('Cookie', `access_token=${phone.access_token}`)).status).toBe(200);
  });

  test('access가 만료된 채 다른 기기를 로그아웃해도 현재 기기의 쿠키는 하나씩만 내려간다', async () => {
    const { app, user } = await setup(1);
    const laptop = cookiesFrom(await request(app).post('/login').send({ userId: user.id }));
    await sleep(2100);
    const res = await request(app).post('/logout-others').set('Cookie', cookieHeader(laptop));
    const list = (res.headers['set-cookie'] as unknown as string[]).filter((c) => c.startsWith('refresh_token='));
    expect(list).toHaveLength(1);
    expect((await request(app).get('/me').set('Cookie', cookieHeader(cookiesFrom(res)))).status).toBe(200);
  });
});
