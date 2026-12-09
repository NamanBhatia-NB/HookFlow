import { Delivery, Event, Prisma } from '@prisma/client';
import { config } from '../config/env';
import { isPrismaUniqueConstraintError } from '../config/prisma';
import { enqueueDeliveryJobsBatch } from '../queues/webhook.queue';
import { eventRepository } from '../repositories/event.repository';
import { hashRequestCanonical } from '../utils/crypto';
import { ConflictError, NotFoundError } from '../utils/errors';
import { ListEventsQuery, PublishEventInput } from '../validators/event.validator';

function formatEventSummary(event: Event, deliveries: Delivery[]) {
  return {
    id: event.id,
    event_type: event.eventType,
    payload: event.payload,
    idempotency_key: event.idempotencyKey,
    created_at: event.createdAt,
    deliveries: deliveries.map((d) => ({
      id: d.id,
      endpoint_id: d.endpointId,
      status: d.status,
      max_attempts: d.maxAttempts,
      created_at: d.createdAt,
    })),
  };
}

export const eventService = {
  async publishEvent(userId: string, input: PublishEventInput, headerIdempotencyKey?: string) {
    const effectiveIdempotencyKey = input.idempotency_key ?? headerIdempotencyKey;
    const requestHash = hashRequestCanonical(input.event_type, input.payload);

    if (effectiveIdempotencyKey) {
      const existing = await eventRepository.findByIdempotencyKey(userId, effectiveIdempotencyKey);
      if (existing) {
        if (existing.requestHash && existing.requestHash !== requestHash) {
          throw new ConflictError(
            'Idempotency key has already been used with a different event_type or payload',
            'IDEMPOTENCY_KEY_CONFLICT',
          );
        }

        // Safely ensure any untouched pending deliveries are queued (BullMQ deduplicates by jobId)
        const pendingIds = existing.deliveries
          .filter((d) => d.status === 'PENDING' && d.attemptCount === 0)
          .map((d) => d.id);
        if (pendingIds.length > 0) {
          await enqueueDeliveryJobsBatch(pendingIds);
        }

        return {
          duplicate: true,
          status: 'accepted' as const,
          event: formatEventSummary(existing, existing.deliveries),
        };
      }
    }

    try {
      const { event, deliveries } = await eventRepository.createWithDeliveries({
        userId,
        eventType: input.event_type,
        payload: input.payload as Prisma.InputJsonValue,
        idempotencyKey: effectiveIdempotencyKey,
        requestHash,
        maxAttempts: config.retry.maxAttempts,
      });

      if (deliveries.length > 0) {
        await enqueueDeliveryJobsBatch(deliveries.map((d) => d.id));
      }

      return {
        duplicate: false,
        status: 'accepted' as const,
        event: formatEventSummary(event, deliveries),
      };
    } catch (error) {
      // Handle concurrent duplicate requests racing on the same (userId, idempotencyKey)
      if (effectiveIdempotencyKey && isPrismaUniqueConstraintError(error)) {
        const racedExisting = await eventRepository.findByIdempotencyKey(
          userId,
          effectiveIdempotencyKey,
        );
        if (racedExisting) {
          if (racedExisting.requestHash && racedExisting.requestHash !== requestHash) {
            throw new ConflictError(
              'Idempotency key has already been used with a different event_type or payload',
              'IDEMPOTENCY_KEY_CONFLICT',
            );
          }

          return {
            duplicate: true,
            status: 'accepted' as const,
            event: formatEventSummary(racedExisting, racedExisting.deliveries),
          };
        }
      }
      throw error;
    }
  },

  async listEvents(userId: string, query: ListEventsQuery) {
    const { items, total } = await eventRepository.listByUser(userId, {
      eventType: query.event_type,
      page: query.page,
      limit: query.limit,
    });

    return {
      data: items.map((event) => ({
        id: event.id,
        event_type: event.eventType,
        payload: event.payload,
        idempotency_key: event.idempotencyKey,
        delivery_count: event._count.deliveries,
        created_at: event.createdAt,
      })),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        total_pages: Math.ceil(total / query.limit),
      },
    };
  },

  async getEvent(userId: string, eventId: string) {
    const event = await eventRepository.findByIdAndUser(eventId, userId);
    if (!event) {
      throw new NotFoundError('Event not found');
    }

    return {
      id: event.id,
      event_type: event.eventType,
      payload: event.payload,
      idempotency_key: event.idempotencyKey,
      created_at: event.createdAt,
      deliveries: event.deliveries.map((d) => ({
        id: d.id,
        endpoint_id: d.endpointId,
        status: d.status,
        attempt_count: d.attemptCount,
        max_attempts: d.maxAttempts,
        last_http_status: d.lastHttpStatus,
        last_error: d.lastError,
        last_duration_ms: d.lastDurationMs,
        endpoint: d.endpoint,
        created_at: d.createdAt,
      })),
    };
  },
};
