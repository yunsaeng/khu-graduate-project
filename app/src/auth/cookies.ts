import type { CookieOptions } from 'express';

/**
 * 인증 쿠키 공통 옵션입니다. 만료 시각은 일부러 넣지 않습니다(브라우저 세션 쿠키).
 * 만료는 서버 쪽 저장소나 토큰이 판단합니다.
 */
export function authCookieOptions(): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', path: '/' };
}
