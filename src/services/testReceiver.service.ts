import { Prisma } from "@prisma/client";
import { config } from "../config/env";
import { decryptSecret, verifyWebhookSignature } from "../utils/crypto";
import { testDeliveryRepository } from "../repositories/testDelivery.repository";
import { webhookRepository } from "../repositories/webhook.repository";

export const testReceiverService = {
  async receiveTestWebhook(
    endpointId: string,
    payload: unknown,
    headers: Record<string, string | string[] | undefined>,
    rawBody: string
  ): Promise<{ deliveryId: string; signatureValid: boolean }> {
    const endpoint = await webhookRepository.findById(endpointId);
    if (!endpoint) {
      throw new Error("Endpoint not found");
    }

    const signatureHeader = Array.isArray(headers["x-hookflow-signature"])
      ? headers["x-hookflow-signature"][0]
      : headers["x-hookflow-signature"];

    let signatureValid = false;
    if (signatureHeader && typeof signatureHeader === "string") {
      const signingSecret = decryptSecret(
        endpoint.signingSecretEncrypted,
        config.webhookSecretEncryptionKey
      );
      signatureValid = verifyWebhookSignature(signingSecret, rawBody, signatureHeader);
    }

    const eventTypeHeader = Array.isArray(headers["x-hookflow-event-type"])
      ? headers["x-hookflow-event-type"][0]
      : headers["x-hookflow-event-type"];

    const delivery = await testDeliveryRepository.create({
      userId: endpoint.userId,
      endpointId: endpoint.id,
      eventType: eventTypeHeader || "unknown",
      payload: payload as Prisma.InputJsonValue,
      headers: headers as Prisma.InputJsonValue,
      signatureValid,
    });

    return { deliveryId: delivery.id, signatureValid };
  },

  async getTestDeliveries(endpointId: string, limit = 50) {
    return testDeliveryRepository.listByEndpoint(endpointId, limit);
  },
};
