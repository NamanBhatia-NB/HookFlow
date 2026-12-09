import { NextFunction, Request, Response } from 'express';
import { authService } from '../services/auth.service';
import { AuthenticatedContext, AuthenticatedRequest } from '../types';
import { UnauthorizedError } from '../utils/errors';

const API_KEY_PREFIX = 'hf_';

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const apiKeyHeader = req.header('x-api-key')?.trim();
    if (apiKeyHeader) {
      (req as AuthenticatedRequest).auth = await authService.authenticateApiKey(apiKeyHeader);
      next();
      return;
    }

    const authHeader = req.header('authorization')?.trim();
    if (authHeader) {
      const [scheme, token] = authHeader.split(/\s+/, 2);
      if (scheme?.toLowerCase() === 'bearer' && token) {
        if (token.startsWith(API_KEY_PREFIX)) {
          (req as AuthenticatedRequest).auth = await authService.authenticateApiKey(token);
        } else {
          (req as AuthenticatedRequest).auth = await authService.authenticateJwt(token);
        }
        next();
        return;
      }
    }

    throw new UnauthorizedError('Missing authentication credentials (provide X-API-Key or Bearer token)');
  } catch (error) {
    next(error);
  }
}

export function getAuthContext(req: Request): AuthenticatedContext {
  const auth = (req as AuthenticatedRequest).auth;
  if (!auth) {
    throw new UnauthorizedError('Authentication required');
  }
  return auth;
}
