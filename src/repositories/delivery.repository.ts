import { AttemptStatus, Delivery, DeliveryAttempt, DeliveryStatus, Event, Prisma, WebhookEndpoint } from '@prisma/client';
import { prisma } from '../config/prisma';
import { ConflictError } from '../utils/errors';

export type WorkerClaimResult =
  | { kind: 'not_found' }
  | { kind: 'already_succeeded' }
  | { kind: 'already_terminal'; status: DeliveryStatus }
  | { kind: 'in_progress' }
  | {
      kind: 'claimed';
      delivery: Delivery;
      event: Event;
      endpoint: WebhookEndpoint;
    };

interface LockedDeliveryRow {
  id: string;
  status: DeliveryStatus;
  attempt_count: number;
  max_attempts: number;
  updated_at: Date;
}

export const deliveryRepository = {
  async listByUser(
    userId: string,
    filters: {
      status?: DeliveryStatus;
      endpointId?: string;
      eventId?: string;
      page: number;
      limit: number;
    },
  ) {
    const where: Prisma.DeliveryWhereInput = {
      userId,
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.endpointId ? { endpointId: filters.endpointId } : {}),
      ...(filters.eventId ? { eventId: filters.eventId } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.delivery.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (filters.page - 1) * filters.limit,
        take: filters.limit,
        include: {
          event: {
            select: {
              id: true,
              eventType: true,
              idempotencyKey: true,
              createdAt: true,
            },
          },
          endpoint: {
            select: {
              id: true,
              url: true,
              description: true,
              isActive: true,
            },
          },
        },
      }),
      prisma.delivery.count({ where }),
    ]);

    return { items, total };
  },

  async findByIdAndUser(id: string, userId: string) {
    return prisma.delivery.findFirst({
      where: { id, userId },
      include: {
        event: {
          select: {
            id: true,
            eventType: true,
            payload: true,
            idempotencyKey: true,
            createdAt: true,
          },
        },
        endpoint: {
          select: {
            id: true,
            url: true,
            description: true,
            eventTypes: true,
            isActive: true,
            createdAt: true,
          },
        },
        attempts: {
          orderBy: { attemptNumber: 'asc' },
        },
      },
    });
  },

  async listAttemptsByDeliveryAndUser(
    deliveryId: string,
    userId: string,
  ): Promise<DeliveryAttempt[] | null> {
    const delivery = await prisma.delivery.findFirst({
      where: { id: deliveryId, userId },
      select: { id: true },
    });
    if (!delivery) {
      return null;
    }

    return prisma.deliveryAttempt.findMany({
      where: { deliveryId },
      orderBy: { attemptNumber: 'asc' },
    });
  },

  async prepareManualRetry(
    deliveryId: string,
    userId: string,
    additionalAttempts: number,
  ): Promise<Delivery | null> {
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedDeliveryRow[]>`
        SELECT id, status, attempt_count, max_attempts, updated_at
        FROM deliveries
        WHERE id = ${deliveryId} AND user_id = ${userId}
        FOR UPDATE
      `;

      const row = rows[0];
      if (!row) {
        return null;
      }

      if (row.status === 'SUCCEEDED') {
        throw new ConflictError('Cannot retry a delivery that has already succeeded', 'DELIVERY_ALREADY_SUCCEEDED');
      }

      if (row.status === 'PENDING' || row.status === 'PROCESSING' || row.status === 'RETRYING') {
        throw new ConflictError('Delivery is already queued or in progress', 'DELIVERY_IN_PROGRESS');
      }

      return tx.delivery.update({
        where: { id: row.id },
        data: {
          status: 'PENDING',
          maxAttempts: row.attempt_count + additionalAttempts,
          nextAttemptAt: new Date(),
          completedAt: null,
        },
      });
    });
  },

  async claimForWorker(
    deliveryId: string,
    staleProcessingCutoffMs: number,
  ): Promise<WorkerClaimResult> {
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedDeliveryRow[]>`
        SELECT id, status, attempt_count, max_attempts, updated_at
        FROM deliveries
        WHERE id = ${deliveryId}
        FOR UPDATE
      `;

      const row = rows[0];
      if (!row) {
        return { kind: 'not_found' };
      }

      if (row.status === 'SUCCEEDED') {
        return { kind: 'already_succeeded' };
      }

      if (row.status === 'FAILED' || row.attempt_count >= row.max_attempts) {
        return { kind: 'already_terminal', status: row.status };
      }

      if (row.status === 'PROCESSING') {
        const ageMs = Date.now() - new Date(row.updated_at).getTime();
        if (ageMs < staleProcessingCutoffMs) {
          return { kind: 'in_progress' };
        }
      }

      const delivery = await tx.delivery.update({
        where: { id: row.id },
        data: {
          status: 'PROCESSING',
          lastAttemptAt: new Date(),
        },
        include: {
          event: true,
          endpoint: true,
        },
      });

      return {
        kind: 'claimed',
        delivery,
        event: delivery.event,
        endpoint: delivery.endpoint,
      };
    });
  },

  async recordAttemptOutcome(params: {
    deliveryId: string;
    succeeded: boolean;
    httpStatus: number | null;
    durationMs: number;
    requestHeaders: Prisma.InputJsonValue;
    responseBody: string | null;
    errorMessage: string | null;
    errorCode: string | null;
    retryable: boolean;
    nextRetryDelayMs: number | null;
  }): Promise<{
    outcome: 'already_succeeded' | 'succeeded' | 'retry' | 'permanent_fail';
    attemptNumber: number;
    deliveryStatus: DeliveryStatus;
  }> {
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedDeliveryRow[]>`
        SELECT id, status, attempt_count, max_attempts, updated_at
        FROM deliveries
        WHERE id = ${params.deliveryId}
        FOR UPDATE
      `;

      const row = rows[0];
      if (!row) {
        throw new Error(`Delivery ${params.deliveryId} disappeared before recording attempt`);
      }

      if (row.status === 'SUCCEEDED') {
        return {
          outcome: 'already_succeeded',
          attemptNumber: row.attempt_count,
          deliveryStatus: 'SUCCEEDED',
        };
      }

      const attemptNumber = row.attempt_count + 1;
      const attemptStatus: AttemptStatus = params.succeeded ? 'SUCCEEDED' : 'FAILED';
      const now = new Date();

      await tx.deliveryAttempt.create({
        data: {
          deliveryId: params.deliveryId,
          attemptNumber,
          status: attemptStatus,
          httpStatus: params.httpStatus,
          durationMs: params.durationMs,
          requestHeaders: params.requestHeaders,
          responseBody: params.responseBody,
          errorMessage: params.errorMessage,
          errorCode: params.errorCode,
          retryable: params.retryable,
          attemptedAt: now,
        },
      });

      let nextStatus: DeliveryStatus;
      let outcome: 'succeeded' | 'retry' | 'permanent_fail';
      let nextAttemptAt: Date | null = null;
      let completedAt: Date | null = null;

      if (params.succeeded) {
        nextStatus = 'SUCCEEDED';
        outcome = 'succeeded';
        completedAt = now;
      } else if (!params.retryable || attemptNumber >= row.max_attempts) {
        nextStatus = 'FAILED';
        outcome = 'permanent_fail';
        completedAt = now;
      } else {
        nextStatus = 'RETRYING';
        outcome = 'retry';
        nextAttemptAt = new Date(now.getTime() + (params.nextRetryDelayMs ?? 0));
      }

      await tx.delivery.update({
        where: { id: params.deliveryId },
        data: {
          status: nextStatus,
          attemptCount: attemptNumber,
          lastAttemptAt: now,
          nextAttemptAt,
          completedAt,
          lastHttpStatus: params.httpStatus,
          lastError: params.succeeded ? null : params.errorMessage,
          lastDurationMs: params.durationMs,
        },
      });

      return {
        outcome,
        attemptNumber,
        deliveryStatus: nextStatus,
      };
    });
  },

  async getAnalyticsForUser(
    userId: string,
    filters: { from?: Date; to?: Date; endpointId?: string },
  ) {
    const dateRange: Prisma.DateTimeFilter | undefined =
      filters.from || filters.to
        ? {
            ...(filters.from ? { gte: filters.from } : {}),
            ...(filters.to ? { lte: filters.to } : {}),
          }
        : undefined;

    const eventWhere: Prisma.EventWhereInput = {
      userId,
      ...(dateRange ? { createdAt: dateRange } : {}),
      ...(filters.endpointId
        ? { deliveries: { some: { endpointId: filters.endpointId, userId } } }
        : {}),
    };

    const deliveryWhere: Prisma.DeliveryWhereInput = {
      userId,
      ...(filters.endpointId ? { endpointId: filters.endpointId } : {}),
      ...(dateRange ? { createdAt: dateRange } : {}),
    };

    const attemptWhere: Prisma.DeliveryAttemptWhereInput = {
      delivery: {
        userId,
        ...(filters.endpointId ? { endpointId: filters.endpointId } : {}),
      },
      ...(dateRange ? { attemptedAt: dateRange } : {}),
    };

    const [totalEvents, groupedDeliveries, attemptAggregates] = await Promise.all([
      prisma.event.count({ where: eventWhere }),
      prisma.delivery.groupBy({
        by: ['status'],
        where: deliveryWhere,
        _count: { _all: true },
      }),
      prisma.deliveryAttempt.aggregate({
        where: attemptWhere,
        _avg: { durationMs: true },
        _count: { _all: true },
      }),
    ]);

    const statusCounts: Record<DeliveryStatus, number> = {
      PENDING: 0,
      PROCESSING: 0,
      RETRYING: 0,
      SUCCEEDED: 0,
      FAILED: 0,
    };

    for (const group of groupedDeliveries) {
      statusCounts[group.status] = group._count._all;
    }

    const successfulDeliveries = statusCounts.SUCCEEDED;
    const failedDeliveries = statusCounts.FAILED;
    const pendingDeliveries =
      statusCounts.PENDING + statusCounts.PROCESSING + statusCounts.RETRYING;
    const totalDeliveries = successfulDeliveries + failedDeliveries + pendingDeliveries;

    const successPercentage =
      totalDeliveries > 0
        ? Number(((successfulDeliveries / totalDeliveries) * 100).toFixed(2))
        : 0;

    const averageDeliveryDurationMs =
      attemptAggregates._avg.durationMs !== null
        ? Number(attemptAggregates._avg.durationMs.toFixed(2))
        : 0;

    return {
      totalEvents,
      totalDeliveries,
      successfulDeliveries,
      failedDeliveries,
      pendingDeliveries,
      successPercentage,
      averageDeliveryDurationMs,
      totalAttempts: attemptAggregates._count._all,
      statusBreakdown: statusCounts,
    };
  },
};
