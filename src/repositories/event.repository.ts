import { Delivery, Event, Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';

export interface EventWithDeliveries {
  event: Event;
  deliveries: Delivery[];
}

export const eventRepository = {
  async findByIdempotencyKey(
    userId: string,
    idempotencyKey: string,
  ): Promise<(Event & { deliveries: Delivery[] }) | null> {
    return prisma.event.findUnique({
      where: {
        userId_idempotencyKey: {
          userId,
          idempotencyKey,
        },
      },
      include: {
        deliveries: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });
  },

  async createWithDeliveries(params: {
    userId: string;
    eventType: string;
    payload: Prisma.InputJsonValue;
    idempotencyKey?: string;
    requestHash: string;
    maxAttempts: number;
  }): Promise<EventWithDeliveries> {
    return prisma.$transaction(async (tx) => {
      const event = await tx.event.create({
        data: {
          userId: params.userId,
          eventType: params.eventType,
          payload: params.payload,
          idempotencyKey: params.idempotencyKey ?? null,
          requestHash: params.requestHash,
        },
      });

      const matchingEndpoints = await tx.webhookEndpoint.findMany({
        where: {
          userId: params.userId,
          isActive: true,
          eventTypes: {
            hasSome: [params.eventType, '*'],
          },
        },
        select: { id: true },
      });

      if (matchingEndpoints.length === 0) {
        return { event, deliveries: [] };
      }

      const now = new Date();
      const deliveries = await tx.delivery.createManyAndReturn({
        data: matchingEndpoints.map((endpoint) => ({
          userId: params.userId,
          eventId: event.id,
          endpointId: endpoint.id,
          status: 'PENDING',
          attemptCount: 0,
          maxAttempts: params.maxAttempts,
          nextAttemptAt: now,
        })),
      });

      return { event, deliveries };
    });
  },

  async listByUser(
    userId: string,
    filters: { eventType?: string; page: number; limit: number },
  ): Promise<{ items: Array<Event & { _count: { deliveries: number } }>; total: number }> {
    const where: Prisma.EventWhereInput = {
      userId,
      ...(filters.eventType ? { eventType: filters.eventType } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.event.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (filters.page - 1) * filters.limit,
        take: filters.limit,
        include: {
          _count: {
            select: { deliveries: true },
          },
        },
      }),
      prisma.event.count({ where }),
    ]);

    return { items, total };
  },

  async findByIdAndUser(id: string, userId: string) {
    return prisma.event.findFirst({
      where: { id, userId },
      include: {
        deliveries: {
          orderBy: { createdAt: 'asc' },
          include: {
            endpoint: {
              select: {
                id: true,
                url: true,
                description: true,
                isActive: true,
              },
            },
          },
        },
      },
    });
  },
};
