import { Worker } from 'bullmq';
import request from 'supertest';
import { createApp } from '../../src/app';
import { disconnectPrisma } from '../../src/config/prisma';
import { closeRedisConnections } from '../../src/config/redis';
import { closeWebhookQueue } from '../../src/queues/webhook.queue';
import { WebhookDeliveryJobData } from '../../src/types';
import { createWebhookWorker } from '../../src/workers/webhook.worker';
import { resetDatabaseAndQueue, waitForCondition } from '../helpers/dbReset';
import { MockWebhookReceiver } from '../helpers/mockReceiver';

describe('Delivery history filtering, attempts inspection & analytics aggregation', () => {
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

  async function registerUser(email: string) {
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({ email, name: 'Analytics User', password: 'StrongPassword123!' })
      .expect(201);

    const keyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${reg.body.access_token}`)
      .send({ name: 'Key' })
      .expect(201);

    return {
      apiKey: keyRes.body.key as string,
    };
  }

  test('filters delivery history, returns attempts, computes analytics, and isolates users', async () => {
    const alice = await registerUser('alice-analytics@example.com');
    const bob = await registerUser('bob-analytics@example.com');

    const epOk = await request(app)
      .post('/api/v1/webhooks')
      .set('X-API-Key', alice.apiKey)
      .send({ url: receiver.urlFor('/ok'), event_types: ['payment.succeeded'] })
      .expect(201);

    const epFail = await request(app)
      .post('/api/v1/webhooks')
      .set('X-API-Key', alice.apiKey)
      .send({ url: receiver.urlFor('/fail'), event_types: ['payment.failed'] })
      .expect(201);

    receiver.enqueueResponses('/ok', [{ status: 200, delayMs: 25 }]);
    receiver.enqueueResponses('/fail', [{ status: 400, delayMs: 15 }]);

    const evt1 = await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', alice.apiKey)
      .send({ event_type: 'payment.succeeded', payload: { id: 'p1' } })
      .expect(202);

    const evt2 = await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', alice.apiKey)
      .send({ event_type: 'payment.failed', payload: { id: 'p2' } })
      .expect(202);

    const okDeliveryId = evt1.body.event.deliveries[0].id as string;
    const failDeliveryId = evt2.body.event.deliveries[0].id as string;

    // Wait until both deliveries settle
    await waitForCondition(async () => {
      const res = await request(app).get('/api/v1/deliveries').set('X-API-Key', alice.apiKey);
      const items = res.body.data as Array<{ status: string }>;
      return items.length === 2 && items.every((d) => d.status === 'SUCCEEDED' || d.status === 'FAILED')
        ? items
        : null;
    });

    // Filter by status
    const succeededOnly = await request(app)
      .get('/api/v1/deliveries?status=SUCCEEDED')
      .set('X-API-Key', alice.apiKey)
      .expect(200);
    expect(succeededOnly.body.data).toHaveLength(1);
    expect(succeededOnly.body.data[0].id).toBe(okDeliveryId);

    // Filter by endpoint_id
    const byEndpoint = await request(app)
      .get(`/api/v1/deliveries?endpoint_id=${epFail.body.endpoint.id}`)
      .set('X-API-Key', alice.apiKey)
      .expect(200);
    expect(byEndpoint.body.data).toHaveLength(1);
    expect(byEndpoint.body.data[0].id).toBe(failDeliveryId);

    // Filter by event_id
    const byEvent = await request(app)
      .get(`/api/v1/deliveries?event_id=${evt1.body.event_id}`)
      .set('X-API-Key', alice.apiKey)
      .expect(200);
    expect(byEvent.body.data).toHaveLength(1);
    expect(byEvent.body.data[0].id).toBe(okDeliveryId);

    // Inspect attempts endpoint
    const attemptsRes = await request(app)
      .get(`/api/v1/deliveries/${failDeliveryId}/attempts`)
      .set('X-API-Key', alice.apiKey)
      .expect(200);
    expect(attemptsRes.body.data).toHaveLength(1);
    expect(attemptsRes.body.data[0].http_status).toBe(400);

    // Analytics aggregation for Alice
    const analyticsRes = await request(app)
      .get('/api/v1/analytics')
      .set('X-API-Key', alice.apiKey)
      .expect(200);

    expect(analyticsRes.body.analytics).toMatchObject({
      total_events: 2,
      total_deliveries: 2,
      successful_deliveries: 1,
      failed_deliveries: 1,
      pending_deliveries: 0,
      success_percentage: 50,
      total_attempts: 2,
    });
    expect(analyticsRes.body.analytics.average_delivery_duration_ms).toBeGreaterThan(0);

    // Endpoint-scoped analytics
    const epAnalytics = await request(app)
      .get(`/api/v1/analytics?endpoint_id=${epOk.body.endpoint.id}`)
      .set('X-API-Key', alice.apiKey)
      .expect(200);
    expect(epAnalytics.body.analytics.success_percentage).toBe(100);

    // Bob's isolation on deliveries, attempts, and analytics
    await request(app)
      .get(`/api/v1/deliveries/${okDeliveryId}`)
      .set('X-API-Key', bob.apiKey)
      .expect(404);
    await request(app)
      .get(`/api/v1/deliveries/${okDeliveryId}/attempts`)
      .set('X-API-Key', bob.apiKey)
      .expect(404);

    const bobAnalytics = await request(app)
      .get('/api/v1/analytics')
      .set('X-API-Key', bob.apiKey)
      .expect(200);
    expect(bobAnalytics.body.analytics.total_events).toBe(0);
    expect(bobAnalytics.body.analytics.total_deliveries).toBe(0);
    expect(bobAnalytics.body.analytics.success_percentage).toBe(0);
  });
});
