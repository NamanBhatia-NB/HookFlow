import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const booleanFromEnv = z
  .enum(['true', 'false', '1', '0'])
  .transform((val) => val === 'true' || val === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  WEBHOOK_SECRET_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'WEBHOOK_SECRET_ENCRYPTION_KEY must be 64 hex chars (32 bytes)'),

  JSON_BODY_LIMIT: z.string().default('256kb'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(120),

  WEBHOOK_QUEUE_NAME: z.string().min(1).default('webhook-deliveries'),
  WEBHOOK_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(10),
  WEBHOOK_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  WEBHOOK_RETRY_BASE_DELAY_MS: z.coerce.number().int().min(50).default(2000),
  WEBHOOK_RETRY_MAX_DELAY_MS: z.coerce.number().int().min(100).default(300_000),
  WEBHOOK_DELIVERY_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(10_000),
  WEBHOOK_MAX_RESPONSE_BODY_BYTES: z.coerce.number().int().min(256).max(65_536).default(4096),

  ALLOW_LOCALHOST_WEBHOOKS: booleanFromEnv.default('false'),
  ALLOW_HTTP_WEBHOOKS: booleanFromEnv.optional(),
});

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  isTest: boolean;
  port: number;
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  corsOrigin: string;
  databaseUrl: string;
  redisUrl: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  webhookSecretEncryptionKey: Buffer;
  jsonBodyLimit: string;
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
  webhookQueueName: string;
  webhookWorkerConcurrency: number;
  retry: {
    maxAttempts: number;
    baseDelayMs: number;
    maxDelayMs: number;
  };
  delivery: {
    timeoutMs: number;
    maxResponseBodyBytes: number;
  };
  ssrf: {
    allowLocalhost: boolean;
    allowHttp: boolean;
  };
}

export function loadConfig(rawEnv: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const data = parsed.data;
  const isProduction = data.NODE_ENV === 'production';

  // Enforce development/test-only localhost allowance even if env flag is accidentally set in prod
  const allowLocalhost = !isProduction && data.ALLOW_LOCALHOST_WEBHOOKS;
  const allowHttp = data.ALLOW_HTTP_WEBHOOKS ?? !isProduction;

  return {
    nodeEnv: data.NODE_ENV,
    isProduction,
    isTest: data.NODE_ENV === 'test',
    port: data.PORT,
    logLevel: data.LOG_LEVEL,
    corsOrigin: data.CORS_ORIGIN,
    databaseUrl: data.DATABASE_URL,
    redisUrl: data.REDIS_URL,
    jwtSecret: data.JWT_SECRET,
    jwtExpiresIn: data.JWT_EXPIRES_IN,
    webhookSecretEncryptionKey: Buffer.from(data.WEBHOOK_SECRET_ENCRYPTION_KEY, 'hex'),
    jsonBodyLimit: data.JSON_BODY_LIMIT,
    rateLimitWindowMs: data.RATE_LIMIT_WINDOW_MS,
    rateLimitMaxRequests: data.RATE_LIMIT_MAX_REQUESTS,
    webhookQueueName: data.WEBHOOK_QUEUE_NAME,
    webhookWorkerConcurrency: data.WEBHOOK_WORKER_CONCURRENCY,
    retry: {
      maxAttempts: data.WEBHOOK_MAX_ATTEMPTS,
      baseDelayMs: data.WEBHOOK_RETRY_BASE_DELAY_MS,
      maxDelayMs: data.WEBHOOK_RETRY_MAX_DELAY_MS,
    },
    delivery: {
      timeoutMs: data.WEBHOOK_DELIVERY_TIMEOUT_MS,
      maxResponseBodyBytes: data.WEBHOOK_MAX_RESPONSE_BODY_BYTES,
    },
    ssrf: {
      allowLocalhost,
      allowHttp,
    },
  };
}

export const config: AppConfig = loadConfig();
