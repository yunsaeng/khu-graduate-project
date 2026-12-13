import { LoginLimiter } from '../src/auth/login-limiter.js';
import { testDeps } from './setup.js';

async function setup(lockSeconds?: number) {
  const { redis, config } = await testDeps();
  const limiter = new LoginLimiter(redis, {
    ...config,
    loginMaxFailures: 5,
    loginLockSeconds: lockSeconds ?? config.loginLockSeconds,
  });
  return { redis, limiter };
}

describe('LoginLimiter', () => {
  test('5번 실패하면 잠긴다', async () => {
    const { limiter } = await setup();
    for (let i = 0; i < 4; i++) await limiter.recordFailure('alice');
    expect(await limiter.isLocked('alice')).toBe(false);
    await limiter.recordFailure('alice');
    expect(await limiter.isLocked('alice')).toBe(true);
  });

  test('4번 실패하고 reset하면 잠기지 않는다', async () => {
    const { limiter } = await setup();
    for (let i = 0; i < 4; i++) await limiter.recordFailure('alice');
    await limiter.reset('alice');
    await limiter.recordFailure('alice');
    expect(await limiter.isLocked('alice')).toBe(false);
  });

  test('잠금은 loginLockSeconds 뒤에 풀린다', async () => {
    const { limiter } = await setup(1);
    for (let i = 0; i < 5; i++) await limiter.recordFailure('alice');
    expect(await limiter.isLocked('alice')).toBe(true);
    await new Promise((r) => setTimeout(r, 1200));
    expect(await limiter.isLocked('alice')).toBe(false);
  });

  test('다른 사용자는 영향을 받지 않는다', async () => {
    const { limiter } = await setup();
    for (let i = 0; i < 5; i++) await limiter.recordFailure('alice');
    expect(await limiter.isLocked('bob')).toBe(false);
  });

  test('대소문자가 달라도 같은 카운터를 쓴다', async () => {
    const { limiter, redis } = await setup();
    await limiter.recordFailure('Alice');
    await limiter.recordFailure('ALICE');
    for (let i = 0; i < 3; i++) await limiter.recordFailure('alice');
    expect(await limiter.isLocked('aLiCe')).toBe(true);
    expect(await redis.keys('login-fail:*')).toEqual(['login-fail:alice']);
  });

  test('첫 실패에 만료 시간이 함께 설정되고 이후 실패가 늘리지 않는다', async () => {
    const { limiter, redis } = await setup(100);
    await limiter.recordFailure('alice');
    expect(await redis.ttl('login-fail:alice')).toBeGreaterThan(90);
    await redis.expire('login-fail:alice', 50);
    await limiter.recordFailure('alice');
    expect(await redis.ttl('login-fail:alice')).toBeLessThanOrEqual(50);
  });
});
