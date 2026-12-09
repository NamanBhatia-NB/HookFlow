import pino from 'pino';
import { config } from './env';

export const logger = pino({
  level: config.isTest ? 'silent' : config.logLevel,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-api-key"]',
      '*.password',
      '*.passwordHash',
      '*.signingSecret',
      '*.signingSecretEncrypted',
      '*.apiKey',
      '*.keyHash',
    ],
    censor: '[REDACTED]',
  },
});
