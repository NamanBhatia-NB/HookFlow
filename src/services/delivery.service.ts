import { Delivery, DeliveryAttempt } from '@prisma/client';
import { config } from '../config/env';
import { enqueueDeliveryJob } from '../queues/webhook.queue';
import { deliveryRepository } from '../repositories/delivery.repository';
import { webhookRepository } from '../repositories/webhook.repository';
import { NotFoundError } from '../utils/errors';
import { AnalyticsQuery, ListDeliveriesQuery } from '../validators/delivery.validator';

function formatDeliveryAttempt(attempt: DeliveryAttempt) {
  return {
    id: attempt.id,
    delivery_id: attempt.deliveryId,
    attempt_number: attempt.attemptNumber,
    status: attempt.status,
    http_status: attempt.httpStatus,
    duration_ms: attempt.durationMs,
    request_headers: attempt.requestHeaders,
    response_body: attempt.responseBody,
    error_message: attempt.errorMessage,
    error_code: attempt.errorCode,
    retryable: attempt.retryable,
    attempted_at: attempt.attemptedAt,
  };
}

function formatDeliveryBase(delivery: Delivery) {
  return {
    id: delivery.id,
    event_id: delivery.eventId,
    endpoint_id: delivery.endpointId,
    status: delivery.status,
    attempt_count: delivery.attemptCount,
    max_attempts: delivery.maxAttempts,
    next_attempt_at: delivery.nextAttemptAt,
    last_attempt_at: delivery.lastAttemptAt,
    completed_at: delivery.completedAt,
    last_http_status: delivery.lastHttpStatus,
    last_error: delivery.lastError,
    last_duration_ms: delivery.lastDurationMs,
    created_at: delivery.createdAt,
    updated_at: delivery.updatedAt,
  };
}

export const deliveryService = {
  async listDeliveries(userId: string, query: ListDeliveriesQuery) {
    const { items, total } = await deliveryRepository.listByUser(userId, {
      status: query.status,
      endpointId: query.endpoint_id,
      eventId: query.event_id,
      page: query.page,
      limit: query.limit,
    });

    return {
      data: items.map((d) => ({
        ...formatDeliveryBase(d),
        event: {
          id: d.event.id,
          event_type: d.event.eventType,
          idempotency_key: d.event.idempotencyKey,
          created_at: d.event.createdAt,
        },
        endpoint: {
          id: d.endpoint.id,
          url: d.endpoint.url,
          description: d.endpoint.description,
          is_active: d.endpoint.isActive,
        },
      })),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        total_pages: Math.ceil(total / query.limit),
      },
    };
  },

  async getDeliveryDetails(userId: string, deliveryId: string) {
    const delivery = await deliveryRepository.findByIdAndUser(deliveryId, userId);
    if (!delivery) {
      throw new NotFoundError('Delivery not found');
    }

    return {
      ...formatDeliveryBase(delivery),
      event: {
        id: delivery.event.id,
        event_type: delivery.event.eventType,
        payload: delivery.event.payload,
        idempotency_key: delivery.event.idempotencyKey,
        created_at: delivery.event.createdAt,
      },
      endpoint: {
        id: delivery.endpoint.id,
        url: delivery.endpoint.url,
        description: delivery.endpoint.description,
        event_types: delivery.endpoint.eventTypes,
        is_active: delivery.endpoint.isActive,
        created_at: delivery.endpoint.createdAt,
      },
      attempts: delivery.attempts.map(formatDeliveryAttempt),
    };
  },

  async getDeliveryAttempts(userId: string, deliveryId: string) {
    const attempts = await deliveryRepository.listAttemptsByDeliveryAndUser(deliveryId, userId);
    if (attempts === null) {
      throw new NotFoundError('Delivery not found');
    }
    return attempts.map(formatDeliveryAttempt);
  },

  async retryDelivery(userId: string, deliveryId: string) {
    const updated = await deliveryRepository.prepareManualRetry(
      deliveryId,
      userId,
      config.retry.maxAttempts,
    );
    if (!updated) {
      throw new NotFoundError('Delivery not found');
    }

    await enqueueDeliveryJob(updated.id, {
      jobId: `delivery-${updated.id}-manual-${updated.attemptCount}`,
      attempts: config.retry.maxAttempts,
      manualRetry: true,
    });

    return formatDeliveryBase(updated);
  },

  async getAnalytics(userId: string, query: AnalyticsQuery) {
    if (query.endpoint_id) {
      const endpoint = await webhookRepository.findByIdAndUser(query.endpoint_id, userId);
      if (!endpoint) {
        throw new NotFoundError('Webhook endpoint not found');
      }
    }

    const stats = await deliveryRepository.getAnalyticsForUser(userId, {
      from: query.from,
      to: query.to,
      endpointId: query.endpoint_id,
    });

    return {
      total_events: stats.totalEvents,
      total_deliveries: stats.totalDeliveries,
      successful_deliveries: stats.successfulDeliveries,
      failed_deliveries: stats.failedDeliveries,
      pending_deliveries: stats.pendingDeliveries,
      success_percentage: stats.successPercentage,
      average_delivery_duration_ms: stats.averageDeliveryDurationMs,
      total_attempts: stats.totalAttempts,
      status_breakdown: {
        pending: stats.statusBreakdown.PENDING,
        processing: stats.statusBreakdown.PROCESSING,
        retrying: stats.statusBreakdown.RETRYING,
        succeeded: stats.statusBreakdown.SUCCEEDED,
        failed: stats.statusBreakdown.FAILED,
      },
    };
  },
};
