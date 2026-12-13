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

  async countActive(): Promise<number> {
    const now = Date.now();
    for (const [id, entry] of this.sessions) {
      if (entry.expiresAt <= now) this.sessions.delete(id);
    }
    return this.sessions.size;
  }
}

const REDIS_PREFIX = 'sess:';

export class RedisSessionStore implements SessionStore {
  constructor(private readonly redis: RedisClient) {}

  async get(id: string): Promise<SessionData | null> {
    const raw = await this.redis.get(REDIS_PREFIX + id);
    return raw === null ? null : (JSON.parse(raw) as SessionData);
  }

  async set(id: string, data: SessionData, ttlSeconds: number): Promise<void> {
    await this.redis.set(REDIS_PREFIX + id, JSON.stringify(data), { EX: ttlSeconds });
  }

  async touch(id: string, ttlSeconds: number): Promise<void> {
    // 키가 이미 없으면 EXPIRE는 아무 일도 하지 않으므로 만료된 세션이 살아나지 않습니다
    await this.redis.expire(REDIS_PREFIX + id, ttlSeconds);
  }

  async destroy(id: string): Promise<void> {
    await this.redis.del(REDIS_PREFIX + id);
  }

  async countActive(): Promise<number> {
    // Redis가 만료된 키를 지우므로 남아 있는 키가 곧 활성 세션입니다
    let count = 0;
    for await (const keys of this.redis.scanIterator({ MATCH: `${REDIS_PREFIX}*`, COUNT: 500 })) {
      count += keys.length;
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
      `INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, DATE_ADD(NOW(3), INTERVAL ? SECOND))
       ON DUPLICATE KEY UPDATE data = VALUES(data), expires_at = VALUES(expires_at)`,
      [id, JSON.stringify(data), ttlSeconds],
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
