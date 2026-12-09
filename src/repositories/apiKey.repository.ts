import { ApiKey } from '@prisma/client';
import { prisma } from '../config/prisma';

export interface ActiveApiKeyWithUser {
  id: string;
  userId: string;
  name: string;
  keyPrefix: string;
  user: {
    id: string;
    email: string;
    name: string;
  };
}

export type PublicApiKey = Omit<ApiKey, 'keyHash'>;

export const apiKeyRepository = {
  async create(data: {
    userId: string;
    name: string;
    keyPrefix: string;
    keyHash: string;
  }): Promise<PublicApiKey> {
    return prisma.apiKey.create({
      data,
      select: {
        id: true,
        userId: true,
        name: true,
        keyPrefix: true,
        lastUsedAt: true,
        revokedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  },

  async findActiveByHash(keyHash: string): Promise<ActiveApiKeyWithUser | null> {
    return prisma.apiKey.findFirst({
      where: {
        keyHash,
        revokedAt: null,
      },
      select: {
        id: true,
        userId: true,
        name: true,
        keyPrefix: true,
        user: {
          select: {
            id: true,
            email: true,
            name: true,
          },
        },
      },
    });
  },

  async touchLastUsed(id: string): Promise<void> {
    await prisma.apiKey.update({
      where: { id },
      data: { lastUsedAt: new Date() },
    });
  },

  async listByUserId(userId: string): Promise<PublicApiKey[]> {
    return prisma.apiKey.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        userId: true,
        name: true,
        keyPrefix: true,
        lastUsedAt: true,
        revokedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  },

  async revokeByIdAndUserId(id: string, userId: string): Promise<PublicApiKey | null> {
    const existing = await prisma.apiKey.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      return null;
    }

    return prisma.apiKey.update({
      where: { id: existing.id },
      data: { revokedAt: existing.revokedAt ?? new Date() },
      select: {
        id: true,
        userId: true,
        name: true,
        keyPrefix: true,
        lastUsedAt: true,
        revokedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  },
};
