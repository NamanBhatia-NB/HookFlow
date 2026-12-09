import { config } from './config/env';
import { logger } from './config/logger';
import { disconnectPrisma } from './config/prisma';
import { closeRedisConnections } from './config/redis';
import { createWebhookWorker } from './workers/webhook.worker';

const worker = createWebhookWorker();

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down HookFlow webhook worker...');

  const forceExitTimer = setTimeout(() => {
    logger.error('Forced worker exit after timeout');
    process.exit(1);
  }, 15_000);
  forceExitTimer.unref();

  try {
    await worker.close();
    await closeRedisConnections();
    await disconnectPrisma();
    logger.info('HookFlow webhook worker stopped cleanly');
    process.exit(0);
  } catch (err) {
    logger.error({ err }, 'Error during worker shutdown');
    process.exit(1);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

logger.info(
  {
    queue: config.webhookQueueName,
    concurrency: config.webhookWorkerConcurrency,
    maxAttempts: config.retry.maxAttempts,
    baseDelayMs: config.retry.baseDelayMs,
    maxDelayMs: config.retry.maxDelayMs,
    timeoutMs: config.delivery.timeoutMs,
    allowLocalhostWebhooks: config.ssrf.allowLocalhost,
  },
  'HookFlow webhook worker started',
);
