import { computeExponentialBackoffMs } from '../../src/queues/webhook.queue';
import { isRetryableHttpStatus } from '../../src/services/webhookSender.service';

describe('retry strategy and status classification', () => {
  test('computeExponentialBackoffMs grows exponentially and caps at maxDelayMs', () => {
    expect(computeExponentialBackoffMs(1, 2000, 10000)).toBe(2000);
    expect(computeExponentialBackoffMs(2, 2000, 10000)).toBe(4000);
    expect(computeExponentialBackoffMs(3, 2000, 10000)).toBe(8000);
    expect(computeExponentialBackoffMs(4, 2000, 10000)).toBe(10000);
    expect(computeExponentialBackoffMs(5, 2000, 10000)).toBe(10000);
  });

  test('isRetryableHttpStatus retries 5xx and 429 but not ordinary 4xx or 2xx', () => {
    expect(isRetryableHttpStatus(500)).toBe(true);
    expect(isRetryableHttpStatus(502)).toBe(true);
    expect(isRetryableHttpStatus(503)).toBe(true);
    expect(isRetryableHttpStatus(504)).toBe(true);
    expect(isRetryableHttpStatus(429)).toBe(true);

    expect(isRetryableHttpStatus(400)).toBe(false);
    expect(isRetryableHttpStatus(401)).toBe(false);
    expect(isRetryableHttpStatus(403)).toBe(false);
    expect(isRetryableHttpStatus(404)).toBe(false);
    expect(isRetryableHttpStatus(422)).toBe(false);
    expect(isRetryableHttpStatus(200)).toBe(false);
    expect(isRetryableHttpStatus(202)).toBe(false);
  });
});
