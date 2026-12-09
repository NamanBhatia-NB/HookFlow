import { Router } from 'express';
import { webhookController } from '../controllers/webhook.controller';
import { authenticate } from '../middleware/auth.middleware';
import { validateBody, validateParams } from '../middleware/validate.middleware';
import { asyncHandler } from '../utils/asyncHandler';
import {
  createWebhookSchema,
  updateWebhookSchema,
  uuidParamSchema,
} from '../validators/webhook.validator';

const router = Router();

router.use(authenticate);

router.post('/', validateBody(createWebhookSchema), asyncHandler(webhookController.create));
router.get('/', asyncHandler(webhookController.list));
router.get('/:id', validateParams(uuidParamSchema), asyncHandler(webhookController.getById));
router.patch(
  '/:id',
  validateParams(uuidParamSchema),
  validateBody(updateWebhookSchema),
  asyncHandler(webhookController.update),
);
router.post('/:id/enable', validateParams(uuidParamSchema), asyncHandler(webhookController.enable));
router.post('/:id/disable', validateParams(uuidParamSchema), asyncHandler(webhookController.disable));
router.post(
  '/:id/rotate-secret',
  validateParams(uuidParamSchema),
  asyncHandler(webhookController.rotateSecret),
);
router.delete('/:id', validateParams(uuidParamSchema), asyncHandler(webhookController.remove));

export default router;
