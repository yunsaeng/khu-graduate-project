import request from 'supertest';
import { createApp } from '../src/app.js';
import { createUser } from '../src/users/users.repo.js';
import { appDeps } from './setup.js';

async function makeApp() {
  return createApp(await appDeps());
}

function cookiesOf(res: request.Response): string[] {
  return ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []).map((c) => c.split(';')[0]!);
}
const cookieHeader = (res: request.Response) => cookiesOf(res).filter((c) => !/=$/.test(c)).join('; ');

describe.each(['session', 'jwt'] as const)('SSR 인증 (%s)', (auth) => {
  const base = `/ssr/${auth}`;

  test('회원가입 → 로그인 → 보호된 경로 → 로그아웃 → 거부', async () => {
    const app = await makeApp();
    const reg = await request(app).post(`${base}/register`).type('form').send({ username: 'alice', password: 'password-1234' });
    expect(reg.status).toBe(302);
    expect(reg.headers.location).toBe(`${base}/login`);

    const login = await request(app).post(`${base}/login`).type('form').send({ username: 'alice', password: 'password-1234' });
    expect(login.status).toBe(302);
    expect(login.headers.location).toBe(`${base}/posts`);
    const cookie = cookieHeader(login);
    expect(cookie).not.toBe('');

    const guarded = await request(app).get(`${base}/posts/new`).set('Cookie', cookie);
    expect(guarded.status).toBe(200);
    expect(guarded.text).toContain('alice');

    const out = await request(app).post(`${base}/logout`).set('Cookie', cookie);
    expect(out.status).toBe(302);
    expect(out.headers.location).toBe(`${base}/login`);

    // JWT의 access token은 만료 전까지 유효하므로, 폐기된 refresh token만 들고 있는 요청으로 확인합니다
    const replay = auth === 'jwt' ? cookie.split('; ').filter((c) => c.startsWith('refresh_token=')).join('') : cookie;
    const after = await request(app).get(`${base}/posts/new`).set('Cookie', replay);
    expect(after.status).toBe(302);
    expect(after.headers.location).toBe(`${base}/login`);
  });

  test('중복 아이디로 가입하면 200과 "이미 있는 아이디" 메시지', async () => {
    const app = await makeApp();
    const body = { username: 'alice', password: 'password-1234' };
    await request(app).post(`${base}/register`).type('form').send(body);
    const res = await request(app).post(`${base}/register`).type('form').send(body);
    expect(res.status).toBe(200);
    expect(res.text).toContain('이미 있는 아이디');
  });

  test('잘못된 입력으로 가입하면 400과 검증 메시지', async () => {
    const app = await makeApp();
    const res = await request(app).post(`${base}/register`).type('form').send({ username: 'a', password: 'short' });
    expect(res.status).toBe(400);
    expect(res.text).toContain('아이디는');
  });

  test('아이디가 없을 때와 비밀번호가 틀릴 때 같은 메시지', async () => {
    const { pool } = await appDeps();
    await createUser(pool, { username: 'alice', password: 'password-1234' });
    const app = await makeApp();
    const a = await request(app).post(`${base}/login`).type('form').send({ username: 'nobody', password: 'password-1234' });
    const b = await request(app).post(`${base}/login`).type('form').send({ username: 'alice', password: 'wrong-password' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    // 입력란에 되돌려 쓰는 아이디만 다르고 메시지는 같아야 합니다
    expect(a.text.replace('nobody', 'alice')).toBe(b.text);
    expect(a.text).toContain('아이디 또는 비밀번호가 올바르지 않습니다');
  });

  test('5번 틀린 뒤에는 맞는 비밀번호도 429', async () => {
    const { pool } = await appDeps();
    await createUser(pool, { username: 'alice', password: 'password-1234' });
    const app = await makeApp();
    for (let i = 0; i < 5; i++) {
      await request(app).post(`${base}/login`).type('form').send({ username: 'alice', password: 'wrong-password' });
    }
    const res = await request(app).post(`${base}/login`).type('form').send({ username: 'alice', password: 'password-1234' });
    expect(res.status).toBe(429);
    expect(res.text).toContain('잠시 후 다시 시도');
    expect(cookiesOf(res)).toEqual([]);
  });

  test('로그인에 성공하면 실패 횟수가 초기화된다', async () => {
    const { pool } = await appDeps();
    await createUser(pool, { username: 'alice', password: 'password-1234' });
    const app = await makeApp();
    for (let i = 0; i < 4; i++) {
      await request(app).post(`${base}/login`).type('form').send({ username: 'alice', password: 'wrong-password' });
    }
    await request(app).post(`${base}/login`).type('form').send({ username: 'alice', password: 'password-1234' });
    const res = await request(app).post(`${base}/login`).type('form').send({ username: 'alice', password: 'wrong-password' });
    expect(res.status).toBe(401);
  });

  test('GET /logout은 로그아웃하지 않는다', async () => {
    const app = await makeApp();
    const res = await request(app).get(`${base}/logout`);
    expect([404, 405]).toContain(res.status);
  });

  test('모든 SSR 화면에 "SSR"과 인증 방식이 표시된다', async () => {
    const app = await makeApp();
    for (const path of ['/login', '/register']) {
      const res = await request(app).get(`${base}${path}`);
      expect(res.status).toBe(200);
      expect(res.text).toContain('SSR');
      expect(res.text).toContain(auth);
    }
    const missing = await request(app).get(`${base}/nope`);
    expect(missing.status).toBe(404);
    expect(missing.text).toContain('SSR');
  });

  test('화면에 인라인 스크립트와 on* 속성이 없다', async () => {
    const app = await makeApp();
    const res = await request(app).get(`${base}/login`);
    expect(res.text).not.toMatch(/<script/i);
    expect(res.text).not.toMatch(/\son[a-z]+=/i);
  });
});

test('세션 쿠키만 있는 상태로 /ssr/jwt/posts/new에 가면 /ssr/jwt/login으로 간다', async () => {
  const app = await makeApp();
  const login = await request(app).post('/ssr/session/login').type('form');
  expect(login.status).toBe(401);
  await request(app).post('/ssr/session/register').type('form').send({ username: 'alice', password: 'password-1234' });
  const ok = await request(app).post('/ssr/session/login').type('form').send({ username: 'alice', password: 'password-1234' });
  const cookie = cookieHeader(ok);
  expect(cookie).toMatch(/^sid=/);
  const res = await request(app).get('/ssr/jwt/posts/new').set('Cookie', cookie);
  expect(res.status).toBe(302);
  expect(res.headers.location).toBe('/ssr/jwt/login');
});

test('JWT 쿠키만 있는 상태로 /ssr/session/posts/new에 가면 /ssr/session/login으로 간다', async () => {
  const app = await makeApp();
  await request(app).post('/ssr/jwt/register').type('form').send({ username: 'alice', password: 'password-1234' });
  const ok = await request(app).post('/ssr/jwt/login').type('form').send({ username: 'alice', password: 'password-1234' });
  const cookie = cookieHeader(ok);
  expect(cookie).toMatch(/access_token=/);
  const res = await request(app).get('/ssr/session/posts/new').set('Cookie', cookie);
  expect(res.status).toBe(302);
  expect(res.headers.location).toBe('/ssr/session/login');
});

test('알 수 없는 인증 방식과 경로는 404 error 화면', async () => {
  const app = await makeApp();
  for (const path of ['/nothing', '/ssr/other/login']) {
    const res = await request(app).get(path);
    expect(res.status).toBe(404);
    expect(res.text).toContain('SSR');
  }
});

test('처리되지 않은 오류는 스택 없이 500 error 화면', async () => {
  const deps = await appDeps();
  const app = createApp({ ...deps, loginLimiter: { isLocked: async () => { throw new Error('boom-secret'); } } as never });
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const res = await request(app).post('/ssr/session/login').type('form').send({ username: 'alice', password: 'x' });
  expect(logged).toHaveBeenCalledTimes(1);
  logged.mockRestore();
  expect(res.status).toBe(500);
  expect(res.text).not.toContain('boom-secret');
  expect(res.text).not.toContain('at ');
});
