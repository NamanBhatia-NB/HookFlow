import dns from 'dns';
import net from 'net';
import { SsrfBlockedError } from './errors';

export interface SsrfPolicy {
  allowLocalhost: boolean;
  allowHttp: boolean;
}

const BLOCKED_EXACT_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

const BLOCKED_HOSTNAME_SUFFIXES = ['.internal', '.local', '.localhost.localdomain'];

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    throw new SsrfBlockedError(`Invalid IPv4 address: ${ip}`);
  }
  return (((parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!) >>> 0);
}

function inCidr4(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const baseInt = ipv4ToInt(baseIp);
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

function intToIpv4(ipInt: number): string {
  return [
    (ipInt >>> 24) & 0xff,
    (ipInt >>> 16) & 0xff,
    (ipInt >>> 8) & 0xff,
    ipInt & 0xff,
  ].join('.');
}

function isBlockedIpv4(ip: string, allowLocalhost: boolean): boolean {
  const ipInt = ipv4ToInt(ip);

  if (inCidr4(ipInt, '127.0.0.0', 8)) {
    return !allowLocalhost;
  }

  return (
    inCidr4(ipInt, '0.0.0.0', 8) || // Current network / unspecified
    inCidr4(ipInt, '10.0.0.0', 8) || // RFC 1918 private
    inCidr4(ipInt, '100.64.0.0', 10) || // RFC 6598 CGNAT
    inCidr4(ipInt, '169.254.0.0', 16) || // Link-local & cloud metadata (169.254.169.254)
    inCidr4(ipInt, '172.16.0.0', 12) || // RFC 1918 private
    inCidr4(ipInt, '192.0.0.0', 24) || // IETF protocol assignments
    inCidr4(ipInt, '192.88.99.0', 24) || // 6to4 relay anycast
    inCidr4(ipInt, '192.168.0.0', 16) || // RFC 1918 private
    inCidr4(ipInt, '198.18.0.0', 15) || // Benchmarking
    inCidr4(ipInt, '224.0.0.0', 4) || // Multicast
    inCidr4(ipInt, '240.0.0.0', 4) // Reserved & broadcast
  );
}

function expandIpv6(ip: string): number[] {
  const withoutZone = ip.split('%')[0] ?? ip;
  const parts = withoutZone.split('::');
  if (parts.length > 2) {
    throw new SsrfBlockedError(`Invalid IPv6 address: ${ip}`);
  }

  const parseSegmentGroup = (segment: string): number[] => {
    if (!segment) return [];
    const tokens = segment.split(':');
    const result: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      if (token.includes('.')) {
        if (i !== tokens.length - 1) {
          throw new SsrfBlockedError(`Invalid embedded IPv4 in IPv6: ${ip}`);
        }
        const v4 = ipv4ToInt(token);
        result.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        const parsed = parseInt(token, 16);
        if (Number.isNaN(parsed) || parsed < 0 || parsed > 0xffff) {
          throw new SsrfBlockedError(`Invalid IPv6 segment: ${ip}`);
        }
        result.push(parsed);
      }
    }
    return result;
  };

  if (parts.length === 1) {
    const groups = parseSegmentGroup(parts[0]!);
    if (groups.length !== 8) {
      throw new SsrfBlockedError(`Invalid IPv6 address length: ${ip}`);
    }
    return groups;
  }

  const left = parseSegmentGroup(parts[0]!);
  const right = parseSegmentGroup(parts[1]!);
  const missing = 8 - (left.length + right.length);
  if (missing < 1) {
    throw new SsrfBlockedError(`Invalid compressed IPv6 address: ${ip}`);
  }
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIpv6(ip: string, allowLocalhost: boolean): boolean {
  const g = expandIpv6(ip);

  const isUnspecified = g.every((part) => part === 0);
  if (isUnspecified) {
    return true;
  }

  const isLoopback =
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0 &&
    g[6] === 0 &&
    g[7] === 1;
  if (isLoopback) {
    return !allowLocalhost;
  }

  // IPv4-mapped IPv6 (::ffff:0:0/96)
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0xffff
  ) {
    const v4Int = ((g[6]! << 16) | g[7]!) >>> 0;
    return isBlockedIpv4(intToIpv4(v4Int), allowLocalhost);
  }

  // IPv4-compatible IPv6 (::/96 other than :: and ::1)
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0
  ) {
    const v4Int = ((g[6]! << 16) | g[7]!) >>> 0;
    return isBlockedIpv4(intToIpv4(v4Int), allowLocalhost);
  }

  // NAT64 (64:ff9b::/96 and 64:ff9b:1::/48)
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
    const v4Int = ((g[6]! << 16) | g[7]!) >>> 0;
    return isBlockedIpv4(intToIpv4(v4Int), allowLocalhost);
  }
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0x0001) {
    return true;
  }

  // Discard prefix (100::/64)
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) {
    return true;
  }

  // Unique Local Address (fc00::/7)
  if ((g[0]! & 0xfe00) === 0xfc00) {
    return true;
  }

  // Link-local (fe80::/10)
  if ((g[0]! & 0xffc0) === 0xfe80) {
    return true;
  }

  // Deprecated site-local (fec0::/10)
  if ((g[0]! & 0xffc0) === 0xfec0) {
    return true;
  }

  // Multicast (ff00::/8)
  if ((g[0]! & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

export function isIpAddressBlocked(ip: string, allowLocalhost: boolean): boolean {
  const cleanIp = ip.replace(/^\[|\]$/g, '');
  if (net.isIPv4(cleanIp)) {
    return isBlockedIpv4(cleanIp, allowLocalhost);
  }
  if (net.isIPv6(cleanIp)) {
    return isBlockedIpv6(cleanIp, allowLocalhost);
  }
  return true;
}

function normalizeHostname(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
}

function isLocalhostHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname.endsWith('.localhost');
}

export function validateUrlSyntaxAndHost(rawUrl: string, policy: SsrfPolicy): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError('Invalid webhook URL');
  }

  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError('Webhook URL must not include embedded credentials');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new SsrfBlockedError('Webhook URL must use http or https protocol');
  }

  if (parsed.protocol === 'http:' && !policy.allowHttp) {
    throw new SsrfBlockedError('Plain HTTP webhook URLs are disabled; HTTPS is required');
  }

  const host = normalizeHostname(parsed.hostname);
  if (!host) {
    throw new SsrfBlockedError('Webhook URL must contain a valid hostname');
  }

  if (BLOCKED_EXACT_HOSTNAMES.has(host)) {
    throw new SsrfBlockedError(`Destination host "${host}" is blocked by SSRF policy`);
  }

  if (BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new SsrfBlockedError(`Internal hostname "${host}" is blocked by SSRF policy`);
  }

  if (isLocalhostHostname(host) && !policy.allowLocalhost) {
    throw new SsrfBlockedError('Localhost webhook destinations are disabled in this environment');
  }

  // Reject non-canonical numeric IP representations that URL may normalize or that bypass text checks
  if (net.isIP(host) !== 0) {
    if (isIpAddressBlocked(host, policy.allowLocalhost)) {
      throw new SsrfBlockedError(`Destination IP "${host}" is blocked by SSRF policy`);
    }
  }

  return parsed;
}

export async function assertSafeWebhookUrl(
  rawUrl: string,
  policy: SsrfPolicy,
): Promise<{ url: URL; addresses: dns.LookupAddress[] }> {
  const url = validateUrlSyntaxAndHost(rawUrl, policy);
  const host = normalizeHostname(url.hostname);

  const ipVersion = net.isIP(host);
  if (ipVersion !== 0) {
    if (isIpAddressBlocked(host, policy.allowLocalhost)) {
      throw new SsrfBlockedError(`Destination IP "${host}" is blocked by SSRF policy`);
    }
    return {
      url,
      addresses: [{ address: host, family: ipVersion }],
    };
  }

  let addresses: dns.LookupAddress[];
  try {
    addresses = await dns.promises.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new SsrfBlockedError(`Unable to resolve webhook hostname "${host}"`);
  }

  if (addresses.length === 0) {
    throw new SsrfBlockedError(`Webhook hostname "${host}" resolved to no IP addresses`);
  }

  for (const record of addresses) {
    if (isIpAddressBlocked(record.address, policy.allowLocalhost)) {
      throw new SsrfBlockedError(
        `Resolved IP "${record.address}" for "${host}" is blocked by SSRF policy`,
      );
    }
  }

  return { url, addresses };
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | dns.LookupAddress[],
  family?: number,
) => void;

export function createSsrfSafeLookup(policy: SsrfPolicy) {
  return (
    hostname: string,
    options: dns.LookupOptions,
    callback: LookupCallback,
  ): void => {
    const normalized = normalizeHostname(hostname);

    if (
      BLOCKED_EXACT_HOSTNAMES.has(normalized) ||
      BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => normalized.endsWith(suffix)) ||
      (isLocalhostHostname(normalized) && !policy.allowLocalhost)
    ) {
      callback(new SsrfBlockedError(`Destination host "${normalized}" is blocked by SSRF policy`) as NodeJS.ErrnoException, '');
      return;
    }

    const ipVersion = net.isIP(normalized);
    if (ipVersion !== 0) {
      if (isIpAddressBlocked(normalized, policy.allowLocalhost)) {
        callback(new SsrfBlockedError(`Destination IP "${normalized}" is blocked by SSRF policy`) as NodeJS.ErrnoException, '');
        return;
      }
      if (options.all) {
        callback(null, [{ address: normalized, family: ipVersion }]);
      } else {
        callback(null, normalized, ipVersion);
      }
      return;
    }

    dns.lookup(normalized, { all: true, verbatim: true }, (err, addresses) => {
      if (err) {
        callback(err, '');
        return;
      }

      if (!addresses || addresses.length === 0) {
        callback(
          new SsrfBlockedError(`Webhook hostname "${normalized}" resolved to no IP addresses`) as NodeJS.ErrnoException,
          '',
        );
        return;
      }

      for (const addr of addresses) {
        if (isIpAddressBlocked(addr.address, policy.allowLocalhost)) {
          callback(
            new SsrfBlockedError(
              `Resolved IP "${addr.address}" for "${normalized}" is blocked by SSRF policy`,
            ) as NodeJS.ErrnoException,
            '',
          );
          return;
        }
      }

      const requestedFamily = options.family;
      const filtered =
        requestedFamily === 4 || requestedFamily === 6
          ? addresses.filter((a) => a.family === requestedFamily)
          : addresses;

      if (filtered.length === 0) {
        const notFoundErr = Object.assign(new Error(`No IPv${requestedFamily} record for ${normalized}`), {
          code: 'ENOTFOUND',
        }) as NodeJS.ErrnoException;
        callback(notFoundErr, '');
        return;
      }

      if (options.all) {
        callback(null, filtered);
      } else {
        const chosen = filtered[0]!;
        callback(null, chosen.address, chosen.family);
      }
    });
  };
}
