import jwt from 'jsonwebtoken';
import { signAccessToken, verifyAccessToken } from '../src/auth/jwt/access-token.js';
import { testDeps } from './setup.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const base64url = (s: string) => Buffer.from(s).toString('base64url');

describe('access token', () => {
  test('서명한 토큰을 검증하면 사용자 ID가 나온다', async () => {
    const { config } = await testDeps();
    expect(verifyAccessToken(signAccessToken(42, config), config)).toEqual({ userId: 42 });
  });

  test('alg none 토큰은 거부한다', async () => {
    const { config } = await testDeps();
    const none = base64url('{"alg":"none","typ":"JWT"}') + '.' + base64url('{"sub":"1"}') + '.';
    expect(verifyAccessToken(none, config)).toBeNull();
  });

  test('다른 키로 서명한 토큰은 거부한다', async () => {
    const { config } = await testDeps();
    const forged = jwt.sign({ sub: '1' }, 'x'.repeat(32), { algorithm: 'HS256', expiresIn: 60 });
    expect(verifyAccessToken(forged, config)).toBeNull();
  });

  test('HS256이 아닌 알고리즘으로 서명한 토큰은 거부한다', async () => {
    const { config } = await testDeps();
    const hs512 = jwt.sign({ sub: '1' }, config.jwtSecret, { algorithm: 'HS512', expiresIn: 60 });
    expect(verifyAccessToken(hs512, config)).toBeNull();
  });

  test('payload를 바꾼 토큰은 거부한다', async () => {
    const { config } = await testDeps();
    const [header, , signature] = signAccessToken(1, config).split('.');
    const tampered = `${header}.${base64url('{"sub":"2"}')}.${signature}`;
    expect(verifyAccessToken(tampered, config)).toBeNull();
  });

  test('sub가 숫자 ID가 아니면 거부한다', async () => {
    const { config } = await testDeps();
    const token = jwt.sign({ sub: 'admin' }, config.jwtSecret, { algorithm: 'HS256', expiresIn: 60 });
    expect(verifyAccessToken(token, config)).toBeNull();
  });

  test('만료된 토큰은 거부한다', async () => {
    const { config } = await testDeps();
    const short = { ...config, accessTokenTtlSeconds: 1 };
    const token = signAccessToken(1, short);
    expect(verifyAccessToken(token, short)).toEqual({ userId: 1 });
    await sleep(2100); // exp는 초 단위라 여유를 둡니다
    expect(verifyAccessToken(token, short)).toBeNull();
  });

  test('쓰레기 문자열은 거부한다', async () => {
    const { config } = await testDeps();
    expect(verifyAccessToken('not-a-jwt', config)).toBeNull();
    expect(verifyAccessToken('', config)).toBeNull();
  });
});
