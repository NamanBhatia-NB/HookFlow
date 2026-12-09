import { Job, UnrecoverableError, Worker } from 'bullmq';
import { config } from '../config/env';
import { logger } from '../config/logger';
import { createRedisConnection } from '../config/redis';
import { computeExponentialBackoffMs } from '../queues/webhook.queue';
import { deliveryRepository } from '../repositories/delivery.repository';
import { sendWebhookHttpRequest } from '../services/webhookSender.service';
import { WebhookDeliveryJobData } from '../types';

export async function processWebhookDeliveryJob(
  job: Job<WebhookDeliveryJobData>,
): Promise<{ status: string; attemptNumber?: number }> {
  const { deliveryId } = job.data;
  const staleCutoffMs = config.delivery.timeoutMs + 5000;

  const claim = await deliveryRepository.claimForWorker(deliveryId, staleCutoffMs);

  if (claim.kind === 'not_found') {
    logger.warn({ deliveryId, jobId: job.id }, 'Delivery record not found; skipping job');
    return { status: 'SKIPPED_NOT_FOUND' };
  }

  if (claim.kind === 'already_succeeded') {
    logger.info({ deliveryId, jobId: job.id }, 'Delivery already succeeded; preventing duplicate execution');
    return { status: 'SKIPPED_ALREADY_SUCCEEDED' };
  }

  if (claim.kind === 'already_terminal') {
    logger.info(
      { deliveryId, jobId: job.id, currentStatus: claim.status },
      'Delivery already in terminal state; skipping job',
    );
    return { status: 'SKIPPED_TERMINAL' };
  }

  if (claim.kind === 'in_progress') {
    throw new Error(`Delivery ${deliveryId} is currently locked by another active worker`);
  }

  const { event, endpoint } = claim;

  if (!endpoint.isActive) {
    const recorded = await deliveryRepository.recordAttemptOutcome({
      deliveryId,
      succeeded: false,
      httpStatus: null,
      durationMs: 0,
      requestHeaders: {},
      responseBody: null,
      errorMessage: 'Webhook endpoint is disabled',
      errorCode: 'ENDPOINT_DISABLED',
      retryable: false,
      nextRetryDelayMs: null,
    });

    logger.info(
      { deliveryId, endpointId: endpoint.id, attemptNumber: recorded.attemptNumber },
      'Aborted webhook delivery because endpoint is disabled',
    );
    throw new UnrecoverableError('Webhook endpoint is disabled');
  }

  const result = await sendWebhookHttpRequest({
    deliveryId,
    eventId: event.id,
    eventType: event.eventType,
    payload: event.payload,
    url: endpoint.url,
    signingSecretEncrypted: endpoint.signingSecretEncrypted,
  });

  const nextBatchAttempt = job.attemptsMade + 1;
  const nextRetryDelayMs = result.retryable
    ? computeExponentialBackoffMs(nextBatchAttempt)
    : null;

  const recorded = await deliveryRepository.recordAttemptOutcome({
    deliveryId,
    succeeded: result.succeeded,
    httpStatus: result.httpStatus,
    durationMs: result.durationMs,
    requestHeaders: result.requestHeaders,
    responseBody: result.responseBody,
    errorMessage: result.errorMessage,
    errorCode: result.errorCode,
    retryable: result.retryable,
    nextRetryDelayMs,
  });

  if (recorded.outcome === 'already_succeeded' || recorded.outcome === 'succeeded') {
    logger.info(
      {
        deliveryId,
        eventId: event.id,
        endpointId: endpoint.id,
        attemptNumber: recorded.attemptNumber,
        httpStatus: result.httpStatus,
        durationMs: result.durationMs,
      },
      'Webhook delivered successfully',
    );
    return { status: 'SUCCEEDED', attemptNumber: recorded.attemptNumber };
  }

  if (recorded.outcome === 'permanent_fail') {
    logger.warn(
      {
        deliveryId,
        eventId: event.id,
        endpointId: endpoint.id,
        attemptNumber: recorded.attemptNumber,
        httpStatus: result.httpStatus,
        errorCode: result.errorCode,
        errorMessage: result.errorMessage,
      },
      'Webhook delivery permanently failed',
    );
    throw new UnrecoverableError(result.errorMessage ?? 'Webhook delivery permanently failed');
  }

  logger.warn(
    {
      deliveryId,
      eventId: event.id,
      endpointId: endpoint.id,
      attemptNumber: recorded.attemptNumber,
      httpStatus: result.httpStatus,
      errorCode: result.errorCode,
      nextRetryDelayMs,
    },
    'Webhook delivery failed; scheduling retry',
  );
  throw new Error(result.errorMessage ?? 'Retryable webhook delivery failure');
}

export function createWebhookWorker(options?: { concurrency?: number }): Worker<WebhookDeliveryJobData> {
  const connection = createRedisConnection('webhook-worker');

  const worker = new Worker<WebhookDeliveryJobData>(
    config.webhookQueueName,
    processWebhookDeliveryJob,
    {
      connection,
      concurrency: options?.concurrency ?? config.webhookWorkerConcurrency,
      lockDuration: Math.max(30_000, config.delivery.timeoutMs * 2 + 10_000),
      settings: {
        backoffStrategy: (attemptsMade: number) => computeExponentialBackoffMs(attemptsMade),
      },
    },
  );

  worker.on('error', (err) => {
    logger.error({ err }, 'BullMQ worker error');
  });

  worker.on('failed', (job, err) => {
    logger.debug(
      {
        jobId: job?.id,
        deliveryId: job?.data?.deliveryId,
        attemptsMade: job?.attemptsMade,
        error: err.message,
      },
      'BullMQ delivery job attempt failed',
    );
  });

  return worker;
}
