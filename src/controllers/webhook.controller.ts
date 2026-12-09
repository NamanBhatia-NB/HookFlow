import { Request, Response } from 'express';
import { getAuthContext } from '../middleware/auth.middleware';
import { webhookService } from '../services/webhook.service';
import { CreateWebhookInput, UpdateWebhookInput } from '../validators/webhook.validator';

export const webhookController = {
  async create(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const result = await webhookService.registerEndpoint(
      auth.userId,
      req.body as CreateWebhookInput,
    );
    res.status(201).json({
      ...result,
      notice: 'Store this signing secret securely now. It will not be shown again.',
    });
  },

  async list(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const endpoints = await webhookService.listEndpoints(auth.userId);
    res.status(200).json({ data: endpoints });
  },

  async getById(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const { id } = req.params as { id: string };
    const endpoint = await webhookService.getEndpoint(auth.userId, id);
    res.status(200).json({ endpoint });
  },

  async update(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const { id } = req.params as { id: string };
    const endpoint = await webhookService.updateEndpoint(
      auth.userId,
      id,
      req.body as UpdateWebhookInput,
    );
    res.status(200).json({ endpoint });
  },

  async enable(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const { id } = req.params as { id: string };
    const endpoint = await webhookService.setEndpointActive(auth.userId, id, true);
    res.status(200).json({ endpoint });
  },

  async disable(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const { id } = req.params as { id: string };
    const endpoint = await webhookService.setEndpointActive(auth.userId, id, false);
    res.status(200).json({ endpoint });
  },

  async rotateSecret(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const { id } = req.params as { id: string };
    const result = await webhookService.rotateSigningSecret(auth.userId, id);
    res.status(200).json({
      ...result,
      notice: 'Store this new signing secret securely now. It will not be shown again.',
    });
  },

  async remove(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const { id } = req.params as { id: string };
    await webhookService.deleteEndpoint(auth.userId, id);
    res.status(204).send();
  },
};
