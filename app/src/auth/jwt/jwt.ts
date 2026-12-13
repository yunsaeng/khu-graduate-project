import type mysql from 'mysql2/promise';
import type { Request, Response } from 'express';
import type { Config } from '../../config.js';
import { findUserById, type User } from '../../users/users.repo.js';
import type { AuthMethod } from '../auth-method.js';
import { authCookieOptions } from '../cookies.js';
import { signAccessToken, verifyAccessToken } from './access-token.js';
import type { RefreshStore } from './refresh-store.js';

const ACCESS_COOKIE = 'access_token';
const REFRESH_COOKIE = 'refresh_token';
const REFRESH_FORMAT = /^[0-9a-f]{64}$/;

/** authenticate가 이번 요청에서 새로 발급한 refresh token입니다. 같은 요청의 logout이 이것도 폐기해야 합니다. */
const rotatedTokens = new WeakMap<Response, string>();

function readCookie(req: Request, name: string): string | null {
  const value: unknown = req.cookies?.[name];
  return typeof value === 'string' && value !== '' ? value : null;
}

function readRefreshToken(req: Request): string | null {
  const token = readCookie(req, REFRESH_COOKIE);
  return token !== null && REFRESH_FORMAT.test(token) ? token : null;
}

function clearCookies(res: Response): void {
  res.clearCookie(ACCESS_COOKIE, authCookieOptions());
  res.clearCookie(REFRESH_COOKIE, authCookieOptions());
}

export function createJwtAuth(refreshStore: RefreshStore, config: Config, pool: mysql.Pool): AuthMethod {
  /** 두 쿠키 모두 토큰 수명만큼 유지합니다. refresh 쿠키는 브라우저를 다시 켜도 남아 있어야 합니다. */
  function setCookies(res: Response, userId: number, refreshToken: string): void {
    // 같은 응답에서 authenticate가 이미 쿠키를 내려보냈다면 중복 Set-Cookie 없이 새 값으로 바꿉니다
    const previous = res.getHeader('Set-Cookie');
    if (previous) {
      const kept = [previous].flat().map(String).filter((c) => !c.startsWith(`${ACCESS_COOKIE}=`) && !c.startsWith(`${REFRESH_COOKIE}=`));
      res.removeHeader('Set-Cookie');
      if (kept.length > 0) res.setHeader('Set-Cookie', kept);
    }
    res.cookie(ACCESS_COOKIE, signAccessToken(userId, config), {
      ...authCookieOptions(),
      maxAge: config.accessTokenTtlSeconds * 1000,
    });
    res.cookie(REFRESH_COOKIE, refreshToken, {
      ...authCookieOptions(),
      maxAge: config.refreshTokenTtlSeconds * 1000,
    });
  }

  /** 사용자가 지워졌으면 null을 돌려주고 쿠키를 정리합니다. */
  async function loadUser(res: Response, userId: number): Promise<User | null> {
    const user = await findUserById(pool, userId);
    if (!user) clearCookies(res);
    return user;
  }

  async function revokeCurrent(req: Request, res: Response): Promise<void> {
    const refreshToken = readRefreshToken(req);
    if (refreshToken) await refreshStore.revoke(refreshToken);
    const rotated = rotatedTokens.get(res);
    if (rotated) await refreshStore.revoke(rotated);
  }

  return {
    async login(req, res, user) {
      // 이미 로그인한 쿠키가 있으면 그 refresh token(과 이번 요청에서 회전된 것)을 폐기하고 새로 발급합니다
      await revokeCurrent(req, res);
      setCookies(res, user.id, await refreshStore.issue(user.id));
    },

    async logout(req, res) {
      await revokeCurrent(req, res);
      // access token은 서버에서 취소할 수 없어 만료 전까지 유효합니다
      clearCookies(res);
    },

    async logoutOtherDevices(_req, res, user) {
      // 모든 refresh token(이번 요청에서 회전된 것 포함)을 폐기하고 현재 기기에만 새로 발급합니다.
      // 다른 기기의 access token은 서버에서 취소할 수 없어 만료 전까지 유효합니다
      await refreshStore.revokeAll(user.id);
      const token = await refreshStore.issue(user.id);
      setCookies(res, user.id, token);
      rotatedTokens.set(res, token);
    },

    async authenticate(req, res, next) {
      const accessToken = readCookie(req, ACCESS_COOKIE);
      const verified = accessToken ? verifyAccessToken(accessToken, config) : null;
      if (verified) {
        const user = await loadUser(res, verified.userId);
        if (user) res.locals.user = user;
        else await refreshStore.revokeAll(verified.userId);
        return next();
      }

      // access token이 없거나 만료됐으면 refresh token으로 조용히 새로 받습니다
      const refreshToken = readRefreshToken(req);
      if (!refreshToken) return next();

      const rotated = await refreshStore.rotate(refreshToken);
      if (!rotated.ok) {
        clearCookies(res);
        return next();
      }

      const user = await loadUser(res, rotated.userId);
      if (!user) {
        await refreshStore.revoke(rotated.token);
        return next();
      }
      setCookies(res, user.id, rotated.token);
      rotatedTokens.set(res, rotated.token);
      res.locals.user = user;
      next();
    },
  };
}
