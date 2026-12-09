import { Worker } from 'bullmq';
import net from 'net';
import request from 'supertest';
import { createApp } from '../../src/app';
import { disconnectPrisma, prisma } from '../../src/config/prisma';
import { closeRedisConnections } from '../../src/config/redis';
import { closeWebhookQueue, enqueueDeliveryJob } from '../../src/queues/webhook.queue';
import { WebhookDeliveryJobData } from '../../src/types';
import { verifyWebhookSignature } from '../../src/utils/crypto';
import { createWebhookWorker } from '../../src/workers/webhook.worker';
import { resetDatabaseAndQueue, waitForCondition } from '../helpers/dbReset';
import { MockWebhookReceiver } from '../helpers/mockReceiver';

describe('Worker webhook delivery, HMAC signing, retries & manual retries', () => {
  const app = createApp();
  const receiver = new MockWebhookReceiver();
  let worker: Worker<WebhookDeliveryJobData>;

  beforeAll(async () => {
    await receiver.start();
    worker = createWebhookWorker({ concurrency: 4 });
  });

  beforeEach(async () => {
    receiver.reset();
    await resetDatabaseAndQueue();
  });

  afterAll(async () => {
    await worker.close();
    await closeWebhookQueue();
    await closeRedisConnections();
    await disconnectPrisma();
    await receiver.stop();
  });

  async function setupEndpoint(path: string, eventTypes = ['order.created']) {
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: `worker-${Date.now()}-${Math.random()}@example.com`,
        name: 'Worker Tester',
        password: 'StrongPassword123!',
      })
      .expect(201);

    const keyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${reg.body.access_token}`)
      .send({ name: 'Worker Key' })
      .expect(201);

    const apiKey = keyRes.body.key as string;
    const epRes = await request(app)
      .post('/api/v1/webhooks')
      .set('X-API-Key', apiKey)
      .send({
        url: receiver.urlFor(path),
        event_types: eventTypes,
      })
      .expect(201);

    return {
      apiKey,
      endpointId: epRes.body.endpoint.id as string,
      signingSecret: epRes.body.signing_secret as string,
    };
  }

  test('delivers webhook asynchronously with valid HMAC-SHA256 signature and records attempt', async () => {
    const { apiKey, signingSecret } = await setupEndpoint('/success');

    const eventRes = await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', apiKey)
      .send({
        event_type: 'order.created',
        payload: { order_id: 'ord_100', amount: 2500 },
        idempotency_key: 'deliv-ok-1',
      })
      .expect(202);

    const deliveryId = eventRes.body.event.deliveries[0].id as string;

    const delivery = await waitForCondition(async () => {
      const res = await request(app)
        .get(`/api/v1/deliveries/${deliveryId}`)
        .set('X-API-Key', apiKey);
      return res.body.delivery?.status === 'SUCCEEDED' ? res.body.delivery : null;
    });

    expect(delivery.attempt_count).toBe(1);
    expect(delivery.last_http_status).toBe(200);
    expect(delivery.last_duration_ms).toBeGreaterThan(0);
    expect(delivery.attempts).toHaveLength(1);
    expect(delivery.attempts[0].status).toBe('SUCCEEDED');

    const received = receiver.getRequests('/success');
    expect(received).toHaveLength(1);
    const req = received[0]!;
    expect(req.headers['x-hookflow-event-id']).toBe(eventRes.body.event_id);
    expect(req.headers['x-hookflow-delivery-id']).toBe(deliveryId);
    expect(req.headers['x-hookflow-event-type']).toBe('order.created');

    const sigHeader = req.headers['x-hookflow-signature'] as string;
    expect(verifyWebhookSignature(signingSecret, req.rawBody, sigHeader)).toBe(true);

    const parsed = req.body as Record<string, unknown>;
    expect(parsed.id).toBe(eventRes.body.event_id);
    expect(parsed.event_type).toBe('order.created');
    expect(parsed.timestamp).toBeTruthy();
    expect(parsed.payload).toEqual({ order_id: 'ord_100', amount: 2500 });

    // Re-enqueuing an already-succeeded delivery does NOT send a duplicate HTTP call
    await enqueueDeliveryJob(deliveryId, { jobId: `dup-${deliveryId}` });
    await new Promise((r) => setTimeout(r, 300));
    expect(receiver.getRequests('/success')).toHaveLength(1);
  });

  test('retries on 5xx and 429 until succeeding and records every attempt', async () => {
    const { apiKey } = await setupEndpoint('/flaky');
    receiver.enqueueResponses('/flaky', [
      { status: 500, body: { error: 'upstream error' } },
      { status: 429, body: { error: 'rate limited' } },
      { status: 200, body: { ok: true } },
    ]);

    const eventRes = await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', apiKey)
      .send({ event_type: 'order.created', payload: { order_id: 'ord_flaky' } })
      .expect(202);

    const deliveryId = eventRes.body.event.deliveries[0].id as string;

    const delivery = await waitForCondition(async () => {
      const res = await request(app)
        .get(`/api/v1/deliveries/${deliveryId}`)
        .set('X-API-Key', apiKey);
      return res.body.delivery?.status === 'SUCCEEDED' ? res.body.delivery : null;
    });

    expect(delivery.attempt_count).toBe(3);
    expect(delivery.last_http_status).toBe(200);
    expect(delivery.attempts.map((a: { http_status: number; status: string }) => [a.http_status, a.status])).toEqual([
      [500, 'FAILED'],
      [429, 'FAILED'],
      [200, 'SUCCEEDED'],
    ]);
  });

  test('does NOT retry ordinary 4xx responses and marks permanently failed immediately', async () => {
    const { apiKey } = await setupEndpoint('/client-err');
    receiver.enqueueResponses('/client-err', [
      { status: 400, body: { error: 'invalid schema' } },
      { status: 200, body: { ok: true } },
    ]);

    const eventRes = await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', apiKey)
      .send({ event_type: 'order.created', payload: { bad: true } })
      .expect(202);

    const deliveryId = eventRes.body.event.deliveries[0].id as string;

    const delivery = await waitForCondition(async () => {
      const res = await request(app)
        .get(`/api/v1/deliveries/${deliveryId}`)
        .set('X-API-Key', apiKey);
      return res.body.delivery?.status === 'FAILED' ? res.body.delivery : null;
    });

    await new Promise((r) => setTimeout(r, 350));
    expect(receiver.getRequests('/client-err')).toHaveLength(1);
    expect(delivery.attempt_count).toBe(1);
    expect(delivery.attempts[0].http_status).toBe(400);
    expect(delivery.attempts[0].retryable).toBe(false);
  });

  test('handles timeouts, exhausts max retries, and supports manual retry to recovery', async () => {
    const { apiKey } = await setupEndpoint('/timeout-then-recover');
    // Test env configures WEBHOOK_MAX_ATTEMPTS=3 and WEBHOOK_DELIVERY_TIMEOUT_MS=1500
    receiver.enqueueResponses('/timeout-then-recover', [
      { status: 200, delayMs: 2200 },
      { status: 503, body: { err: 'still down' } },
      { status: 502, body: { err: 'still down' } },
      { status: 200, body: { recovered: true } },
    ]);

    const eventRes = await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', apiKey)
      .send({ event_type: 'order.created', payload: { order_id: 'ord_timeout' } })
      .expect(202);

    const deliveryId = eventRes.body.event.deliveries[0].id as string;

    const failedDelivery = await waitForCondition(async () => {
      const res = await request(app)
        .get(`/api/v1/deliveries/${deliveryId}`)
        .set('X-API-Key', apiKey);
      return res.body.delivery?.status === 'FAILED' ? res.body.delivery : null;
    });

    expect(failedDelivery.attempt_count).toBe(3);
    expect(failedDelivery.attempts[0].error_code).toBe('TIMEOUT');
    expect(failedDelivery.attempts[1].http_status).toBe(503);
    expect(failedDelivery.attempts[2].http_status).toBe(502);

    // Trigger manual retry -> should succeed on attempt 4
    await request(app)
      .post(`/api/v1/deliveries/${deliveryId}/retry`)
      .set('X-API-Key', apiKey)
      .expect(202);

    const recoveredDelivery = await waitForCondition(async () => {
      const res = await request(app)
        .get(`/api/v1/deliveries/${deliveryId}`)
        .set('X-API-Key', apiKey);
      return res.body.delivery?.status === 'SUCCEEDED' ? res.body.delivery : null;
    });

    expect(recoveredDelivery.attempt_count).toBe(4);
    expect(recoveredDelivery.attempts).toHaveLength(4);
    expect(recoveredDelivery.attempts[3].status).toBe('SUCCEEDED');

    // Manual retry on SUCCEEDED delivery is rejected with 409
    await request(app)
      .post(`/api/v1/deliveries/${deliveryId}/retry`)
      .set('X-API-Key', apiKey)
      .expect(409);
  });

  test('retries network errors when destination refuses connection and exhausts cleanly', async () => {
    // Obtain an unused local port by binding and immediately closing a server
    const closedServer = net.createServer();
    await new Promise<void>((resolve) => closedServer.listen(0, '127.0.0.1', resolve));
    const addr = closedServer.address() as net.AddressInfo;
    await new Promise<void>((resolve) => closedServer.close(() => resolve()));

    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: 'neterr@example.com',
        name: 'NetErr',
        password: 'StrongPassword123!',
      })
      .expect(201);
    const keyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${reg.body.access_token}`)
      .send({ name: 'Key' })
      .expect(201);
    const apiKey = keyRes.body.key as string;

    await request(app)
      .post('/api/v1/webhooks')
      .set('X-API-Key', apiKey)
      .send({ url: `http://127.0.0.1:${addr.port}/dead`, event_types: ['ping'] })
      .expect(201);

    const evt = await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', apiKey)
      .send({ event_type: 'ping', payload: {} })
      .expect(202);
    const deliveryId = evt.body.event.deliveries[0].id as string;

    const failed = await waitForCondition(async () => {
      const res = await request(app)
        .get(`/api/v1/deliveries/${deliveryId}`)
        .set('X-API-Key', apiKey);
      return res.body.delivery?.status === 'FAILED' ? res.body.delivery : null;
    });

    expect(failed.attempt_count).toBe(3);
    expect(failed.attempts.every((a: { retryable: boolean }) => a.retryable === true)).toBe(true);
  });

  test('blocks redirects to unsafe SSRF targets during delivery', async () => {
    const { apiKey } = await setupEndpoint('/unsafe-redirect');
    receiver.enqueueResponses('/unsafe-redirect', [
      {
        status: 302,
        headers: { Location: 'http://169.254.169.254/latest/meta-data/iam/' },
      },
    ]);

    const evt = await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', apiKey)
      .send({ event_type: 'order.created', payload: { test: true } })
      .expect(202);
    const deliveryId = evt.body.event.deliveries[0].id as string;

    const failed = await waitForCondition(async () => {
      const res = await request(app)
        .get(`/api/v1/deliveries/${deliveryId}`)
        .set('X-API-Key', apiKey);
      return res.body.delivery?.status === 'FAILED' ? res.body.delivery : null;
    });

    expect(failed.attempt_count).toBe(1);
    expect(failed.attempts[0].error_code).toBe('SSRF_REDIRECT_BLOCKED');
    expect(failed.attempts[0].retryable).toBe(false);

    const dbCount = await prisma.deliveryAttempt.count({ where: { deliveryId } });
    expect(dbCount).toBe(1);
  });
});
