import http from 'http';
import { createApp } from './app';
import { config } from './config/env';
import { logger } from './config/logger';
import { disconnectPrisma } from './config/prisma';
import { closeRedisConnections } from './config/redis';
import { closeWebhookQueue } from './queues/webhook.queue';

const app = createApp();
const server = http.createServer(app);

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down HookFlow API server...');

  const forceExitTimer = setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  try {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await closeWebhookQueue();
    await closeRedisConnections();
    await disconnectPrisma();
    logger.info('HookFlow API server stopped cleanly');
    process.exit(0);
  } catch (err) {
    logger.error({ err }, 'Error during API server shutdown');
    process.exit(1);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

server.listen(config.port, () => {
  logger.info(
    {
      port: config.port,
      nodeEnv: config.nodeEnv,
      allowLocalhostWebhooks: config.ssrf.allowLocalhost,
    },
    'HookFlow API server listening',
  );
});
