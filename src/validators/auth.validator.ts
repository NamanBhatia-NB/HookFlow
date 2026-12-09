import { z } from 'zod';

export const registerSchema = z.object({
  email: z.string().trim().email('Valid email is required').max(255).toLowerCase(),
  name: z.string().trim().min(1, 'Name is required').max(100),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be at most 128 characters'),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z.string().min(1, 'Password is required').max(128),
});

export const createApiKeySchema = z.object({
  name: z.string().trim().min(1, 'API key name is required').max(80).default('Default API Key'),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;
