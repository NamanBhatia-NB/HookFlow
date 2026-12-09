import { Router } from 'express';
import { authController } from '../controllers/auth.controller';
import { authenticate } from '../middleware/auth.middleware';
import { validateBody, validateParams } from '../middleware/validate.middleware';
import { asyncHandler } from '../utils/asyncHandler';
import { createApiKeySchema } from '../validators/auth.validator';
import { uuidParamSchema } from '../validators/webhook.validator';

const router = Router();

router.use(authenticate);

router.post('/', validateBody(createApiKeySchema), asyncHandler(authController.createApiKey));
router.get('/', asyncHandler(authController.listApiKeys));
router.delete('/:id', validateParams(uuidParamSchema), asyncHandler(authController.revokeApiKey));

export default router;
