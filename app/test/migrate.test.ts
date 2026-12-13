import { testDeps } from './setup.js';
import { migrate } from '../src/db/migrate.js';

test('migrate는 처음에 모든 마이그레이션을 순서대로 적용하고 두 번째에는 아무것도 적용하지 않는다', async () => {
  const { pool, config } = await testDeps();
  await pool.query('SET FOREIGN_KEY_CHECKS=0');
  const [rows] = await pool.query<any[]>(
    'SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()',
  );
  for (const r of rows) await pool.query(`DROP TABLE IF EXISTS \`${r.t}\``);
  await pool.query('SET FOREIGN_KEY_CHECKS=1');

  expect(await migrate(config.mysqlUrl)).toEqual(['001_init.sql', '002_sessions_user_id.sql']);
  expect(await migrate(config.mysqlUrl)).toEqual([]);
});

test('동시에 실행해도 한 번만 적용한다', async () => {
  const { pool, config } = await testDeps();
  await pool.query('DROP TABLE IF EXISTS comments, posts, sessions, users, schema_migrations');
  const results = await Promise.all([migrate(config.mysqlUrl), migrate(config.mysqlUrl)]);
  expect(results.flat()).toEqual(['001_init.sql', '002_sessions_user_id.sql']);
});

test('앱 풀은 여러 문장을 한 번에 실행하지 못한다', async () => {
  const { pool } = await testDeps();
  await expect(pool.query('SELECT 1; SELECT 2')).rejects.toThrow();
});
