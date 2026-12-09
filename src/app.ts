import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { config } from './config/env';
import { logger } from './config/logger';
import { healthController } from './controllers/health.controller';
import { errorHandler, notFoundHandler } from './middleware/error.middleware';
import { createApiRateLimiter } from './middleware/rateLimit.middleware';
import apiV1Routes from './routes';
import { asyncHandler } from './utils/asyncHandler';

export interface CreateAppOptions {
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
}

export function createApp(options?: CreateAppOptions): express.Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    cors({
      origin:
        config.corsOrigin === '*'
          ? true
          : config.corsOrigin.split(',').map((origin) => origin.trim()),
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Key', 'Idempotency-Key'],
    }),
  );

  if (!config.isTest) {
    app.use(
      pinoHttp({
        logger,
        autoLogging: {
          ignore: (req) => req.url === '/health',
        },
      }),
    );
  }

  app.use(express.json({ limit: config.jsonBodyLimit }));

  app.get('/health', asyncHandler(healthController.check));

  app.use(
    '/api',
    createApiRateLimiter({
      max: options?.rateLimitMax,
      windowMs: options?.rateLimitWindowMs,
    }),
  );

  app.use('/api/v1', apiV1Routes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
