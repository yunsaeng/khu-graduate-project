import { readdir, readFile } from 'node:fs/promises';
import mysql from 'mysql2/promise';

// 컴파일된 모듈(dist/db)과 소스(src/db) 모두 app/migrations를 가리킵니다
const MIGRATIONS_DIR = new URL('../../migrations/', import.meta.url);
const LOCK_NAME = 'lab_migrate';

/** 마이그레이션 파일은 문장이 여러 개라서 multipleStatements가 필요합니다. 앱 풀에는 켜지 않고 전용 연결로만 씁니다. */
export async function migrate(url: string): Promise<string[]> {
  // 서버 2대가 동시에 시작하므로 하나의 연결에서 이름 있는 락을 잡습니다
  const conn = await mysql.createConnection({ uri: url, multipleStatements: true, allowPublicKeyRetrieval: true });
  try {
    const [lockRows] = await conn.query<mysql.RowDataPacket[]>(`SELECT GET_LOCK(?, 30) AS got`, [LOCK_NAME]);
    if (lockRows[0]?.got !== 1) throw new Error(`마이그레이션 락(${LOCK_NAME})을 얻지 못했습니다`);
    try {
      await conn.query(
        'CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(255) NOT NULL PRIMARY KEY, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)',
      );
      const [done] = await conn.query<mysql.RowDataPacket[]>('SELECT name FROM schema_migrations');
      const applied = new Set(done.map((r) => r.name as string));
      const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
      const fresh: string[] = [];
      for (const file of files) {
        if (applied.has(file)) continue;
        await conn.query(await readFile(new URL(file, MIGRATIONS_DIR), 'utf8'));
        await conn.query('INSERT INTO schema_migrations (name) VALUES (?)', [file]);
        fresh.push(file);
      }
      return fresh;
    } finally {
      await conn.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]);
    }
  } finally {
    await conn.end();
  }
}
