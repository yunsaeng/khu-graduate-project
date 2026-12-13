import { createHash } from 'node:crypto';
import { RefreshStore } from '../src/auth/jwt/refresh-store.js';
import { testDeps } from './setup.js';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

async function setup(ttlSeconds = 100) {
  const { redis } = await testDeps();
  return { redis, store: new RefreshStore(redis, ttlSeconds) };
}

describe('RefreshStore', () => {
  test('issue는 64자리 hex 토큰을 주고 Redis에는 해시 키로 저장한다', async () => {
    const { store, redis } = await setup();
    const token = await store.issue(7);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse((await redis.get(`rt:${sha256(token)}`))!)).toEqual({ userId: 7, used: false });
    expect(await redis.ttl(`rt:${sha256(token)}`)).toBeGreaterThan(90);
    expect(await redis.sMembers('rt:user:7')).toEqual([sha256(token)]);
  });

  test('Redis에 토큰 원문이 없다', async () => {
    const { store, redis } = await setup();
    const token = await store.issue(1);
    const r = await store.rotate(token);
    if (!r.ok) throw new Error('rotate 실패');
    for (const key of await redis.keys('*')) {
      expect(key).not.toContain(token);
      expect(key).not.toContain(r.token);
      const type = await redis.type(key);
      const value = type === 'set' ? (await redis.sMembers(key)).join() : ((await redis.get(key)) ?? '');
      expect(value).not.toContain(token);
      expect(value).not.toContain(r.token);
    }
  });

  test('모르는 토큰은 unknown이다', async () => {
    const { store } = await setup();
    expect(await store.rotate('f'.repeat(64))).toEqual({ ok: false, reason: 'unknown' });
  });

  test('rotate는 새 토큰을 주고 이전 토큰은 used로 남는다', async () => {
    const { store, redis } = await setup();
    const t1 = await store.issue(1);
    const r = await store.rotate(t1);
    expect(r.ok && r.userId).toBe(1);
    expect(r.ok && r.token).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse((await redis.get(`rt:${sha256(t1)}`))!)).toEqual({ userId: 1, used: true });
    expect(await redis.ttl(`rt:${sha256(t1)}`)).toBeGreaterThan(0); // 만료 유지
  });

  test('rotate는 새 토큰을 주고, 이전 토큰을 다시 쓰면 reused이며 그 사용자의 모든 토큰이 폐기된다', async () => {
    const { store } = await setup();
    const t1 = await store.issue(1);
    const other = await store.issue(1); // 같은 사용자의 다른 기기
    const r1 = await store.rotate(t1);
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(await store.rotate(t1)).toEqual({ ok: false, reason: 'reused' });
    expect((await store.rotate(r1.token)).ok).toBe(false);
    expect((await store.rotate(other)).ok).toBe(false);
  });

  test('재사용 탐지는 다른 사용자의 토큰을 건드리지 않는다', async () => {
    const { store } = await setup();
    const mine = await store.issue(1);
    const theirs = await store.issue(2);
    await store.rotate(mine);
    await store.rotate(mine);
    expect((await store.rotate(theirs)).ok).toBe(true);
  });

  test('같은 토큰을 동시에 20번 rotate해도 성공은 1번이다', async () => {
    const { store } = await setup();
    const t = await store.issue(1);
    const results = await Promise.all(Array.from({ length: 20 }, () => store.rotate(t)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  test('revoke한 토큰은 unknown이다', async () => {
    const { store, redis } = await setup();
    const t = await store.issue(1);
    await store.revoke(t);
    expect(await store.rotate(t)).toEqual({ ok: false, reason: 'unknown' });
    expect(await redis.sMembers('rt:user:1')).toEqual([]);
  });

  test('revokeAll은 그 사용자의 토큰과 집합을 모두 지운다', async () => {
    const { store, redis } = await setup();
    await store.issue(1);
    await store.issue(1);
    await store.issue(2);
    await store.revokeAll(1);
    expect(await redis.exists('rt:user:1')).toBe(0);
    expect(await store.countActive()).toBe(1);
  });

  test('countActive는 사용한 토큰을 세지 않는다', async () => {
    const { store } = await setup();
    const t = await store.issue(1);
    await store.issue(2);
    expect(await store.countActive()).toBe(2);
    await store.rotate(t); // t는 used, 새 토큰이 생겨 활성은 여전히 2
    expect(await store.countActive()).toBe(2);
  });

  test('issue는 이미 만료된 토큰의 해시를 사용자 집합에서 지운다', async () => {
    const { store, redis } = await setup();
    const alive = await store.issue(1);
    await redis.sAdd('rt:user:1', 'dead'.repeat(16)); // rt:<hash> 키는 이미 만료된 것으로 간주
    const fresh = await store.issue(1);
    expect((await redis.sMembers('rt:user:1')).sort()).toEqual([sha256(alive), sha256(fresh)].sort());
  });

  test('issue는 사용했지만 아직 만료되지 않은 토큰의 해시는 집합에 남긴다', async () => {
    const { store, redis } = await setup();
    const t = await store.issue(1);
    await store.rotate(t);
    expect(await redis.sMembers('rt:user:1')).toContain(sha256(t));
  });

  test('토큰은 refresh 수명이 지나면 사라진다', async () => {
    const { store } = await setup(1);
    const t = await store.issue(1);
    await new Promise((r) => setTimeout(r, 1200));
    expect(await store.rotate(t)).toEqual({ ok: false, reason: 'unknown' });
    expect(await store.countActive()).toBe(0);
  });
});
