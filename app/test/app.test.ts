import request from 'supertest';
import { createApp } from '../src/app.js';
import { appDeps, testDeps } from './setup.js';

test('GET /health는 200과 X-Served-By를 돌려준다', async () => {
  const { config } = await testDeps();
  const res = await request(createApp(await appDeps({ config: { ...config, serverName: 'app-a' } }))).get('/health');
  expect(res.status).toBe(200);
  expect(res.headers['x-served-by']).toBe('app-a');
});
