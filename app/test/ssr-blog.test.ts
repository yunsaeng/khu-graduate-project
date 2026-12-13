import request from 'supertest';
import { createApp } from '../src/app.js';
import { createPost, getPost } from '../src/blog/posts.repo.js';
import { appDeps } from './setup.js';

const PASSWORD = 'password-1234';

function cookieHeader(res: request.Response): string {
  const set = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return set.map((c) => c.split(';')[0]!).filter((c) => !/=$/.test(c)).join('; ');
}

async function signup(app: ReturnType<typeof createApp>, base: string, username: string): Promise<string> {
  await request(app).post(`${base}/register`).type('form').send({ username, password: PASSWORD });
  const login = await request(app).post(`${base}/login`).type('form').send({ username, password: PASSWORD });
  return cookieHeader(login);
}

async function setup(auth: 'session' | 'jwt') {
  const deps = await appDeps();
  const app = createApp(deps);
  const base = `/ssr/${auth}`;
  const cookie = await signup(app, base, 'alice');
  return { app, base, cookie, deps };
}

const postIdOf = (res: request.Response) => Number(/\/posts\/(\d+)$/.exec(res.headers.location ?? '')![1]);

describe.each(['session', 'jwt'] as const)('SSR 블로그 (%s)', (auth) => {
  test('글 작성 → 목록 → 조회 → 댓글 → 삭제', async () => {
    const { app, base, cookie } = await setup(auth);
    const created = await request(app).post(`${base}/posts`).set('Cookie', cookie).type('form')
      .send({ title: '첫 글', body: '<p>안녕</p>' });
    expect(created.status).toBe(302);
    const id = postIdOf(created);

    const list = await request(app).get(`${base}/posts`);
    expect(list.status).toBe(200);
    expect(list.text).toContain('첫 글');
    expect(list.text).toContain('SSR');

    const view = await request(app).get(`${base}/posts/${id}`).set('Cookie', cookie);
    expect(view.status).toBe(200);
    expect(view.text).toContain('<p>안녕</p>');

    const commented = await request(app).post(`${base}/posts/${id}/comments`).set('Cookie', cookie).type('form')
      .send({ body: '첫 댓글' });
    expect(commented.status).toBe(302);
    expect(commented.headers.location).toBe(`${base}/posts/${id}`);
    expect((await request(app).get(`${base}/posts/${id}`)).text).toContain('첫 댓글');

    const del = await request(app).post(`${base}/posts/${id}/delete`).set('Cookie', cookie);
    expect(del.status).toBe(302);
    expect(del.headers.location).toBe(`${base}/posts`);
    expect((await request(app).get(`${base}/posts/${id}`)).status).toBe(404);
  });

  test('/ 는 /posts 로 보낸다', async () => {
    const { app, base } = await setup(auth);
    const res = await request(app).get(`${base}/`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${base}/posts`);
  });

  test('로그인 없이 쓰기 요청을 하면 로그인 화면으로 보낸다', async () => {
    const { app, base, deps } = await setup(auth);
    const id = await createPost(deps.pool, { authorId: 1, title: 't', bodyHtml: 'b' });
    const attempts = [
      request(app).get(`${base}/posts/new`),
      request(app).post(`${base}/posts`).type('form').send({ title: 'x', body: 'y' }),
      request(app).post(`${base}/posts/${id}/comments`).type('form').send({ body: 'x' }),
      request(app).post(`${base}/posts/${id}/delete`),
      request(app).get(`${base}/password`),
      request(app).post(`${base}/password`).type('form').send({ password: 'new-password-1' }),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe(`${base}/login`);
    }
    expect(await getPost(deps.pool, id)).not.toBeNull();
  });

  test('본문의 <script>는 출력되지 않고 <b>는 출력된다', async () => {
    const { app, base, cookie } = await setup(auth);
    const created = await request(app).post(`${base}/posts`).set('Cookie', cookie).type('form')
      .send({ title: 't', body: '<script>alert(1)</script><b>굵게</b><img src=x onerror=alert(2)>' });
    const view = await request(app).get(`${base}/posts/${postIdOf(created)}`);
    expect(view.text).not.toContain('<script');
    expect(view.text).not.toContain('onerror');
    expect(view.text).toContain('<b>굵게</b>');
  });

  test('저장은 원문 그대로 하고 출력할 때 정화한다', async () => {
    const { app, base, cookie, deps } = await setup(auth);
    const created = await request(app).post(`${base}/posts`).set('Cookie', cookie).type('form')
      .send({ title: 't', body: '<script>x</script>' });
    expect((await getPost(deps.pool, postIdOf(created)))?.bodyHtml).toBe('<script>x</script>');
  });

  test('제목과 댓글의 <script>는 이스케이프되어 출력된다', async () => {
    const { app, base, cookie } = await setup(auth);
    const created = await request(app).post(`${base}/posts`).set('Cookie', cookie).type('form')
      .send({ title: '<script>t</script>', body: 'b' });
    const id = postIdOf(created);
    await request(app).post(`${base}/posts/${id}/comments`).set('Cookie', cookie).type('form')
      .send({ body: '<script>alert(1)</script>' });
    const view = await request(app).get(`${base}/posts/${id}`);
    expect(view.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(view.text).toContain('&lt;script&gt;t&lt;/script&gt;');
    expect(view.text).not.toContain('<script');
    const list = await request(app).get(`${base}/posts`);
    expect(list.text).not.toContain('<script');
  });

  test('검색어는 이스케이프되어 결과 화면에 나온다', async () => {
    const { app, base, cookie } = await setup(auth);
    await request(app).post(`${base}/posts`).set('Cookie', cookie).type('form').send({ title: '찾을 글', body: 'b' });
    const res = await request(app).get(`${base}/search`).query({ q: '<script>alert(1)</script>' });
    expect(res.status).toBe(200);
    expect(res.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(res.text).not.toContain('<script');
    const hit = await request(app).get(`${base}/search`).query({ q: '찾을' });
    expect(hit.text).toContain('찾을 글');
  });

  test('빈 검색어는 오류 없이 빈 결과', async () => {
    const { app, base, cookie } = await setup(auth);
    await request(app).post(`${base}/posts`).set('Cookie', cookie).type('form').send({ title: '글', body: 'b' });
    for (const q of ['', '   ']) {
      const res = await request(app).get(`${base}/search`).query({ q });
      expect(res.status).toBe(200);
      expect(res.text).not.toContain('글</a>');
    }
    expect((await request(app).get(`${base}/search`)).status).toBe(200);
  });

  test('/posts/abc와 /posts/999999는 404 화면', async () => {
    const { app, base } = await setup(auth);
    for (const id of ['abc', '999999', '1.5']) {
      const res = await request(app).get(`${base}/posts/${id}`);
      expect(res.status).toBe(404);
      expect(res.text).toContain('SSR');
    }
  });

  test('남의 글 삭제 요청은 403이고 글이 남아 있다', async () => {
    const { app, base, cookie, deps } = await setup(auth);
    const created = await request(app).post(`${base}/posts`).set('Cookie', cookie).type('form').send({ title: 't', body: 'b' });
    const id = postIdOf(created);
    const bob = await signup(app, base, 'bobby');
    const res = await request(app).post(`${base}/posts/${id}/delete`).set('Cookie', bob);
    expect(res.status).toBe(403);
    expect(await getPost(deps.pool, id)).not.toBeNull();
  });

  test('제목이나 본문이 비었거나 제목이 200자를 넘으면 400으로 폼을 다시 보여준다', async () => {
    const { app, base, cookie } = await setup(auth);
    for (const body of [{ title: '', body: 'b' }, { title: 't', body: '' }, { title: 'x'.repeat(201), body: 'b' }]) {
      const res = await request(app).post(`${base}/posts`).set('Cookie', cookie).type('form').send(body);
      expect(res.status).toBe(400);
      expect(res.text).toContain('<form');
    }
    expect(await request(app).post(`${base}/posts`).set('Cookie', cookie).type('form').send({ title: 'x'.repeat(200), body: 'b' }))
      .toMatchObject({ status: 302 });
  });

  test('댓글이 비었거나 1000자를 넘으면 400', async () => {
    const { app, base, cookie } = await setup(auth);
    const id = postIdOf(await request(app).post(`${base}/posts`).set('Cookie', cookie).type('form').send({ title: 't', body: 'b' }));
    for (const body of ['', 'x'.repeat(1001)]) {
      const res = await request(app).post(`${base}/posts/${id}/comments`).set('Cookie', cookie).type('form').send({ body });
      expect(res.status).toBe(400);
    }
    const ok = await request(app).post(`${base}/posts/${id}/comments`).set('Cookie', cookie).type('form').send({ body: 'x'.repeat(1000) });
    expect(ok.status).toBe(302);
  });

  test('없는 글에 댓글을 달면 404', async () => {
    const { app, base, cookie } = await setup(auth);
    const res = await request(app).post(`${base}/posts/999999/comments`).set('Cookie', cookie).type('form').send({ body: 'x' });
    expect(res.status).toBe(404);
  });

  test('비밀번호 변경 뒤 새 비밀번호로만 로그인된다', async () => {
    const { app, base, cookie } = await setup(auth);
    const res = await request(app).post(`${base}/password`).set('Cookie', cookie).type('form').send({ password: 'new-password-5678' });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${base}/posts`);
    // 변경 뒤에도 로그인 상태가 유지된다
    expect((await request(app).get(`${base}/posts/new`).set('Cookie', cookie)).status).toBe(200);
    const oldLogin = await request(app).post(`${base}/login`).type('form').send({ username: 'alice', password: PASSWORD });
    expect(oldLogin.status).toBe(401);
    const newLogin = await request(app).post(`${base}/login`).type('form').send({ username: 'alice', password: 'new-password-5678' });
    expect(newLogin.status).toBe(302);
  });

  test('비밀번호를 바꾸면 다른 기기(다른 쿠키 jar)는 로그아웃되고 현재 기기는 유지된다', async () => {
    const { app, base, cookie } = await setup(auth);
    const other = cookieHeader(await request(app).post(`${base}/login`).type('form').send({ username: 'alice', password: PASSWORD }));
    expect((await request(app).get(`${base}/posts/new`).set('Cookie', other)).status).toBe(200);

    const res = await request(app).post(`${base}/password`).set('Cookie', cookie).type('form').send({ password: 'new-password-5678' });
    expect(res.status).toBe(302);

    const current = cookieHeader(res) || cookie;
    expect((await request(app).get(`${base}/posts/new`).set('Cookie', current)).status).toBe(200);
    // JWT는 access token이 남아 있어 refresh token만 보낸다
    const otherCheck = auth === 'jwt' ? other.split('; ').filter((c) => c.startsWith('refresh_token=')).join('; ') : other;
    expect((await request(app).get(`${base}/posts/new`).set('Cookie', otherCheck)).status).toBe(302);
  });

  test('비밀번호 변경이 검증에 실패하면 다른 기기는 로그아웃되지 않는다', async () => {
    const { app, base, cookie } = await setup(auth);
    const other = cookieHeader(await request(app).post(`${base}/login`).type('form').send({ username: 'alice', password: PASSWORD }));
    const res = await request(app).post(`${base}/password`).set('Cookie', cookie).type('form').send({ password: 'short' });
    expect(res.status).toBe(400);
    expect((await request(app).get(`${base}/posts/new`).set('Cookie', other)).status).toBe(200);
  });

  test('너무 짧은 새 비밀번호는 400으로 폼을 다시 보여준다', async () => {
    const { app, base, cookie } = await setup(auth);
    const res = await request(app).post(`${base}/password`).set('Cookie', cookie).type('form').send({ password: 'short' });
    expect(res.status).toBe(400);
    expect(res.text).toContain('비밀번호');
    const still = await request(app).post(`${base}/login`).type('form').send({ username: 'alice', password: PASSWORD });
    expect(still.status).toBe(302);
  });

  test('모든 블로그 화면에 인라인 스크립트와 on* 속성이 없고 editor.js만 불러온다', async () => {
    const { app, base, cookie } = await setup(auth);
    const id = postIdOf(await request(app).post(`${base}/posts`).set('Cookie', cookie).type('form').send({ title: 't', body: 'b' }));
    for (const path of ['/posts', '/posts/new', `/posts/${id}`, '/search?q=t', '/password']) {
      const res = await request(app).get(`${base}${path}`).set('Cookie', cookie);
      expect(res.status).toBe(200);
      expect(res.text).not.toMatch(/\son[a-z]+=/i);
      const inline = [...res.text.matchAll(/<script\b[^>]*>/gi)].filter((m) => !/\ssrc="\/static\/editor\.js"/.test(m[0]));
      expect(inline).toEqual([]);
    }
    const form = await request(app).get(`${base}/posts/new`).set('Cookie', cookie);
    expect(form.text).toContain('src="/static/editor.js"');
  });
});

test('/static/editor.js 를 내려준다', async () => {
  const app = createApp(await appDeps());
  const res = await request(app).get('/static/editor.js');
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toMatch(/javascript/);
});
