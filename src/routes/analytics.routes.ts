import { Router } from 'express';
import { analyticsController } from '../controllers/analytics.controller';
import { authenticate } from '../middleware/auth.middleware';
import { validateQuery } from '../middleware/validate.middleware';
import { asyncHandler } from '../utils/asyncHandler';
import { analyticsQuerySchema } from '../validators/delivery.validator';

const router = Router();

router.use(authenticate);

router.get('/', validateQuery(analyticsQuerySchema), asyncHandler(analyticsController.getSummary));

export default router;
