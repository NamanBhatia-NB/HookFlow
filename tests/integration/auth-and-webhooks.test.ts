import request from 'supertest';
import { createApp } from '../../src/app';
import { disconnectPrisma } from '../../src/config/prisma';
import { closeRedisConnections } from '../../src/config/redis';
import { closeWebhookQueue } from '../../src/queues/webhook.queue';
import { resetDatabaseAndQueue } from '../helpers/dbReset';
import { MockWebhookReceiver } from '../helpers/mockReceiver';

describe('Authentication, API keys, webhook management, security & user isolation', () => {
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
    await receiver.stop();
    await closeWebhookQueue();
    await closeRedisConnections();
    await disconnectPrisma();
  });

  async function registerAndKey(email: string, name: string) {
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({ email, name, password: 'StrongPassword123!' })
      .expect(201);

    const token = reg.body.access_token as string;
    const keyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `${name} Key` })
      .expect(201);

    return {
      user: reg.body.user,
      token,
      apiKey: keyRes.body.key as string,
      apiKeyId: keyRes.body.api_key.id as string,
    };
  }

  test('registers user, prevents duplicate email, logs in, and rejects bad credentials', async () => {
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: 'alice@example.com', name: 'Alice', password: 'StrongPassword123!' })
      .expect(201);

    expect(reg.body.user.email).toBe('alice@example.com');
    expect(reg.body.user.passwordHash).toBeUndefined();
    expect(reg.body.access_token).toBeTruthy();

    await request(app)
      .post('/api/v1/auth/register')
      .send({ email: 'alice@example.com', name: 'Alice2', password: 'StrongPassword123!' })
      .expect(409);

    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'alice@example.com', password: 'StrongPassword123!' })
      .expect(200);
    expect(login.body.access_token).toBeTruthy();

    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'alice@example.com', password: 'WrongPassword!' })
      .expect(401);
  });

  test('validates hashed API keys via X-API-Key and Bearer headers and handles revocation', async () => {
    const alice = await registerAndKey('alice@example.com', 'Alice');

    // Never expose raw key or keyHash on list
    const listRes = await request(app)
      .get('/api/v1/api-keys')
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(200);
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0].keyHash).toBeUndefined();
    expect(listRes.body.data[0].key).toBeUndefined();
    expect(listRes.body.data[0].key_prefix).toBe(alice.apiKey.slice(0, 16));

    // Authenticate with X-API-Key
    const meWithHeader = await request(app)
      .get('/api/v1/auth/me')
      .set('X-API-Key', alice.apiKey)
      .expect(200);
    expect(meWithHeader.body.auth_method).toBe('api_key');

    // Authenticate with Authorization: Bearer hf_...
    await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${alice.apiKey}`)
      .expect(200);

    // Invalid key fails
    await request(app)
      .get('/api/v1/auth/me')
      .set('X-API-Key', 'hf_live_invalid_key_000000000000000000000000')
      .expect(401);

    // Revoke key -> immediately rejected
    await request(app)
      .delete(`/api/v1/api-keys/${alice.apiKeyId}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(200);

    await request(app)
      .get('/api/v1/auth/me')
      .set('X-API-Key', alice.apiKey)
      .expect(401);
  });

  test('manages webhook endpoints, never leaks signing secrets after creation, and blocks SSRF URLs', async () => {
    const alice = await registerAndKey('alice@example.com', 'Alice');

    // SSRF targets must be rejected
    for (const unsafeUrl of [
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.5/hook',
      'http://192.168.1.10/hook',
      'http://metadata.google.internal/hook',
      'ftp://example.com/hook',
    ]) {
      const blocked = await request(app)
        .post('/api/v1/webhooks')
        .set('X-API-Key', alice.apiKey)
        .send({ url: unsafeUrl, event_types: ['order.created'] })
        .expect(400);
      expect(blocked.body.error.code).toBe('SSRF_BLOCKED');
    }

    // Register valid localhost test receiver
    const createRes = await request(app)
      .post('/api/v1/webhooks')
      .set('X-API-Key', alice.apiKey)
      .send({
        url: receiver.urlFor('/orders'),
        description: 'Orders webhook',
        event_types: ['order.created', 'order.updated'],
      })
      .expect(201);

    const endpointId = createRes.body.endpoint.id as string;
    const secret = createRes.body.signing_secret as string;
    expect(secret.startsWith('whsec_')).toBe(true);
    expect(createRes.body.endpoint.signingSecretEncrypted).toBeUndefined();

    // Listing & detail never expose signing secret
    const getRes = await request(app)
      .get(`/api/v1/webhooks/${endpointId}`)
      .set('X-API-Key', alice.apiKey)
      .expect(200);
    expect(getRes.body.endpoint.signing_secret).toBeUndefined();
    expect(getRes.body.endpoint.signingSecretEncrypted).toBeUndefined();

    // Disable & enable
    const disabled = await request(app)
      .post(`/api/v1/webhooks/${endpointId}/disable`)
      .set('X-API-Key', alice.apiKey)
      .expect(200);
    expect(disabled.body.endpoint.is_active).toBe(false);

    const enabled = await request(app)
      .post(`/api/v1/webhooks/${endpointId}/enable`)
      .set('X-API-Key', alice.apiKey)
      .expect(200);
    expect(enabled.body.endpoint.is_active).toBe(true);

    // Rotate secret produces a new secret
    const rotated = await request(app)
      .post(`/api/v1/webhooks/${endpointId}/rotate-secret`)
      .set('X-API-Key', alice.apiKey)
      .expect(200);
    expect(rotated.body.signing_secret).toBeTruthy();
    expect(rotated.body.signing_secret).not.toBe(secret);

    // Delete endpoint
    await request(app)
      .delete(`/api/v1/webhooks/${endpointId}`)
      .set('X-API-Key', alice.apiKey)
      .expect(204);

    await request(app)
      .get(`/api/v1/webhooks/${endpointId}`)
      .set('X-API-Key', alice.apiKey)
      .expect(404);
  });

  test('enforces strict user data isolation across API keys and webhooks', async () => {
    const alice = await registerAndKey('alice@example.com', 'Alice');
    const bob = await registerAndKey('bob@example.com', 'Bob');

    const aliceEndpoint = await request(app)
      .post('/api/v1/webhooks')
      .set('X-API-Key', alice.apiKey)
      .send({ url: receiver.urlFor('/alice'), event_types: ['*'] })
      .expect(201);

    const endpointId = aliceEndpoint.body.endpoint.id as string;

    // Bob cannot see, modify, disable, rotate, or delete Alice's webhook or API key
    const bobList = await request(app)
      .get('/api/v1/webhooks')
      .set('X-API-Key', bob.apiKey)
      .expect(200);
    expect(bobList.body.data).toHaveLength(0);

    await request(app).get(`/api/v1/webhooks/${endpointId}`).set('X-API-Key', bob.apiKey).expect(404);
    await request(app)
      .patch(`/api/v1/webhooks/${endpointId}`)
      .set('X-API-Key', bob.apiKey)
      .send({ description: 'Hijacked' })
      .expect(404);
    await request(app)
      .post(`/api/v1/webhooks/${endpointId}/disable`)
      .set('X-API-Key', bob.apiKey)
      .expect(404);
    await request(app)
      .post(`/api/v1/webhooks/${endpointId}/rotate-secret`)
      .set('X-API-Key', bob.apiKey)
      .expect(404);
    await request(app)
      .delete(`/api/v1/webhooks/${endpointId}`)
      .set('X-API-Key', bob.apiKey)
      .expect(404);
    await request(app)
      .delete(`/api/v1/api-keys/${alice.apiKeyId}`)
      .set('Authorization', `Bearer ${bob.token}`)
      .expect(404);
  });

  test('enforces request size limits, malformed JSON handling, and rate limits without stack traces', async () => {
    const limitedApp = createApp({ rateLimitMax: 3, rateLimitWindowMs: 60_000 });
    const alice = await registerAndKey('alice@example.com', 'Alice');

    // Malformed JSON
    const badJson = await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', alice.apiKey)
      .set('Content-Type', 'application/json')
      .send('{"broken": ')
      .expect(400);
    expect(badJson.body.error.code).toBe('INVALID_JSON');
    expect(badJson.body.stack).toBeUndefined();

    // Oversized body (> 256kb)
    const bigPayload = 'x'.repeat(300 * 1024);
    const tooLarge = await request(app)
      .post('/api/v1/events')
      .set('X-API-Key', alice.apiKey)
      .send({ event_type: 'big.event', payload: { blob: bigPayload } })
      .expect(413);
    expect(tooLarge.body.error.code).toBe('PAYLOAD_TOO_LARGE');

    // Rate limiting
    await request(limitedApp).get('/api/v1/auth/me').set('X-API-Key', alice.apiKey).expect(200);
    await request(limitedApp).get('/api/v1/auth/me').set('X-API-Key', alice.apiKey).expect(200);
    await request(limitedApp).get('/api/v1/auth/me').set('X-API-Key', alice.apiKey).expect(200);
    const limited = await request(limitedApp)
      .get('/api/v1/auth/me')
      .set('X-API-Key', alice.apiKey)
      .expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});
