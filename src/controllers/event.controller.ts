import { Request, Response } from 'express';
import { getAuthContext } from '../middleware/auth.middleware';
import { eventService } from '../services/event.service';
import { ListEventsQuery, PublishEventInput } from '../validators/event.validator';

export const eventController = {
  async publish(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const headerIdempotencyKey = req.header('idempotency-key')?.trim() || undefined;
    const result = await eventService.publishEvent(
      auth.userId,
      req.body as PublishEventInput,
      headerIdempotencyKey,
    );

    res.status(result.duplicate ? 200 : 202).json({
      event_id: result.event.id,
      status: result.status,
      duplicate: result.duplicate,
      event: result.event,
    });
  },

  async list(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const result = await eventService.listEvents(
      auth.userId,
      req.query as unknown as ListEventsQuery,
    );
    res.status(200).json(result);
  },

  async getById(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const { id } = req.params as { id: string };
    const event = await eventService.getEvent(auth.userId, id);
    res.status(200).json({ event });
  },
};
