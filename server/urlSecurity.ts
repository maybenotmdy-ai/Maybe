import net from 'net';

/**
 * Validates user-supplied external endpoint URLs to block SSRF against
 * loopback, link-local metadata, or private RFC1918 IP ranges.
 */
export function validateExternalEndpointUrl(
  rawUrl: string,
  options?: { requireHttps?: boolean }
): {
  valid: boolean;
  parsed?: URL;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'Endpoint URL is empty.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid URL format.' };
  }

  if (options?.requireHttps) {
    if (parsed.protocol !== 'https:') {
      return {
        valid: false,
        error: 'Secure HTTPS URL (https://) is required for external backend communication.',
      };
    }
  } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: 'Only HTTP/HTTPS URLs are permitted.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { valid: false, error: 'Loopback and local internal hosts are blocked for security.' };
  }

  if (net.isIPv4(host)) {
    const parts = host.split('.').map(Number);
    const [a, b] = parts;
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return { valid: false, error: 'Private or link-local IP addresses are blocked.' };
    }
  } else if (net.isIPv6(host)) {
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80') || host === '::1') {
      return { valid: false, error: 'Private or loopback IPv6 addresses are blocked.' };
    }
  }

  return { valid: true, parsed };
}
