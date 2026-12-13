import type { Config } from '../config.js';
import type { RedisClient } from '../redis.js';

// 사용자 이름은 DB에서 대소문자를 구분하지 않으므로 키도 소문자로 맞춥니다
const failKey = (username: string) => `login-fail:${username.toLowerCase()}`;

/**
 * 실패 횟수를 올리고, 첫 실패(값이 1)일 때만 만료 시간을 설정합니다.
 * 두 명령을 Redis 안에서 한 번에 실행하므로, 중간에 죽어도 만료 없는 키(영구 잠금)가 남지 않습니다.
 */
const RECORD_FAILURE_SCRIPT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return n
`;

/** 사용자 이름별 로그인 실패 횟수를 Redis에 세어서, 서버가 여러 대여도 같은 제한을 겁니다. */
export class LoginLimiter {
  constructor(
    private readonly redis: RedisClient,
    private readonly config: Pick<Config, 'loginMaxFailures' | 'loginLockSeconds'>,
  ) {}

  async isLocked(username: string): Promise<boolean> {
    const count = Number(await this.redis.get(failKey(username)));
    return count >= this.config.loginMaxFailures;
  }

  async recordFailure(username: string): Promise<void> {
    await this.redis.eval(RECORD_FAILURE_SCRIPT, {
      keys: [failKey(username)],
      arguments: [String(this.config.loginLockSeconds)],
    });
  }

  async reset(username: string): Promise<void> {
    await this.redis.del(failKey(username));
  }
}
