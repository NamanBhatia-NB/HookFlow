import { DeliveryStatus } from '@prisma/client';
import { z } from 'zod';

export const listDeliveriesQuerySchema = z.object({
  status: z.nativeEnum(DeliveryStatus).optional(),
  endpoint_id: z.string().uuid('endpoint_id must be a valid UUID').optional(),
  event_id: z.string().uuid('event_id must be a valid UUID').optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const analyticsQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  endpoint_id: z.string().uuid('endpoint_id must be a valid UUID').optional(),
});

export type ListDeliveriesQuery = z.infer<typeof listDeliveriesQuerySchema>;
export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;
