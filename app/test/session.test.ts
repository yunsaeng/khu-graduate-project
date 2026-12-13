import cookieParser from 'cookie-parser';
import express from 'express';
import request from 'supertest';
import { createSessionStore } from '../src/auth/session/store.js';
import { createSessionAuth } from '../src/auth/session/session.js';
import { createUser, findUserById } from '../src/users/users.repo.js';
import { testDeps } from './setup.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const SID = /sid=([0-9a-f]{64})/;

function sidFrom(res: request.Response): string {
  const setCookie = (res.headers['set-cookie'] as unknown as string[] | undefined)?.find((c) => c.startsWith('sid='));
  return setCookie?.match(SID)?.[1] ?? '';
}

describe.each(['memory', 'redis', 'mysql'] as const)('세션 인증 (%s 저장소)', (kind) => {
  async function setup(idleSeconds?: number) {
    const { pool, redis, config } = await testDeps();
    const cfg = { ...config, sessionStore: kind, sessionIdleSeconds: idleSeconds ?? config.sessionIdleSeconds };
    const store = createSessionStore(kind, { pool, redis });
    const auth = createSessionAuth(store, cfg, pool);
    const user = await createUser(pool, { username: 'alice', password: 'password-1234' });

    const app = express();
    app.use(cookieParser());
    app.use(express.json());
    app.post('/login', async (req, res) => {
      const found = await findUserById(pool, req.body.userId);
      await auth.login(req, res, found!);
      res.sendStatus(204);
    });
    app.post('/logout', async (req, res) => {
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
    return { app, user, pool, store };
  }

  test('로그인하면 보호된 경로에 접근할 수 있다', async () => {
    const { app, user } = await setup();
    const login = await request(app).post('/login').send({ userId: user.id });
    const res = await request(app).get('/me').set('Cookie', `sid=${sidFrom(login)}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: user.id, username: 'alice' });
  });

  test('쿠키가 없거나 모르는 sid는 거부된다', async () => {
    const { app } = await setup();
    expect((await request(app).get('/me')).status).toBe(401);
    expect((await request(app).get('/me').set('Cookie', `sid=${'0'.repeat(64)}`)).status).toBe(401);
    expect((await request(app).get('/me').set('Cookie', 'sid=not-a-session-id')).status).toBe(401);
  });

  test('로그인 전 sid와 로그인 후 sid가 다르고, 로그인 전 sid는 거부된다', async () => {
    const { app, user, store } = await setup();
    const first = sidFrom(await request(app).post('/login').send({ userId: user.id }));

    const second = sidFrom(
      await request(app).post('/login').set('Cookie', `sid=${first}`).send({ userId: user.id }),
    );

    expect(second).toMatch(/^[0-9a-f]{64}$/);
    expect(second).not.toBe(first);
    expect(await store.get(first)).toBeNull();
    expect((await request(app).get('/me').set('Cookie', `sid=${first}`)).status).toBe(401);
    expect((await request(app).get('/me').set('Cookie', `sid=${second}`)).status).toBe(200);
  });

  test('공격자가 정한 sid로는 세션이 만들어지지 않는다', async () => {
    const { app, user, store } = await setup();
    const planted = 'a'.repeat(64);
    const sid = sidFrom(await request(app).post('/login').set('Cookie', `sid=${planted}`).send({ userId: user.id }));
    expect(sid).not.toBe(planted);
    expect(await store.get(planted)).toBeNull();
  });

  test('로그아웃하면 같은 sid로 보호된 경로가 거부된다', async () => {
    const { app, user } = await setup();
    const sid = sidFrom(await request(app).post('/login').send({ userId: user.id }));

    const logout = await request(app).post('/logout').set('Cookie', `sid=${sid}`);

    expect(logout.headers['set-cookie']?.[0]).toMatch(/^sid=;.*Path=\//);
    expect((await request(app).get('/me').set('Cookie', `sid=${sid}`)).status).toBe(401);
  });

  test('sid 쿠키는 HttpOnly와 SameSite=Lax를 가지고 만료 시각은 없다', async () => {
    const { app, user } = await setup();
    const res = await request(app).post('/login').send({ userId: user.id });
    const setCookie = res.headers['set-cookie']![0]!;
    expect(setCookie).toMatch(/sid=[0-9a-f]{64}; .*HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Path=\//);
    expect(setCookie).not.toMatch(/Max-Age|Expires/i);
  });

  test('사용자가 삭제되면 로그아웃 상태로 취급하고 세션을 지운다', async () => {
    const { app, user, pool, store } = await setup();
    const sid = sidFrom(await request(app).post('/login').send({ userId: user.id }));
    await pool.execute('DELETE FROM users WHERE id = ?', [user.id]);

    expect((await request(app).get('/me').set('Cookie', `sid=${sid}`)).status).toBe(401);
    expect(await store.get(sid)).toBeNull();
  });

  test('요청할 때마다 유휴 만료 시간이 연장된다', async () => {
    const { app, user } = await setup(2);
    const sid = sidFrom(await request(app).post('/login').send({ userId: user.id }));
    const cookie = `sid=${sid}`;

    await sleep(1200);
    expect((await request(app).get('/me').set('Cookie', cookie)).status).toBe(200);
    await sleep(1200);
    expect((await request(app).get('/me').set('Cookie', cookie)).status).toBe(200);
    await sleep(2200);
    expect((await request(app).get('/me').set('Cookie', cookie)).status).toBe(401);
  });

  test('다른 기기를 로그아웃해도 현재 기기와 다른 사용자의 세션은 유지된다', async () => {
    const { app, user, pool } = await setup();
    const bob = await createUser(pool, { username: 'bob', password: 'password-1234' });
    const phone = sidFrom(await request(app).post('/login').send({ userId: user.id }));
    const laptop = sidFrom(await request(app).post('/login').send({ userId: user.id }));
    const bobSid = sidFrom(await request(app).post('/login').send({ userId: bob.id }));

    expect((await request(app).post('/logout-others').set('Cookie', `sid=${laptop}`)).status).toBe(204);

    expect((await request(app).get('/me').set('Cookie', `sid=${phone}`)).status).toBe(401);
    expect((await request(app).get('/me').set('Cookie', `sid=${laptop}`)).status).toBe(200);
    expect((await request(app).get('/me').set('Cookie', `sid=${bobSid}`)).status).toBe(200);
  });
});
