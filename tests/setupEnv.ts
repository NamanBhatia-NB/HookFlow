process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://hookflow:hookflow_dev_password@localhost:5432/hookflow_test?schema=public';
process.env.REDIS_URL = process.env.TEST_REDIS_URL || 'redis://localhost:6379/1';
process.env.WEBHOOK_QUEUE_NAME = 'webhook-deliveries-test';
process.env.JWT_SECRET = 'test-jwt-secret-at-least-thirty-two-characters-long';
process.env.WEBHOOK_SECRET_ENCRYPTION_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.WEBHOOK_MAX_ATTEMPTS = '3';
process.env.WEBHOOK_RETRY_BASE_DELAY_MS = '100';
process.env.WEBHOOK_RETRY_MAX_DELAY_MS = '1000';
process.env.WEBHOOK_DELIVERY_TIMEOUT_MS = '1500';
process.env.ALLOW_LOCALHOST_WEBHOOKS = 'true';
process.env.ALLOW_HTTP_WEBHOOKS = 'true';
process.env.RATE_LIMIT_MAX_REQUESTS = '1000';
