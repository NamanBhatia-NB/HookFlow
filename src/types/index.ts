import { Request } from 'express';

export interface AuthenticatedContext {
  userId: string;
  email: string;
  authMethod: 'jwt' | 'api_key';
  apiKeyId?: string;
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthenticatedContext;
}

export interface WebhookDeliveryJobData {
  deliveryId: string;
  manualRetry?: boolean;
}
