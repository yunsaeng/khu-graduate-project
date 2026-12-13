import type { Request, RequestHandler, Response } from 'express';
import type { User } from '../users/users.repo.js';

declare global {
  namespace Express {
    interface Locals {
      /** 인증에 성공한 요청에서만 채워집니다. 없으면 로그인하지 않은 요청입니다. */
      user?: User;
    }
  }
}

/** 세션과 JWT가 같은 모양으로 쓰이도록 맞춘 인증 방식 인터페이스입니다. */
export interface AuthMethod {
  login(req: Request, res: Response, user: User): Promise<void>;
  logout(req: Request, res: Response): Promise<void>;
  /** 현재 기기만 남기고 그 사용자의 다른 기기 로그인을 모두 끊습니다. 비밀번호를 바꾼 뒤에 부릅니다. */
  logoutOtherDevices(req: Request, res: Response, user: User): Promise<void>;
  /** 성공하면 `res.locals.user`를 채웁니다. 실패해도 막지 않고 `next()`합니다. */
  authenticate: RequestHandler;
}
