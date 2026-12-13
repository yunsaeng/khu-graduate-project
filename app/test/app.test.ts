import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const base = { MYSQL_URL: 'mysql://u:p@localhost:3306/lab', REDIS_URL: 'redis://localhost:6379', JWT_SECRET: 'x'.repeat(32) };

test('GET /health는 200과 X-Served-By를 돌려준다', async () => {
  const res = await request(createApp({ config: loadConfig({ ...base, SERVER_NAME: 'app-a' }) })).get('/health');
  expect(res.status).toBe(200);
  expect(res.headers['x-served-by']).toBe('app-a');
});
