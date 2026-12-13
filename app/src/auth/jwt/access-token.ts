import jwt from 'jsonwebtoken';
import type { Config } from '../../config.js';

const ALGORITHM = 'HS256';

export function signAccessToken(userId: number, config: Config): string {
  return jwt.sign({ sub: String(userId) }, config.jwtSecret, {
    algorithm: ALGORITHM,
    expiresIn: config.accessTokenTtlSeconds,
  });
}

/**
 * 서명과 만료를 검증하고 사용자 ID를 돌려줍니다. 실패하면 이유를 구분하지 않고 null입니다.
 * 알고리즘을 HS256으로 고정해 `alg: none`이나 다른 알고리즘으로 바꾼 토큰을 막습니다.
 */
export function verifyAccessToken(token: string, config: Config): { userId: number } | null {
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: [ALGORITHM] });
    if (typeof payload === 'string' || typeof payload.sub !== 'string' || !/^\d+$/.test(payload.sub)) return null;
    return { userId: Number(payload.sub) };
  } catch {
    return null;
  }
}
