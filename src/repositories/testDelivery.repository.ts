import { Prisma, TestDelivery } from '@prisma/client';
import { prisma } from '../config/prisma';

export const testDeliveryRepository = {
  async create(data: {
    userId: string;
    endpointId: string;
    eventType: string;
    payload: Prisma.InputJsonValue;
    headers?: Prisma.InputJsonValue;
    signatureValid: boolean;
  }): Promise<TestDelivery> {
    return prisma.testDelivery.create({ data });
  },

  async listByEndpoint(endpointId: string, limit = 50): Promise<TestDelivery[]> {
    await this.cleanupOld(1);
    return prisma.testDelivery.findMany({
      where: { endpointId },
      orderBy: { receivedAt: 'desc' },
      take: limit,
    });
  },

  async listByUser(userId: string, limit = 100): Promise<TestDelivery[]> {
    return prisma.testDelivery.findMany({
      where: { userId },
      orderBy: { receivedAt: 'desc' },
      take: limit,
    });
  },

  async cleanupOld(days: number): Promise<void> {
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    await prisma.testDelivery.deleteMany({
      where: { receivedAt: { lt: cutoff } },
    });
  },
};
