import { Prisma, WebhookEndpoint } from "@prisma/client";
import { prisma } from "../config/prisma";

export type SafeWebhookEndpoint = Omit<WebhookEndpoint, "signingSecretEncrypted">;

const safeWebhookSelect = {
  id: true,
  userId: true,
  url: true,
  description: true,
  eventTypes: true,
  secretPrefix: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const webhookRepository = {
  async create(data: {
    userId: string;
    url: string;
    description?: string;
    eventTypes: string[];
    signingSecretEncrypted: string;
    secretPrefix: string;
    isActive: boolean;
  }): Promise<SafeWebhookEndpoint> {
    return prisma.webhookEndpoint.create({
      data,
      select: safeWebhookSelect,
    });
  },

  async findById(id: string): Promise<WebhookEndpoint | null> {
    return prisma.webhookEndpoint.findUnique({
      where: { id },
    });
  },

  async findByIdAndUser(id: string, userId: string): Promise<SafeWebhookEndpoint | null> {
    return prisma.webhookEndpoint.findFirst({
      where: { id, userId },
      select: safeWebhookSelect,
    });
  },

  async listByUser(userId: string): Promise<SafeWebhookEndpoint[]> {
    return prisma.webhookEndpoint.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: safeWebhookSelect,
    });
  },

  async updateByIdAndUser(
    id: string,
    userId: string,
    data: {
      url?: string;
      description?: string | null;
      eventTypes?: string[];
      isActive?: boolean;
      signingSecretEncrypted?: string;
      secretPrefix?: string;
    },
  ): Promise<SafeWebhookEndpoint | null> {
    const existing = await prisma.webhookEndpoint.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!existing) {
      return null;
    }

    return prisma.webhookEndpoint.update({
      where: { id: existing.id },
      data,
      select: safeWebhookSelect,
    });
  },

  async deleteByIdAndUser(id: string, userId: string): Promise<boolean> {
    const result = await prisma.webhookEndpoint.deleteMany({
      where: { id, userId },
    });
    return result.count > 0;
  },
};
