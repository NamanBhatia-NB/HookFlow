import { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodSchema } from 'zod';
import { ValidationError } from '../utils/errors';

function formatZodIssues(issues: Array<{ path: (string | number)[]; message: string; code: string }>) {
  return issues.map((issue) => ({
    path: issue.path.join('.') || 'body',
    message: issue.message,
    code: issue.code,
  }));
}

export function validateBody<T>(schema: ZodSchema<T>): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      next(new ValidationError('Request body validation failed', formatZodIssues(result.error.issues)));
      return;
    }
    req.body = result.data;
    next();
  };
}

export function validateQuery<T>(schema: ZodSchema<T>): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      next(new ValidationError('Query parameter validation failed', formatZodIssues(result.error.issues)));
      return;
    }
    req.query = result.data as unknown as Request['query'];
    next();
  };
}

export function validateParams<T>(schema: ZodSchema<T>): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.params);
    if (!result.success) {
      next(new ValidationError('Route parameter validation failed', formatZodIssues(result.error.issues)));
      return;
    }
    req.params = result.data as unknown as Request['params'];
    next();
  };
}
