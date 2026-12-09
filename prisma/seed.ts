import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { config } from '../src/config/env';
import {
  encryptSecret,
  generateApiKey,
  generateWebhookSecret,
  getSecretPrefix,
} from '../src/utils/crypto';

const prisma = new PrismaClient();

async function main() {
  const email = 'demo@hookflow.dev';
  let user = await prisma.user.findUnique({ where: { email } });

  if (!user) {
    const passwordHash = await bcrypt.hash('DemoPass123!', 10);
    user = await prisma.user.create({
      data: {
        email,
        name: 'HookFlow Demo User',
        passwordHash,
      },
    });
    console.log(`Created demo user: ${email} (password: DemoPass123!)`);
  } else {
    console.log(`Demo user already exists: ${email}`);
  }

  const existingKeys = await prisma.apiKey.count({
    where: { userId: user.id, revokedAt: null },
  });

  if (existingKeys === 0) {
    const apiKey = generateApiKey();
    await prisma.apiKey.create({
      data: {
        userId: user.id,
        name: 'Demo CLI Key',
        keyPrefix: apiKey.keyPrefix,
        keyHash: apiKey.keyHash,
      },
    });
    console.log(`Generated demo API key (save this once): ${apiKey.rawKey}`);
  }

  const existingEndpoints = await prisma.webhookEndpoint.count({
    where: { userId: user.id },
  });

  if (existingEndpoints === 0) {
    const secret = generateWebhookSecret();
    await prisma.webhookEndpoint.create({
      data: {
        userId: user.id,
        url: 'http://localhost:4001/webhooks/hookflow',
        description: 'Local demo webhook receiver',
        eventTypes: ['order.created', 'payment.succeeded', 'invoice.failed'],
        signingSecretEncrypted: encryptSecret(secret, config.webhookSecretEncryptionKey),
        secretPrefix: getSecretPrefix(secret),
        isActive: true,
      },
    });
    console.log(`Created demo webhook endpoint -> http://localhost:4001/webhooks/hookflow`);
    console.log(`Demo endpoint signing secret: ${secret}`);
  }
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
