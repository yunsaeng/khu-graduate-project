import { createSessionStore } from '../src/auth/session/store.js';
import type { SessionData, SessionStore } from '../src/auth/session/store.js';
import { testDeps } from './setup.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const data: SessionData = { userId: 7, createdAt: 1_700_000_000_000 };

describe.each(['memory', 'redis', 'mysql'] as const)('%s 저장소', (kind) => {
  let store: SessionStore;

  beforeEach(async () => {
    const { pool, redis } = await testDeps();
    store = createSessionStore(kind, { pool, redis });
  });

  test('set한 값을 get으로 읽는다', async () => {
    await store.set('a', data, 60);
    expect(await store.get('a')).toEqual(data);
  });

  test('없는 ID는 null', async () => {
    expect(await store.get('missing')).toBeNull();
  });

  test('destroy 뒤에는 null', async () => {
    await store.set('a', data, 60);
    await store.destroy('a');
    expect(await store.get('a')).toBeNull();
  });

  test('ttl이 지나면 null', async () => {
    await store.set('a', data, 1);
    await sleep(1100);
    expect(await store.get('a')).toBeNull();
  });

  test('touch는 만료를 늘린다', async () => {
    await store.set('a', data, 1);
    await sleep(600);
    await store.touch('a', 2);
    await sleep(900);
    expect(await store.get('a')).toEqual(data);
  });

  test('이미 만료된 세션은 touch로 되살아나지 않는다', async () => {
    await store.set('a', data, 1);
    await sleep(1100);
    await store.touch('a', 60);
    expect(await store.get('a')).toBeNull();
  });

  test('countActive는 만료되지 않은 세션만 센다', async () => {
    await store.set('a', data, 60);
    await store.set('b', data, 60);
    await store.set('c', data, 1);
    await sleep(1100);
    expect(await store.countActive()).toBe(2);
  });

  describe('destroyAllForUser', () => {
    test('exceptId와 다른 사용자의 세션은 남기고 나머지를 지운 뒤 지운 수를 돌려준다', async () => {
      await store.set('a', data, 60);
      await store.set('b', data, 60);
      await store.set('c', data, 60);
      await store.set('other', { ...data, userId: 8 }, 60);
      expect(await store.destroyAllForUser(7, 'b')).toBe(2);
      expect(await store.get('a')).toBeNull();
      expect(await store.get('c')).toBeNull();
      expect(await store.get('b')).toEqual(data);
      expect(await store.get('other')).toEqual({ ...data, userId: 8 });
    });

    test('exceptId가 없으면 그 사용자의 세션을 모두 지운다', async () => {
      await store.set('a', data, 60);
      await store.set('b', data, 60);
      expect(await store.destroyAllForUser(7)).toBe(2);
      expect(await store.countActive()).toBe(0);
    });

    test('destroy한 세션과 만료된 세션은 지운 수에 세지 않는다', async () => {
      await store.set('a', data, 60);
      await store.set('b', data, 60);
      await store.set('old', data, 1);
      await store.destroy('a');
      await sleep(1100);
      expect(await store.destroyAllForUser(7)).toBe(1);
    });

    test('세션이 없는 사용자는 0', async () => {
      expect(await store.destroyAllForUser(99)).toBe(0);
    });
  });
});
