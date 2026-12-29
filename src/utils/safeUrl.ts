/**
 * Strict URL validation and credential-stripping helpers for external links,
 * OAuth dialogs, plugin assets, and displayed endpoints/proxies.
 */

const HTTP_PROTOCOLS = new Set(['http:', 'https:']);

export const isSafeHttpUrl = (value: string | null | undefined): boolean => {
  const trimmed = String(value ?? '').trim();
  if (!trimmed || trimmed.startsWith('//')) return false;
  try {
    const parsed = new URL(trimmed);
    return HTTP_PROTOCOLS.has(parsed.protocol.toLowerCase());
  } catch {
    return false;
  }
};

export const sanitizeHttpUrl = (value: string | null | undefined): string => {
  const trimmed = String(value ?? '').trim();
  return isSafeHttpUrl(trimmed) ? trimmed : '';
};

/**
 * Format an upstream or proxy URL for safe display without leaking embedded
 * userinfo (`user:pass@`) or query/hash tokens (`?api_key=...`).
 */
export const formatDisplayUrl = (value: string | null | undefined): string => {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  const candidate = hasScheme ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (!parsed.host) return '';
    const pathname = parsed.pathname.replace(/\/+$/, '');
    const prefix = hasScheme ? `${parsed.protocol}//` : '';
    return `${prefix}${parsed.host}${pathname}`;
  } catch {
    // Strip credentials/query defensively even when URL parsing fails (e.g. templates).
    return trimmed
      .replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/i, '$1')
      .replace(/[?#].*$/, '')
      .replace(/\/+$/, '');
  }
};
