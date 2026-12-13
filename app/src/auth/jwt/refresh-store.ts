import { createHash, randomBytes } from 'node:crypto';
import type { RedisClient } from '../../redis.js';

export type RotateResult =
  | { ok: true; userId: number; token: string }
  | { ok: false; reason: 'unknown' | 'reused' };

interface Entry {
  userId: number;
  used: boolean;
}

const tokenKey = (hash: string) => `rt:${hash}`;
const userKey = (userId: number) => `rt:user:${userId}`;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * 토큰이 아직 쓰이지 않았다면 used로 바꾸고, 이미 썼다면 그 사실만 알립니다.
 * 확인과 변경을 Redis 안에서 한 번에 실행하므로, 같은 토큰으로 동시에 요청해도 한 번만 'ok'가 나옵니다.
 * 남은 만료 시간은 KEEPTTL로 그대로 둡니다.
 */
const MARK_USED_SCRIPT = `
local raw = redis.call('GET', KEYS[1])
if not raw then return false end
local entry = cjson.decode(raw)
if entry.used then return {'reused', raw} end
redis.call('SET', KEYS[1], cjson.encode({userId = entry.userId, used = true}), 'KEEPTTL')
return {'ok', raw}
`;

/**
 * 사용자 집합에서 `rt:<hash>` 키가 이미 만료된 해시를 지웁니다.
 * 사용했지만 아직 만료되지 않은 토큰은 남겨야 합니다. revokeAll이 그 토큰까지 지워야 하기 때문입니다.
 */
const PRUNE_EXPIRED_SCRIPT = `
for _, hash in ipairs(redis.call('SMEMBERS', KEYS[1])) do
  if redis.call('EXISTS', 'rt:' .. hash) == 0 then redis.call('SREM', KEYS[1], hash) end
end
`;

/**
 * refresh token 저장소입니다. 토큰은 한 번만 쓸 수 있고, 쓸 때마다 새 토큰으로 바뀝니다(회전).
 * 이미 쓴 토큰이 다시 오면 탈취로 보고 그 사용자의 refresh token을 모두 폐기합니다.
 * Redis에는 토큰 원문 대신 SHA-256 해시만 저장합니다.
 */
export class RefreshStore {
  constructor(
    private readonly redis: RedisClient,
    private readonly ttlSeconds: number,
  ) {}

  async issue(userId: number): Promise<string> {
    const token = randomBytes(32).toString('hex');
    const hash = hashToken(token);
    const entry: Entry = { userId, used: false };
    // 회전할 때마다 집합이 커지므로, 이미 만료된 토큰의 해시를 먼저 정리합니다
    await this.redis.eval(PRUNE_EXPIRED_SCRIPT, { keys: [userKey(userId)] });
    await this.redis
      .multi()
      .set(tokenKey(hash), JSON.stringify(entry), { EX: this.ttlSeconds })
      .sAdd(userKey(userId), hash)
      // 새 토큰이 나올 때마다 집합 수명을 늘려, 집합이 안의 토큰보다 먼저 사라지지 않게 합니다
      .expire(userKey(userId), this.ttlSeconds)
      .exec();
    return token;
  }

  async rotate(token: string): Promise<RotateResult> {
    const reply = (await this.redis.eval(MARK_USED_SCRIPT, { keys: [tokenKey(hashToken(token))] })) as
      | [string, string]
      | null;
    if (!reply) return { ok: false, reason: 'unknown' };

    const [status, raw] = reply;
    const { userId } = JSON.parse(raw) as Entry;
    if (status === 'reused') {
      await this.revokeAll(userId);
      return { ok: false, reason: 'reused' };
    }
    return { ok: true, userId, token: await this.issue(userId) };
  }

  async revoke(token: string): Promise<void> {
    const hash = hashToken(token);
    const raw = await this.redis.get(tokenKey(hash));
    if (!raw) return;
    const { userId } = JSON.parse(raw) as Entry;
    await this.redis.multi().del(tokenKey(hash)).sRem(userKey(userId), hash).exec();
  }

  async revokeAll(userId: number): Promise<void> {
    const hashes = await this.redis.sMembers(userKey(userId));
    await this.redis.del([...hashes.map(tokenKey), userKey(userId)]);
  }

  /** 아직 쓰지 않았고 만료되지 않은 refresh token 수입니다. 저장 크기를 재는 데 씁니다. */
  async countActive(): Promise<number> {
    let count = 0;
    for await (const keys of this.redis.scanIterator({ MATCH: 'rt:*', COUNT: 100 })) {
      const tokenKeys = keys.filter((key) => !key.startsWith('rt:user:'));
      if (tokenKeys.length === 0) continue;
      for (const raw of await this.redis.mGet(tokenKeys)) {
        if (raw && !(JSON.parse(raw) as Entry).used) count++;
      }
    }
    return count;
  }
}
