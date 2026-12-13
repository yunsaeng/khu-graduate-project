import type mysql from 'mysql2/promise';
import type { SessionStoreKind } from '../../config.js';
import type { RedisClient } from '../../redis.js';

export interface SessionData {
  userId: number;
  createdAt: number;
}

export interface SessionStore {
  get(id: string): Promise<SessionData | null>;
  set(id: string, data: SessionData, ttlSeconds: number): Promise<void>;
  /** 아직 만료되지 않은 세션의 만료 시각을 지금부터 ttlSeconds 뒤로 옮깁니다. */
  touch(id: string, ttlSeconds: number): Promise<void>;
  destroy(id: string): Promise<void>;
  /** 그 사용자의 세션을 exceptId만 남기고 모두 지웁니다. 실제로 지운(만료되지 않았던) 세션 수를 돌려줍니다. */
  destroyAllForUser(userId: number, exceptId?: string): Promise<number>;
  /** 만료되지 않은 세션 수입니다. 저장 크기를 재는 데 씁니다. */
  countActive(): Promise<number>;
}

export class MemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, { data: SessionData; expiresAt: number }>();

  async get(id: string): Promise<SessionData | null> {
    const entry = this.sessions.get(id);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.sessions.delete(id);
      return null;
    }
    return entry.data;
  }

  async set(id: string, data: SessionData, ttlSeconds: number): Promise<void> {
    this.sessions.set(id, { data, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  async touch(id: string, ttlSeconds: number): Promise<void> {
    const entry = this.sessions.get(id);
    if (entry && entry.expiresAt > Date.now()) entry.expiresAt = Date.now() + ttlSeconds * 1000;
  }

  async destroy(id: string): Promise<void> {
    this.sessions.delete(id);
  }

  async destroyAllForUser(userId: number, exceptId?: string): Promise<number> {
    const now = Date.now();
    let destroyed = 0;
    for (const [id, entry] of this.sessions) {
      if (id === exceptId || entry.data.userId !== userId) continue;
      this.sessions.delete(id);
      if (entry.expiresAt > now) destroyed++;
    }
    return destroyed;
  }

  async countActive(): Promise<number> {
    const now = Date.now();
    for (const [id, entry] of this.sessions) {
      if (entry.expiresAt <= now) this.sessions.delete(id);
    }
    return this.sessions.size;
  }
}

const REDIS_PREFIX = 'sess:';
const REDIS_USER_PREFIX = 'sess:user:';

/**
 * 사용자별 세션 ID 집합(`sess:user:<userId>`)은 세션보다 먼저 사라지면 안 됩니다.
 * 그래서 집합의 남은 수명이 세션 수명보다 짧으면 늘립니다. 세션 저장과 집합 갱신은 한 번에 실행합니다.
 * KEYS[1]=세션 키, KEYS[2]=사용자 집합 키, ARGV[1]=세션 값, ARGV[2]=TTL(초), ARGV[3]=세션 ID
 */
const SET_SCRIPT = `
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
redis.call('SADD', KEYS[2], ARGV[3])
if redis.call('TTL', KEYS[2]) < tonumber(ARGV[2]) then redis.call('EXPIRE', KEYS[2], ARGV[2]) end
return 1
`;

/**
 * 살아 있는 세션만 연장하고, 사용자 집합의 수명도 따라 늘립니다.
 * KEYS[1]=세션 키, ARGV[1]=TTL(초), ARGV[2]=사용자 집합 키 접두사
 */
const TOUCH_SCRIPT = `
if redis.call('EXPIRE', KEYS[1], ARGV[1]) == 0 then return 0 end
local userId = cjson.decode(redis.call('GET', KEYS[1])).userId
local setKey = ARGV[2] .. string.format('%d', userId)
if redis.call('TTL', setKey) < tonumber(ARGV[1]) then redis.call('EXPIRE', setKey, ARGV[1]) end
return 1
`;

/** 세션을 지우고 사용자 집합에서도 뺍니다. KEYS[1]=세션 키, ARGV[1]=사용자 집합 키 접두사, ARGV[2]=세션 ID */
const DESTROY_SCRIPT = `
local raw = redis.call('GET', KEYS[1])
redis.call('DEL', KEYS[1])
if raw then
  redis.call('SREM', ARGV[1] .. string.format('%d', cjson.decode(raw).userId), ARGV[2])
end
return 1
`;

/**
 * 집합의 세션 중 ARGV[2]를 뺀 나머지를 지우고, 실제로 존재하던 키 수를 돌려줍니다.
 * 이미 만료되어 키가 없는 ID도 집합에서 정리합니다. KEYS[1]=사용자 집합 키, ARGV[1]=세션 키 접두사
 */
const DESTROY_ALL_SCRIPT = `
local destroyed = 0
for _, id in ipairs(redis.call('SMEMBERS', KEYS[1])) do
  if id ~= ARGV[2] then
    destroyed = destroyed + redis.call('DEL', ARGV[1] .. id)
    redis.call('SREM', KEYS[1], id)
  elseif redis.call('EXISTS', ARGV[1] .. id) == 0 then
    redis.call('SREM', KEYS[1], id)
  end
end
return destroyed
`;

export class RedisSessionStore implements SessionStore {
  constructor(private readonly redis: RedisClient) {}

  async get(id: string): Promise<SessionData | null> {
    const raw = await this.redis.get(REDIS_PREFIX + id);
    return raw === null ? null : (JSON.parse(raw) as SessionData);
  }

  async set(id: string, data: SessionData, ttlSeconds: number): Promise<void> {
    await this.redis.eval(SET_SCRIPT, {
      keys: [REDIS_PREFIX + id, REDIS_USER_PREFIX + data.userId],
      arguments: [JSON.stringify(data), String(ttlSeconds), id],
    });
  }

  async touch(id: string, ttlSeconds: number): Promise<void> {
    // 키가 이미 없으면 EXPIRE는 아무 일도 하지 않으므로 만료된 세션이 살아나지 않습니다
    await this.redis.eval(TOUCH_SCRIPT, {
      keys: [REDIS_PREFIX + id],
      arguments: [String(ttlSeconds), REDIS_USER_PREFIX],
    });
  }

  async destroy(id: string): Promise<void> {
    await this.redis.eval(DESTROY_SCRIPT, { keys: [REDIS_PREFIX + id], arguments: [REDIS_USER_PREFIX, id] });
  }

  async destroyAllForUser(userId: number, exceptId?: string): Promise<number> {
    const destroyed = await this.redis.eval(DESTROY_ALL_SCRIPT, {
      keys: [REDIS_USER_PREFIX + userId],
      arguments: [REDIS_PREFIX, exceptId ?? ''],
    });
    return Number(destroyed);
  }

  async countActive(): Promise<number> {
    // Redis가 만료된 키를 지우므로 남아 있는 키가 곧 활성 세션입니다
    let count = 0;
    for await (const keys of this.redis.scanIterator({ MATCH: `${REDIS_PREFIX}*`, COUNT: 500 })) {
      count += keys.filter((key) => !key.startsWith(REDIS_USER_PREFIX)).length;
    }
    return count;
  }
}

/**
 * 만료 시각은 DB 서버 시계(NOW(3))로만 계산합니다.
 * 앱 서버가 2대여도 시계 차이나 타임존 변환 때문에 만료 판단이 어긋나지 않습니다.
 */
export class MySqlSessionStore implements SessionStore {
  constructor(private readonly pool: mysql.Pool) {}

  async get(id: string): Promise<SessionData | null> {
    const [rows] = await this.pool.execute<mysql.RowDataPacket[]>(
      'SELECT data, expires_at > NOW(3) AS active FROM sessions WHERE id = ?',
      [id],
    );
    const row = rows[0];
    if (!row) return null;
    if (!row.active) {
      await this.destroy(id);
      return null;
    }
    return row.data as SessionData;
  }

  async set(id: string, data: SessionData, ttlSeconds: number): Promise<void> {
    await this.pool.execute(
      `INSERT INTO sessions (id, user_id, data, expires_at) VALUES (?, ?, ?, DATE_ADD(NOW(3), INTERVAL ? SECOND))
       ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), data = VALUES(data), expires_at = VALUES(expires_at)`,
      [id, data.userId, JSON.stringify(data), ttlSeconds],
    );
  }

  async touch(id: string, ttlSeconds: number): Promise<void> {
    await this.pool.execute(
      'UPDATE sessions SET expires_at = DATE_ADD(NOW(3), INTERVAL ? SECOND) WHERE id = ? AND expires_at > NOW(3)',
      [ttlSeconds, id],
    );
  }

  async destroy(id: string): Promise<void> {
    await this.pool.execute('DELETE FROM sessions WHERE id = ?', [id]);
  }

  async destroyAllForUser(userId: number, exceptId?: string): Promise<number> {
    // 이미 만료된 행은 먼저 지워서 "지운 세션 수"에 세지 않습니다
    await this.pool.execute('DELETE FROM sessions WHERE user_id = ? AND expires_at <= NOW(3)', [userId]);
    const [result] =
      exceptId === undefined
        ? await this.pool.execute<mysql.ResultSetHeader>('DELETE FROM sessions WHERE user_id = ?', [userId])
        : await this.pool.execute<mysql.ResultSetHeader>('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [userId, exceptId]);
    return result.affectedRows;
  }

  async countActive(): Promise<number> {
    const [rows] = await this.pool.execute<mysql.RowDataPacket[]>(
      'SELECT COUNT(*) AS n FROM sessions WHERE expires_at > NOW(3)',
    );
    return Number(rows[0]!.n);
  }
}

export function createSessionStore(
  kind: SessionStoreKind,
  deps: { pool: mysql.Pool; redis: RedisClient },
): SessionStore {
  switch (kind) {
    case 'memory':
      return new MemorySessionStore();
    case 'redis':
      return new RedisSessionStore(deps.redis);
    case 'mysql':
      return new MySqlSessionStore(deps.pool);
  }
}
