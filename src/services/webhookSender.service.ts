import http from 'http';
import https from 'https';
import { Prisma } from '@prisma/client';
import { config } from '../config/env';
import { decryptSecret, signWebhookPayload } from '../utils/crypto';
import { SsrfBlockedError } from '../utils/errors';
import {
  assertSafeWebhookUrl,
  createSsrfSafeLookup,
  SsrfPolicy,
  validateUrlSyntaxAndHost,
} from '../utils/ssrf';

export interface WebhookSendInput {
  deliveryId: string;
  eventId: string;
  eventType: string;
  payload: Prisma.JsonValue;
  url: string;
  signingSecretEncrypted: string;
  timeoutMs?: number;
  maxResponseBodyBytes?: number;
  ssrfPolicy?: SsrfPolicy;
}

export interface WebhookSendResult {
  succeeded: boolean;
  httpStatus: number | null;
  durationMs: number;
  requestHeaders: Record<string, string>;
  responseBody: string | null;
  errorMessage: string | null;
  errorCode: string | null;
  retryable: boolean;
}

export function isRetryableHttpStatus(statusCode: number): boolean {
  return statusCode === 429 || (statusCode >= 500 && statusCode <= 599);
}

function truncateResponseBody(chunks: Buffer[], maxBytes: number): string | null {
  if (chunks.length === 0) return null;
  const combined = Buffer.concat(chunks);
  if (combined.length === 0) return null;
  if (combined.length <= maxBytes) {
    return combined.toString('utf8');
  }
  return `${combined.subarray(0, maxBytes).toString('utf8')}... [truncated]`;
}

export async function sendWebhookHttpRequest(input: WebhookSendInput): Promise<WebhookSendResult> {
  const timeoutMs = input.timeoutMs ?? config.delivery.timeoutMs;
  const maxResponseBodyBytes = input.maxResponseBodyBytes ?? config.delivery.maxResponseBodyBytes;
  const ssrfPolicy = input.ssrfPolicy ?? config.ssrf;

  const signingSecret = decryptSecret(
    input.signingSecretEncrypted,
    config.webhookSecretEncryptionKey,
  );

  const timestampSec = Math.floor(Date.now() / 1000);
  const bodyPayload = JSON.stringify({
    id: input.eventId,
    delivery_id: input.deliveryId,
    event_type: input.eventType,
    timestamp: new Date(timestampSec * 1000).toISOString(),
    payload: input.payload,
  });

  const { headerValue: signatureHeader } = signWebhookPayload(
    signingSecret,
    timestampSec,
    bodyPayload,
  );

  const outboundHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(bodyPayload, 'utf8')),
    'User-Agent': 'HookFlow-Webhook/1.0',
    'X-HookFlow-Event-Id': input.eventId,
    'X-HookFlow-Delivery-Id': input.deliveryId,
    'X-HookFlow-Event-Type': input.eventType,
    'X-HookFlow-Timestamp': String(timestampSec),
    'X-HookFlow-Signature': signatureHeader,
  };

  // Safe copy for persistence (do not persist raw signature digest beyond prefix/timestamp if sensitive)
  const loggedHeaders: Record<string, string> = {
    'Content-Type': outboundHeaders['Content-Type']!,
    'User-Agent': outboundHeaders['User-Agent']!,
    'X-HookFlow-Event-Id': outboundHeaders['X-HookFlow-Event-Id']!,
    'X-HookFlow-Delivery-Id': outboundHeaders['X-HookFlow-Delivery-Id']!,
    'X-HookFlow-Event-Type': outboundHeaders['X-HookFlow-Event-Type']!,
    'X-HookFlow-Timestamp': outboundHeaders['X-HookFlow-Timestamp']!,
    'X-HookFlow-Signature': `t=${timestampSec},v1=[HMAC-SHA256]`,
  };

  const startedAt = performance.now();

  let parsedUrl: URL;
  try {
    parsedUrl = validateUrlSyntaxAndHost(input.url, ssrfPolicy);
  } catch (err) {
    const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
    return {
      succeeded: false,
      httpStatus: null,
      durationMs,
      requestHeaders: loggedHeaders,
      responseBody: null,
      errorMessage: err instanceof Error ? err.message : 'Invalid destination URL',
      errorCode: err instanceof SsrfBlockedError ? 'SSRF_BLOCKED' : 'INVALID_URL',
      retryable: false,
    };
  }

  return new Promise<WebhookSendResult>((resolve) => {
    let settled = false;
    let timedOut = false;

    const finish = (result: WebhookSendResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const transport = parsedUrl.protocol === 'https:' ? https : http;
    const safeLookup = createSsrfSafeLookup(ssrfPolicy);

    const req = transport.request(
      parsedUrl,
      {
        method: 'POST',
        headers: outboundHeaders,
        lookup: safeLookup as unknown as http.RequestOptions['lookup'],
      },
      (res) => {
        const statusCode = res.statusCode ?? 0;
        const chunks: Buffer[] = [];
        let collectedBytes = 0;

        res.on('data', (chunk: Buffer) => {
          if (collectedBytes <= maxResponseBodyBytes) {
            chunks.push(chunk);
            collectedBytes += chunk.length;
          }
        });

        res.on('end', async () => {
          clearTimeout(timeoutHandle);
          const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
          const responseBody = truncateResponseBody(chunks, maxResponseBodyBytes);

          if (statusCode >= 200 && statusCode < 300) {
            finish({
              succeeded: true,
              httpStatus: statusCode,
              durationMs,
              requestHeaders: loggedHeaders,
              responseBody,
              errorMessage: null,
              errorCode: null,
              retryable: false,
            });
            return;
          }

          // Never automatically follow redirects; also explicitly verify whether redirect target was unsafe
          if (statusCode >= 300 && statusCode < 400) {
            const location = res.headers.location;
            let errorCode = 'HTTP_REDIRECT_BLOCKED';
            let errorMessage = `Webhook received HTTP ${statusCode} redirect, which is not followed`;

            if (typeof location === 'string' && location.length > 0) {
              try {
                const redirectTarget = new URL(location, parsedUrl).toString();
                await assertSafeWebhookUrl(redirectTarget, ssrfPolicy);
              } catch (ssrfErr) {
                errorCode = 'SSRF_REDIRECT_BLOCKED';
                errorMessage =
                  ssrfErr instanceof Error
                    ? `Blocked redirect to unsafe destination: ${ssrfErr.message}`
                    : 'Blocked redirect to unsafe destination';
              }
            }

            finish({
              succeeded: false,
              httpStatus: statusCode,
              durationMs,
              requestHeaders: loggedHeaders,
              responseBody,
              errorMessage,
              errorCode,
              retryable: false,
            });
            return;
          }

          const retryable = isRetryableHttpStatus(statusCode);
          const errorCode =
            statusCode === 429
              ? 'HTTP_429'
              : statusCode >= 500
                ? 'HTTP_5XX'
                : 'HTTP_4XX';

          finish({
            succeeded: false,
            httpStatus: statusCode,
            durationMs,
            requestHeaders: loggedHeaders,
            responseBody,
            errorMessage: `Webhook endpoint responded with HTTP ${statusCode}`,
            errorCode,
            retryable,
          });
        });

        res.on('error', (err) => {
          clearTimeout(timeoutHandle);
          const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
          finish({
            succeeded: false,
            httpStatus: statusCode || null,
            durationMs,
            requestHeaders: loggedHeaders,
            responseBody: truncateResponseBody(chunks, maxResponseBodyBytes),
            errorMessage: err.message || 'Response stream error',
            errorCode: 'RESPONSE_ERROR',
            retryable: true,
          });
        });
      },
    );

    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      req.destroy(new Error(`Webhook request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    req.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timeoutHandle);
      const durationMs = Math.max(1, Math.round(performance.now() - startedAt));

      if (err instanceof SsrfBlockedError) {
        finish({
          succeeded: false,
          httpStatus: null,
          durationMs,
          requestHeaders: loggedHeaders,
          responseBody: null,
          errorMessage: err.message,
          errorCode: 'SSRF_BLOCKED',
          retryable: false,
        });
        return;
      }

      if (timedOut) {
        finish({
          succeeded: false,
          httpStatus: null,
          durationMs,
          requestHeaders: loggedHeaders,
          responseBody: null,
          errorMessage: `Webhook request timed out after ${timeoutMs}ms`,
          errorCode: 'TIMEOUT',
          retryable: true,
        });
        return;
      }

      finish({
        succeeded: false,
        httpStatus: null,
        durationMs,
        requestHeaders: loggedHeaders,
        responseBody: null,
        errorMessage: err.message || 'Network delivery error',
        errorCode: err.code || 'NETWORK_ERROR',
        retryable: true,
      });
    });

    req.write(bodyPayload);
    req.end();
  });
}
