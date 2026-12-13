import { createClient } from 'redis';

function build(url: string) {
  return createClient({
    url,
    // Redis가 앱보다 늦게 떠도 죽지 않고 재시도하며 기다립니다
    socket: { reconnectStrategy: (retries) => Math.min(retries * 200, 2000) },
  });
}

export type RedisClient = ReturnType<typeof build>;

export async function createRedis(url: string): Promise<RedisClient> {
  const client = build(url);
  client.on('error', (err) => console.error('redis error:', err.message));
  await client.connect();
  return client;
}
