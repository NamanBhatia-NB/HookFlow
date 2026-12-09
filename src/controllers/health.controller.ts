import { Request, Response } from 'express';
import { checkDatabaseHealth } from '../config/prisma';
import { checkRedisHealth } from '../config/redis';

export const healthController = {
  async check(_req: Request, res: Response): Promise<void> {
    const [dbUp, redisUp] = await Promise.all([checkDatabaseHealth(), checkRedisHealth()]);
    const healthy = dbUp && redisUp;

    res.status(healthy ? 200 : 503).json({
      status: healthy ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      checks: {
        database: dbUp ? 'up' : 'down',
        redis: redisUp ? 'up' : 'down',
      },
    });
  },
};
