import { Router } from 'express';
import { eventController } from '../controllers/event.controller';
import { authenticate } from '../middleware/auth.middleware';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.middleware';
import { asyncHandler } from '../utils/asyncHandler';
import { listEventsQuerySchema, publishEventSchema } from '../validators/event.validator';
import { uuidParamSchema } from '../validators/webhook.validator';

const router = Router();

router.use(authenticate);

router.post('/', validateBody(publishEventSchema), asyncHandler(eventController.publish));
router.get('/', validateQuery(listEventsQuerySchema), asyncHandler(eventController.list));
router.get('/:id', validateParams(uuidParamSchema), asyncHandler(eventController.getById));

export default router;
