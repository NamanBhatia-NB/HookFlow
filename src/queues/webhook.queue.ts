import { JobsOptions, Queue } from 'bullmq';
import { config } from '../config/env';
import { createRedisConnection } from '../config/redis';
import { WebhookDeliveryJobData } from '../types';

export function computeExponentialBackoffMs(
  attemptNumber: number,
  baseDelayMs = config.retry.baseDelayMs,
  maxDelayMs = config.retry.maxDelayMs,
): number {
  const exponent = Math.max(0, attemptNumber - 1);
  const raw = baseDelayMs * Math.pow(2, exponent);
  return Math.min(raw, maxDelayMs);
}

let webhookQueueInstance: Queue<WebhookDeliveryJobData> | null = null;

export function getWebhookQueue(): Queue<WebhookDeliveryJobData> {
  if (!webhookQueueInstance) {
    webhookQueueInstance = new Queue<WebhookDeliveryJobData>(config.webhookQueueName, {
      connection: createRedisConnection('webhook-queue-producer'),
      defaultJobOptions: {
        attempts: config.retry.maxAttempts,
        backoff: {
          type: 'hookflow-exponential',
          delay: config.retry.baseDelayMs,
        },
        removeOnComplete: {
          age: 24 * 3600,
          count: 5000,
        },
        removeOnFail: {
          age: 7 * 24 * 3600,
          count: 5000,
        },
      },
    });
  }
  return webhookQueueInstance;
}

export async function enqueueDeliveryJob(
  deliveryId: string,
  options?: {
    jobId?: string;
    attempts?: number;
    manualRetry?: boolean;
    delayMs?: number;
  },
): Promise<void> {
  const queue = getWebhookQueue();
  const jobOpts: JobsOptions = {
    jobId: options?.jobId ?? `delivery-${deliveryId}`,
    attempts: options?.attempts ?? config.retry.maxAttempts,
    backoff: {
      type: 'hookflow-exponential',
      delay: config.retry.baseDelayMs,
    },
    ...(options?.delayMs && options.delayMs > 0 ? { delay: options.delayMs } : {}),
  };

  await queue.add(
    'deliver-webhook',
    {
      deliveryId,
      manualRetry: options?.manualRetry ?? false,
    },
    jobOpts,
  );
}

export async function enqueueDeliveryJobsBatch(
  deliveryIds: string[],
): Promise<void> {
  if (deliveryIds.length === 0) return;

  const queue = getWebhookQueue();
  await queue.addBulk(
    deliveryIds.map((deliveryId) => ({
      name: 'deliver-webhook',
      data: { deliveryId, manualRetry: false },
      opts: {
        jobId: `delivery-${deliveryId}`,
        attempts: config.retry.maxAttempts,
        backoff: {
          type: 'hookflow-exponential',
          delay: config.retry.baseDelayMs,
        },
      },
    })),
  );
}

export async function closeWebhookQueue(): Promise<void> {
  if (webhookQueueInstance) {
    const queue = webhookQueueInstance;
    webhookQueueInstance = null;
    await queue.close();
  }
}
