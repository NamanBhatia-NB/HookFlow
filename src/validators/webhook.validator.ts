import { z } from 'zod';

const eventTypeEntrySchema = z
  .string()
  .trim()
  .min(1, 'Event type must not be empty')
  .max(150, 'Event type must be at most 150 characters')
  .refine(
    (val) => val === '*' || /^[a-zA-Z0-9._-]+$/.test(val),
    'Event type must be "*" or contain only letters, numbers, dots, underscores, or hyphens',
  );

export const createWebhookSchema = z.object({
  url: z.string().trim().url('A valid URL is required').max(2048),
  description: z.string().trim().max(500).optional(),
  event_types: z
    .array(eventTypeEntrySchema)
    .min(1, 'At least one event type subscription is required')
    .max(50, 'At most 50 event types per endpoint')
    .transform((arr) => Array.from(new Set(arr))),
  is_active: z.boolean().optional().default(true),
});

export const updateWebhookSchema = z
  .object({
    url: z.string().trim().url('A valid URL is required').max(2048).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    event_types: z
      .array(eventTypeEntrySchema)
      .min(1, 'At least one event type subscription is required')
      .max(50, 'At most 50 event types per endpoint')
      .transform((arr) => Array.from(new Set(arr)))
      .optional(),
    is_active: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.url !== undefined ||
      data.description !== undefined ||
      data.event_types !== undefined ||
      data.is_active !== undefined,
    { message: 'At least one field must be provided for update' },
  );

export const uuidParamSchema = z.object({
  id: z.string().uuid('Invalid resource ID format'),
});

export type CreateWebhookInput = z.infer<typeof createWebhookSchema>;
export type UpdateWebhookInput = z.infer<typeof updateWebhookSchema>;
