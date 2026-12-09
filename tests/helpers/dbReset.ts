import { prisma } from '../../src/config/prisma';
import { getWebhookQueue } from '../../src/queues/webhook.queue';

export async function resetDatabaseAndQueue(): Promise<void> {
  const queue = getWebhookQueue();
  await queue.obliterate({ force: true });

  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "delivery_attempts",
      "deliveries",
      "events",
      "webhook_endpoints",
      "api_keys",
      "users"
    RESTART IDENTITY CASCADE
  `);
}

export async function waitForCondition<T>(
  checkFn: () => Promise<T | null | false | undefined>,
  timeoutMs = 15_000,
  intervalMs = 50,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await checkFn();
    if (result) {
      return result;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Condition was not met within ${timeoutMs}ms`);
}
