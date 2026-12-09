import crypto from 'crypto';

const API_KEY_LIVE_PREFIX = 'hf_live_';
const WEBHOOK_SECRET_PREFIX = 'whsec_';
const ENCRYPTION_VERSION = 'v1';

export interface GeneratedApiKey {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
}

export function generateApiKey(): GeneratedApiKey {
  const randomToken = crypto.randomBytes(24).toString('hex');
  const rawKey = `${API_KEY_LIVE_PREFIX}${randomToken}`;
  const keyPrefix = rawKey.slice(0, 16);
  const keyHash = hashApiKey(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

export function generateWebhookSecret(): string {
  return `${WEBHOOK_SECRET_PREFIX}${crypto.randomBytes(32).toString('hex')}`;
}

export function getSecretPrefix(secret: string): string {
  return `${secret.slice(0, 14)}...`;
}

export function encryptSecret(plaintext: string, encryptionKey: Buffer): string {
  if (encryptionKey.length !== 32) {
    throw new Error('Encryption key must be 32 bytes for AES-256-GCM');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    ENCRYPTION_VERSION,
    iv.toString('hex'),
    authTag.toString('hex'),
    ciphertext.toString('hex'),
  ].join(':');
}

export function decryptSecret(encryptedValue: string, encryptionKey: Buffer): string {
  if (encryptionKey.length !== 32) {
    throw new Error('Encryption key must be 32 bytes for AES-256-GCM');
  }
  const parts = encryptedValue.split(':');
  if (parts.length !== 4 || parts[0] !== ENCRYPTION_VERSION) {
    throw new Error('Unsupported encrypted secret format');
  }

  const [, ivHex, authTagHex, ciphertextHex] = parts;
  if (!ivHex || !authTagHex || !ciphertextHex) {
    throw new Error('Malformed encrypted secret payload');
  }

  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const ciphertext = Buffer.from(ciphertextHex, 'hex');

  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, iv);
  decipher.setAuthTag(authTag);

  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}

export function signWebhookPayload(
  secret: string,
  timestampSec: number,
  rawBody: string,
): { signatureHex: string; headerValue: string } {
  const signedPayload = `${timestampSec}.${rawBody}`;
  const signatureHex = crypto
    .createHmac('sha256', secret)
    .update(signedPayload, 'utf8')
    .digest('hex');

  return {
    signatureHex,
    headerValue: `t=${timestampSec},v1=${signatureHex}`,
  };
}

export function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  signatureHeader: string,
  toleranceSeconds = 300,
  nowMs = Date.now(),
): boolean {
  const parts = new Map<string, string>();
  for (const segment of signatureHeader.split(',')) {
    const [k, v] = segment.split('=', 2);
    if (k && v) {
      parts.set(k.trim(), v.trim());
    }
  }

  const timestampStr = parts.get('t');
  const providedSig = parts.get('v1');
  if (!timestampStr || !providedSig) {
    return false;
  }

  const timestampSec = Number(timestampStr);
  if (!Number.isInteger(timestampSec) || timestampSec <= 0) {
    return false;
  }

  if (toleranceSeconds > 0) {
    const ageSec = Math.abs(Math.floor(nowMs / 1000) - timestampSec);
    if (ageSec > toleranceSeconds) {
      return false;
    }
  }

  const { signatureHex } = signWebhookPayload(secret, timestampSec, rawBody);
  const expectedBuf = Buffer.from(signatureHex, 'hex');
  const providedBuf = Buffer.from(providedSig, 'hex');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function hashRequestCanonical(eventType: string, payload: unknown): string {
  const canonical = JSON.stringify({ eventType, payload: canonicalize(payload) });
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}
