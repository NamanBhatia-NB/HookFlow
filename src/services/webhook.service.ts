import { config } from '../config/env';
import { SafeWebhookEndpoint, webhookRepository } from '../repositories/webhook.repository';
import { encryptSecret, generateWebhookSecret, getSecretPrefix } from '../utils/crypto';
import { NotFoundError } from '../utils/errors';
import { assertSafeWebhookUrl } from '../utils/ssrf';
import { CreateWebhookInput, UpdateWebhookInput } from '../validators/webhook.validator';

function formatEndpoint(endpoint: SafeWebhookEndpoint) {
  return {
    id: endpoint.id,
    url: endpoint.url,
    description: endpoint.description,
    event_types: endpoint.eventTypes,
    secret_prefix: endpoint.secretPrefix,
    is_active: endpoint.isActive,
    created_at: endpoint.createdAt,
    updated_at: endpoint.updatedAt,
  };
}

export const webhookService = {
  async registerEndpoint(userId: string, input: CreateWebhookInput) {
    await assertSafeWebhookUrl(input.url, config.ssrf);

    const signingSecret = generateWebhookSecret();
    const secretPrefix = getSecretPrefix(signingSecret);
    const signingSecretEncrypted = encryptSecret(signingSecret, config.webhookSecretEncryptionKey);

    const endpoint = await webhookRepository.create({
      userId,
      url: input.url,
      description: input.description,
      eventTypes: input.event_types,
      signingSecretEncrypted,
      secretPrefix,
      isActive: input.is_active,
    });

    return {
      endpoint: formatEndpoint(endpoint),
      signing_secret: signingSecret,
    };
  },

  async listEndpoints(userId: string) {
    const endpoints = await webhookRepository.listByUser(userId);
    return endpoints.map(formatEndpoint);
  },

  async getEndpoint(userId: string, endpointId: string) {
    const endpoint = await webhookRepository.findByIdAndUser(endpointId, userId);
    if (!endpoint) {
      throw new NotFoundError('Webhook endpoint not found');
    }
    return formatEndpoint(endpoint);
  },

  async updateEndpoint(userId: string, endpointId: string, input: UpdateWebhookInput) {
    if (input.url !== undefined) {
      await assertSafeWebhookUrl(input.url, config.ssrf);
    }

    const updated = await webhookRepository.updateByIdAndUser(endpointId, userId, {
      ...(input.url !== undefined ? { url: input.url } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.event_types !== undefined ? { eventTypes: input.event_types } : {}),
      ...(input.is_active !== undefined ? { isActive: input.is_active } : {}),
    });

    if (!updated) {
      throw new NotFoundError('Webhook endpoint not found');
    }

    return formatEndpoint(updated);
  },

  async setEndpointActive(userId: string, endpointId: string, isActive: boolean) {
    const updated = await webhookRepository.updateByIdAndUser(endpointId, userId, { isActive });
    if (!updated) {
      throw new NotFoundError('Webhook endpoint not found');
    }
    return formatEndpoint(updated);
  },

  async rotateSigningSecret(userId: string, endpointId: string) {
    const signingSecret = generateWebhookSecret();
    const secretPrefix = getSecretPrefix(signingSecret);
    const signingSecretEncrypted = encryptSecret(signingSecret, config.webhookSecretEncryptionKey);

    const updated = await webhookRepository.updateByIdAndUser(endpointId, userId, {
      signingSecretEncrypted,
      secretPrefix,
    });

    if (!updated) {
      throw new NotFoundError('Webhook endpoint not found');
    }

    return {
      endpoint: formatEndpoint(updated),
      signing_secret: signingSecret,
    };
  },

  async deleteEndpoint(userId: string, endpointId: string) {
    const deleted = await webhookRepository.deleteByIdAndUser(endpointId, userId);
    if (!deleted) {
      throw new NotFoundError('Webhook endpoint not found');
    }
  },
};
