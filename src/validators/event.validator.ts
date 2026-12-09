import { z } from 'zod';

export const publishEventSchema = z.object({
  event_type: z
    .string()
    .trim()
    .min(1, 'event_type is required')
    .max(150, 'event_type must be at most 150 characters')
    .regex(
      /^[a-zA-Z0-9._-]+$/,
      'event_type must contain only letters, numbers, dots, underscores, or hyphens',
    ),
  payload: z.record(z.string(), z.unknown()),
  idempotency_key: z.string().trim().min(1).max(255).optional(),
});

export const listEventsQuerySchema = z.object({
  event_type: z.string().trim().min(1).max(150).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type PublishEventInput = z.infer<typeof publishEventSchema>;
export type ListEventsQuery = z.infer<typeof listEventsQuerySchema>;
