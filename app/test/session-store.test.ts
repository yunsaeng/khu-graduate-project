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
});
