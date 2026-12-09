import { Request, Response } from 'express';
import { getAuthContext } from '../middleware/auth.middleware';
import { deliveryService } from '../services/delivery.service';
import { ListDeliveriesQuery } from '../validators/delivery.validator';

export const deliveryController = {
  async list(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const result = await deliveryService.listDeliveries(
      auth.userId,
      req.query as unknown as ListDeliveriesQuery,
    );
    res.status(200).json(result);
  },

  async getById(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const { id } = req.params as { id: string };
    const delivery = await deliveryService.getDeliveryDetails(auth.userId, id);
    res.status(200).json({ delivery });
  },

  async listAttempts(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const { id } = req.params as { id: string };
    const attempts = await deliveryService.getDeliveryAttempts(auth.userId, id);
    res.status(200).json({ data: attempts });
  },

  async retry(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const { id } = req.params as { id: string };
    const delivery = await deliveryService.retryDelivery(auth.userId, id);
    res.status(202).json({
      message: 'Delivery scheduled for manual retry',
      delivery,
    });
  },
};
