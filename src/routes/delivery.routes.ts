import { Router } from 'express';
import { deliveryController } from '../controllers/delivery.controller';
import { authenticate } from '../middleware/auth.middleware';
import { validateParams, validateQuery } from '../middleware/validate.middleware';
import { asyncHandler } from '../utils/asyncHandler';
import { listDeliveriesQuerySchema } from '../validators/delivery.validator';
import { uuidParamSchema } from '../validators/webhook.validator';

const router = Router();

router.use(authenticate);

router.get('/', validateQuery(listDeliveriesQuerySchema), asyncHandler(deliveryController.list));
router.get('/:id', validateParams(uuidParamSchema), asyncHandler(deliveryController.getById));
router.get(
  '/:id/attempts',
  validateParams(uuidParamSchema),
  asyncHandler(deliveryController.listAttempts),
);
router.post('/:id/retry', validateParams(uuidParamSchema), asyncHandler(deliveryController.retry));

export default router;
