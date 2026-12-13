import { randomBytes } from 'node:crypto';
import type mysql from 'mysql2/promise';
import type { Request } from 'express';
import type { Config } from '../../config.js';
import { findUserById } from '../../users/users.repo.js';
import type { AuthMethod } from '../auth-method.js';
import { authCookieOptions } from '../cookies.js';
import type { SessionStore } from './store.js';

const SID_COOKIE = 'sid';
const SID_FORMAT = /^[0-9a-f]{64}$/;

function newSessionId(): string {
  return randomBytes(32).toString('hex');
}

/** 형식이 맞는 sid만 돌려줍니다. 서명하지 않으므로 64자리 무작위 ID 자체가 비밀입니다. */
function readSid(req: Request): string | null {
  const sid: unknown = req.cookies?.[SID_COOKIE];
  return typeof sid === 'string' && SID_FORMAT.test(sid) ? sid : null;
}

export function createSessionAuth(store: SessionStore, config: Config, pool: mysql.Pool): AuthMethod {
  return {
    async login(req, res, user) {
      // 세션 고정 방어: 로그인 전에 들고 있던 sid는 버리고 새 ID를 발급합니다
      const oldSid = readSid(req);
      if (oldSid) await store.destroy(oldSid);

      const sid = newSessionId();
      await store.set(sid, { userId: user.id, createdAt: Date.now() }, config.sessionIdleSeconds);
      res.cookie(SID_COOKIE, sid, authCookieOptions());
    },

    async logout(req, res) {
      const sid = readSid(req);
      if (sid) await store.destroy(sid);
      res.clearCookie(SID_COOKIE, authCookieOptions());
    },

    async logoutOtherDevices(req, _res, user) {
      await store.destroyAllForUser(user.id, readSid(req) ?? undefined);
    },

    async authenticate(req, res, next) {
      const sid = readSid(req);
      if (!sid) return next();

      const session = await store.get(sid);
      if (!session) return next();

      const user = await findUserById(pool, session.userId);
      if (!user) {
        // 사용자가 삭제된 세션은 남겨 둘 이유가 없습니다
        await store.destroy(sid);
        return next();
      }

      await store.touch(sid, config.sessionIdleSeconds);
      res.locals.user = user;
      next();
    },
  };
}
