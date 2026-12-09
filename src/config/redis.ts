import IORedis from 'ioredis';
import { config } from './env';
import { logger } from './logger';

const trackedConnections = new Set<IORedis>();

export function createRedisConnection(name: string): IORedis {
  const client = new IORedis(config.redisUrl, {
    family: 0,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    retryStrategy: (times: number) => Math.min(times * 200, 5000),
  });

  client.on('error', (err) => {
    logger.error({ err, redisConnection: name }, 'Redis connection error');
  });

  trackedConnections.add(client);
  return client;
}

let sharedClient: IORedis | null = null;

export function getRedisClient(): IORedis {
  if (!sharedClient) {
    sharedClient = createRedisConnection('api-shared');
  }
  return sharedClient;
}

export async function checkRedisHealth(): Promise<boolean> {
  try {
    const pong = await getRedisClient().ping();
    return pong === 'PONG';
  } catch (err) {
    logger.error({ err }, 'Redis health check failed');
    return false;
  }
}

export async function closeRedisConnections(): Promise<void> {
  const clients = Array.from(trackedConnections);
  trackedConnections.clear();
  sharedClient = null;

  await Promise.all(
    clients.map(async (client) => {
      try {
        await client.quit();
      } catch {
        client.disconnect();
      }
    }),
  );
}
