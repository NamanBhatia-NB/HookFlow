import crypto from 'crypto';
import {
  decryptSecret,
  encryptSecret,
  generateApiKey,
  generateWebhookSecret,
  hashApiKey,
  hashRequestCanonical,
  signWebhookPayload,
  verifyWebhookSignature,
} from '../../src/utils/crypto';

describe('crypto utilities', () => {
  test('generateApiKey generates prefixed high-entropy key and deterministic SHA-256 hash', () => {
    const generated = generateApiKey();
    expect(generated.rawKey.startsWith('hf_live_')).toBe(true);
    expect(generated.rawKey.length).toBeGreaterThan(40);
    expect(generated.keyPrefix).toBe(generated.rawKey.slice(0, 16));
    expect(generated.keyHash).toBe(hashApiKey(generated.rawKey));
    expect(generated.keyHash).toHaveLength(64);
  });

  test('encryptSecret and decryptSecret roundtrip AES-256-GCM secrets and reject tampering', () => {
    const key = crypto.randomBytes(32);
    const secret = generateWebhookSecret();
    expect(secret.startsWith('whsec_')).toBe(true);

    const encrypted = encryptSecret(secret, key);
    expect(encrypted).not.toContain(secret);
    expect(encrypted.startsWith('v1:')).toBe(true);

    const decrypted = decryptSecret(encrypted, key);
    expect(decrypted).toBe(secret);

    const tampered = encrypted.slice(0, -2) + (encrypted.endsWith('aa') ? 'bb' : 'aa');
    expect(() => decryptSecret(tampered, key)).toThrow();
  });

  test('signWebhookPayload and verifyWebhookSignature validate HMAC-SHA256 headers', () => {
    const secret = generateWebhookSecret();
    const rawBody = JSON.stringify({ id: 'evt_1', event_type: 'order.created', payload: { total: 42 } });
    const nowSec = 1700000000;

    const { headerValue } = signWebhookPayload(secret, nowSec, rawBody);
    expect(verifyWebhookSignature(secret, rawBody, headerValue, 300, nowSec * 1000 + 10_000)).toBe(
      true,
    );

    // Tampered payload fails verification
    expect(
      verifyWebhookSignature(
        secret,
        rawBody.replace('42', '99'),
        headerValue,
        300,
        nowSec * 1000 + 10_000,
      ),
    ).toBe(false);

    // Wrong secret fails verification
    expect(
      verifyWebhookSignature(
        generateWebhookSecret(),
        rawBody,
        headerValue,
        300,
        nowSec * 1000 + 10_000,
      ),
    ).toBe(false);

    // Expired timestamp fails tolerance check
    expect(
      verifyWebhookSignature(secret, rawBody, headerValue, 300, (nowSec + 400) * 1000),
    ).toBe(false);
  });

  test('hashRequestCanonical is invariant to object key ordering', () => {
    const h1 = hashRequestCanonical('order.created', {
      b: 2,
      a: 1,
      nested: { z: true, x: [1, 2] },
    });
    const h2 = hashRequestCanonical('order.created', {
      nested: { x: [1, 2], z: true },
      a: 1,
      b: 2,
    });
    const h3 = hashRequestCanonical('order.updated', {
      a: 1,
      b: 2,
      nested: { x: [1, 2], z: true },
    });

    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });
});
