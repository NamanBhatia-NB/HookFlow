import { Request, Response } from 'express';
import { getAuthContext } from '../middleware/auth.middleware';
import { deliveryService } from '../services/delivery.service';
import { AnalyticsQuery } from '../validators/delivery.validator';

export const analyticsController = {
  async getSummary(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const analytics = await deliveryService.getAnalytics(
      auth.userId,
      req.query as unknown as AnalyticsQuery,
    );
    res.status(200).json({ analytics });
  },
};
