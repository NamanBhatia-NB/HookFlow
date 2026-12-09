import { Prisma, PrismaClient } from '@prisma/client';
import { config } from './env';
import { logger } from './logger';

export const prisma = new PrismaClient({
  datasources: {
    db: {
      url: config.databaseUrl,
    },
  },
  log: config.nodeEnv === 'development' ? ['warn', 'error'] : config.isTest ? [] : ['error'],
});

export function isPrismaUniqueConstraintError(
  error: unknown,
  targetField?: string,
): error is Prisma.PrismaClientKnownRequestError {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  if (!targetField) {
    return true;
  }
  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.includes(targetField);
  }
  if (typeof target === 'string') {
    return target.includes(targetField);
  }
  return false;
}

export async function checkDatabaseHealth(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch (err) {
    logger.error({ err }, 'Database health check failed');
    return false;
  }
}

export async function disconnectPrisma(): Promise<void> {
  await prisma.$disconnect();
}
