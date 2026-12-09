import dns from 'dns';
import { loadConfig } from '../../src/config/env';
import { SsrfBlockedError } from '../../src/utils/errors';
import {
  assertSafeWebhookUrl,
  createSsrfSafeLookup,
  isIpAddressBlocked,
  validateUrlSyntaxAndHost,
} from '../../src/utils/ssrf';

describe('SSRF protection', () => {
  const strictPolicy = { allowLocalhost: false, allowHttp: true };
  const devPolicy = { allowLocalhost: true, allowHttp: true };

  test('blocks loopback, private, link-local, metadata, and multicast IPs in strict mode', () => {
    const blockedIps = [
      '127.0.0.1',
      '127.255.0.1',
      '10.0.0.1',
      '10.255.255.254',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '255.255.255.255',
      '::1',
      '::',
      'fc00::1',
      'fd12:3456:789a::1',
      'fe80::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:10.0.0.5',
      '::ffff:7f00:1',
    ];

    for (const ip of blockedIps) {
      expect(isIpAddressBlocked(ip, false)).toBe(true);
    }

    expect(isIpAddressBlocked('93.184.216.34', false)).toBe(false);
    expect(isIpAddressBlocked('8.8.8.8', false)).toBe(false);
    expect(isIpAddressBlocked('2606:2800:220:1:248:1893:25c8:1946', false)).toBe(false);
  });

  test('permits loopback only when allowLocalhost is true while still blocking private/metadata IPs', () => {
    expect(isIpAddressBlocked('127.0.0.1', true)).toBe(false);
    expect(isIpAddressBlocked('::1', true)).toBe(false);
    expect(isIpAddressBlocked('::ffff:127.0.0.1', true)).toBe(false);

    // Private and metadata IPs remain blocked even in dev mode!
    expect(isIpAddressBlocked('169.254.169.254', true)).toBe(true);
    expect(isIpAddressBlocked('10.0.0.1', true)).toBe(true);
    expect(isIpAddressBlocked('192.168.0.1', true)).toBe(true);
    expect(isIpAddressBlocked('172.16.0.1', true)).toBe(true);
  });

  test('loadConfig ignores ALLOW_LOCALHOST_WEBHOOKS when NODE_ENV=production', () => {
    const prodConfig = loadConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:pass@db:5432/hookflow',
      REDIS_URL: 'redis://redis:6379',
      JWT_SECRET: 'super-secret-production-jwt-key-32-chars',
      WEBHOOK_SECRET_ENCRYPTION_KEY:
        '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      ALLOW_LOCALHOST_WEBHOOKS: 'true',
    });

    expect(prodConfig.isProduction).toBe(true);
    expect(prodConfig.ssrf.allowLocalhost).toBe(false);
    expect(prodConfig.ssrf.allowHttp).toBe(false);
  });

  test('validateUrlSyntaxAndHost rejects unsafe schemes, credentials, internal names, and plain HTTP when disallowed', () => {
    expect(() => validateUrlSyntaxAndHost('file:///etc/passwd', strictPolicy)).toThrow(
      SsrfBlockedError,
    );
    expect(() => validateUrlSyntaxAndHost('ftp://example.com/hook', strictPolicy)).toThrow(
      SsrfBlockedError,
    );
    expect(() =>
      validateUrlSyntaxAndHost('https://user:pass@example.com/hook', strictPolicy),
    ).toThrow(SsrfBlockedError);
    expect(() =>
      validateUrlSyntaxAndHost('http://metadata.google.internal/computeMetadata/v1/', strictPolicy),
    ).toThrow(SsrfBlockedError);
    expect(() => validateUrlSyntaxAndHost('https://db.internal/hook', strictPolicy)).toThrow(
      SsrfBlockedError,
    );
    expect(() => validateUrlSyntaxAndHost('http://localhost:3000/hook', strictPolicy)).toThrow(
      SsrfBlockedError,
    );
    expect(() =>
      validateUrlSyntaxAndHost('http://example.com/hook', { allowLocalhost: false, allowHttp: false }),
    ).toThrow(SsrfBlockedError);

    expect(validateUrlSyntaxAndHost('http://localhost:4001/hook', devPolicy).hostname).toBe(
      'localhost',
    );
  });

  test('assertSafeWebhookUrl rejects domains whose DNS resolves to private/loopback IPs', async () => {
    const lookupSpy = jest
      .spyOn(dns.promises, 'lookup')
      .mockResolvedValueOnce([{ address: '10.0.1.42', family: 4 }] as never);

    await expect(assertSafeWebhookUrl('https://rebind.example.com/hook', strictPolicy)).rejects.toThrow(
      SsrfBlockedError,
    );
    expect(lookupSpy).toHaveBeenCalled();

    lookupSpy.mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }] as never);
    const ok = await assertSafeWebhookUrl('https://safe.example.com/hook', strictPolicy);
    expect(ok.addresses[0]?.address).toBe('93.184.216.34');
  });

  test('createSsrfSafeLookup revalidates DNS at connection time to defeat DNS rebinding', (done) => {
    const lookupSpy = jest
      .spyOn(dns, 'lookup')
      .mockImplementation(((_host: string, _opts: unknown, cb: unknown) => {
        const callback = cb as (
          err: NodeJS.ErrnoException | null,
          addresses: dns.LookupAddress[],
        ) => void;
        callback(null, [{ address: '169.254.169.254', family: 4 }]);
      }) as never);

    const safeLookup = createSsrfSafeLookup(devPolicy);
    safeLookup('rebind-target.example.com', { family: 4 }, (err) => {
      expect(err).toBeInstanceOf(SsrfBlockedError);
      expect(lookupSpy).toHaveBeenCalled();
      done();
    });
  });
});
