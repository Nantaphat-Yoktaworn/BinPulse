import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * Checks whether an IPv4 or IPv6 literal belongs to loopback, private, link-local,
 * CGNAT/Tailscale, multicast, or unspecified address ranges (SSRF protection).
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const trimmed = ip.trim().toLowerCase();

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (trimmed.startsWith('::ffff:')) {
    const mappedV4 = trimmed.slice(7);
    if (net.isIP(mappedV4) === 4) {
      return isPrivateOrReservedIp(mappedV4);
    }
  }

  const version = net.isIP(trimmed);
  if (version === 4) {
    const parts = trimmed.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8 RFC1918
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 cloud metadata / link-local
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918 / Docker bridges
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918 LAN
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT / Tailscale VPN
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (version === 6) {
    if (trimmed === '::' || trimmed === '::1') return true; // Unspecified & loopback
    // Block all IPv4-mapped / translated / 6to4 / NAT64 / documentation IPv6 addresses
    if (
      trimmed.startsWith('::ffff:') ||
      trimmed.startsWith('0:0:0:0:0:ffff:') ||
      trimmed.startsWith('64:ff9b:') ||
      trimmed.startsWith('2001:db8:') ||
      trimmed.startsWith('2002:') ||
      trimmed.startsWith('100::')
    ) {
      return true;
    }
    if (trimmed.startsWith('fc') || trimmed.startsWith('fd')) return true; // Unique local (fc00::/7)
    if (trimmed.startsWith('fe8') || trimmed.startsWith('fe9') || trimmed.startsWith('fea') || trimmed.startsWith('feb')) {
      return true; // Link-local (fe80::/10)
    }
    if (trimmed.startsWith('ff')) return true; // Multicast
    return false;
  }

  return true;
}

export interface SafeWebhookCheckResult {
  ok: boolean;
  normalizedUrl?: string;
  reason?: string;
}

/**
 * Validates that a user-configured outbound webhook URL is an external HTTPS endpoint
 * and cannot be abused for SSRF against localhost, LAN, VPN, cloud metadata, or Docker containers.
 */
export function validateWebhookUrlFormat(rawUrl: string): SafeWebhookCheckResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: 'Webhook URL must be a valid URL' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Webhook URL must use https:// for security' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Webhook URL must not embed credentials' };
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    !host.includes('.') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    host.endsWith('.arpa')
  ) {
    return { ok: false, reason: 'Webhook hostname must be a public external domain' };
  }

  if (net.isIP(host) !== 0 && isPrivateOrReservedIp(host)) {
    return { ok: false, reason: 'Private, loopback, or reserved IP addresses are not permitted' };
  }

  return { ok: true, normalizedUrl: parsed.toString() };
}

/**
 * Sends a JSON POST to an external HTTPS webhook with DNS resolution check (blocks DNS rebinding / nip.io),
 * redirect blocking, and a strict 5-second timeout.
 */
export async function postSafeExternalWebhook(
  rawUrl: string,
  payload: Record<string, unknown>,
  timeoutMs = 5000
): Promise<{ ok: boolean; status: number }> {
  const check = validateWebhookUrlFormat(rawUrl);
  if (!check.ok || !check.normalizedUrl) {
    throw new Error(check.reason ?? 'Blocked unsafe webhook URL');
  }

  const parsed = new URL(check.normalizedUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');

  if (net.isIP(host) === 0) {
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0) {
      throw new Error('Could not resolve webhook hostname');
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new Error('Webhook hostname resolves to a restricted internal IP address');
      }
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(check.normalizedUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: controller.signal,
    });
    return { ok: resp.ok, status: resp.status };
  } finally {
    clearTimeout(timer);
  }
}

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  const nLat = Number(lat);
  const nLng = Number(lng);
  return Number.isFinite(nLat) && Number.isFinite(nLng) && nLat >= -90 && nLat <= 90 && nLng >= -180 && nLng <= 180;
}
