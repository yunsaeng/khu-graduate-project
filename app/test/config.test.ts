import { loadConfig } from '../src/config.js';

const base = { MYSQL_URL: 'mysql://u:p@localhost:3306/lab', REDIS_URL: 'redis://localhost:6379', JWT_SECRET: 'x'.repeat(32) };

test('기본값을 채운다', () => {
  const c = loadConfig(base);
  expect(c.port).toBe(3000);
  expect(c.sessionStore).toBe('redis');
  expect(c.accessTokenTtlSeconds).toBe(900);
  expect(c.loginMaxFailures).toBe(5);
});
test('JWT_SECRET이 32자 미만이면 거부한다', () => {
  expect(() => loadConfig({ ...base, JWT_SECRET: 'short' })).toThrow();
});
test('SESSION_STORE는 memory|redis|mysql만 허용한다', () => {
  expect(() => loadConfig({ ...base, SESSION_STORE: 'file' })).toThrow();
});
