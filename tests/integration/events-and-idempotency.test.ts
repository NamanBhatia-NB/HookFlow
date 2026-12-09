import request from 'supertest';
import { createApp } from '../../src/app';
import { disconnectPrisma, prisma } from '../../src/config/prisma';
import { closeRedisConnections } from '../../src/config/redis';
import { closeWebhookQueue } from '../../src/queues/webhook.queue';
import { resetDatabaseAndQueue } from '../helpers/dbReset';
import { MockWebhookReceiver } from '../helpers/mockReceiver';

describe('Event publishing, subscription matching & idempotency', () => {
  const app = createApp();
  const receiver = new MockWebhookReceiver();

  beforeAll(async () => {
    await receiver.start();
  });

  beforeEach(async () => {
    receiver.reset();
    await resetDatabaseAndQueue();
  });

  afterAll(async () => {
    await resetDatabaseAndQueue();
    await receiver.stop();
    await closeWebhookQueue();
    await closeRedisConnections();
    await disconnectPrisma();
  });

  async function setupUser(email: string) {
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({ email, name: 'Test User', password: 'StrongPassword123!' })
      .expect(201);

    const keyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${reg.body.access_token}`)
      .send({ name: 'Integration Key' })
      .expect(201);

    return {
      userId: reg.body.user.id as string,
      apiKey: keyRes.body.key as string,
    };
  }

  test('publishes event, validates schema, and fans out only to active matching endpoints', async () => {
    const user = await setupUser('events@example.com');

    // Invalid payload rejected by Zod
    await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', user.apiKey)
      .send({ event_type: 'bad event!', payload: 'not-an-object' })
      .expect(400);

    // Matching active endpoint
    const ep1 = await request(app)
      .post('/api/v1/webhooks')
      .set('X-API-Key', user.apiKey)
      .send({ url: receiver.urlFor('/match'), event_types: ['invoice.paid'] })
      .expect(201);

    // Wildcard active endpoint
    const ep2 = await request(app)
      .post('/api/v1/webhooks')
      .set('X-API-Key', user.apiKey)
      .send({ url: receiver.urlFor('/wildcard'), event_types: ['*'] })
      .expect(201);

    // Non-matching active endpoint
    await request(app)
      .post('/api/v1/webhooks')
      .set('X-API-Key', user.apiKey)
      .send({ url: receiver.urlFor('/other'), event_types: ['user.deleted'] })
      .expect(201);

    // Disabled matching endpoint
    await request(app)
      .post('/api/v1/webhooks')
      .set('X-API-Key', user.apiKey)
      .send({ url: receiver.urlFor('/disabled'), event_types: ['invoice.paid'], is_active: false })
      .expect(201);

    const publishRes = await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', user.apiKey)
      .send({
        event_type: 'invoice.paid',
        payload: { invoice_id: 'inv_123', amount_cents: 4900 },
        idempotency_key: 'idem-invoice-123',
      })
      .expect(202);

    expect(publishRes.body.status).toBe('accepted');
    expect(publishRes.body.duplicate).toBe(false);
    expect(publishRes.body.event_id).toBeTruthy();
    expect(publishRes.body.event.deliveries).toHaveLength(2);

    const matchedIds = publishRes.body.event.deliveries.map(
      (d: { endpoint_id: string }) => d.endpoint_id,
    );
    expect(matchedIds).toEqual(expect.arrayContaining([ep1.body.endpoint.id, ep2.body.endpoint.id]));
  });

  test('enforces idempotency on sequential replays, mismatched payloads, concurrent requests, and user isolation', async () => {
    const userA = await setupUser('usera@example.com');
    const userB = await setupUser('userb@example.com');

    await request(app)
      .post('/api/v1/webhooks')
      .set('X-API-Key', userA.apiKey)
      .send({ url: receiver.urlFor('/a'), event_types: ['order.created'] })
      .expect(201);

    await request(app)
      .post('/api/v1/webhooks')
      .set('X-API-Key', userB.apiKey)
      .send({ url: receiver.urlFor('/b'), event_types: ['order.created'] })
      .expect(201);

    const body = {
      event_type: 'order.created',
      payload: { order_id: 'ord_999', currency: 'USD', total: 100 },
      idempotency_key: 'shared-idem-key-1',
    };

    // Concurrent burst of 5 identical requests from User A
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app).post('/api/v1/events').set('X-API-Key', userA.apiKey).send(body),
      ),
    );

    const acceptedStatuses = responses.map((r) => r.status);
    expect(acceptedStatuses.every((s) => s === 202 || s === 200)).toBe(true);
    const uniqueEventIds = new Set(responses.map((r) => r.body.event_id));
    expect(uniqueEventIds.size).toBe(1);

    // Sequential replay with reordered payload keys still deduplicates
    const replayRes = await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', userA.apiKey)
      .send({
        event_type: 'order.created',
        payload: { total: 100, currency: 'USD', order_id: 'ord_999' },
        idempotency_key: 'shared-idem-key-1',
      })
      .expect(200);
    expect(replayRes.body.duplicate).toBe(true);
    expect(replayRes.body.event_id).toBe(Array.from(uniqueEventIds)[0]);

    // Same idempotency key with different payload yields 409 Conflict
    await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', userA.apiKey)
      .send({
        event_type: 'order.created',
        payload: { order_id: 'ord_999', currency: 'USD', total: 200 },
        idempotency_key: 'shared-idem-key-1',
      })
      .expect(409);

    // User B can independently use the exact same idempotency_key
    const userBRes = await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', userB.apiKey)
      .send(body)
      .expect(202);
    expect(userBRes.body.event_id).not.toBe(Array.from(uniqueEventIds)[0]);

    const userAEventsCount = await prisma.event.count({ where: { userId: userA.userId } });
    const userADeliveriesCount = await prisma.delivery.count({ where: { userId: userA.userId } });
    expect(userAEventsCount).toBe(1);
    expect(userADeliveriesCount).toBe(1);
  });
});
