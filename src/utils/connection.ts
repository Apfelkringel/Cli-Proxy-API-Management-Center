import { DEFAULT_API_PORT, MANAGEMENT_API_PREFIX } from './constants';

const stripKnownSuffixes = (pathname: string): string => {
  let clean = pathname.replace(/\/+$/g, '');
  clean = clean.replace(/\/management\.html$/i, '');
  clean = clean.replace(/\/+$/g, '');
  clean = clean.replace(/\/v8\/management$/i, '');
  clean = clean.replace(/\/+$/g, '');
  return clean;
};

export const normalizeApiBase = (input: string): string => {
  const trimmed = (input || '').trim();
  if (!trimmed) return '';

  // Distinguish non-HTTP schemes (javascript:, file:, data:, ftp://) from host:port (localhost:8317).
  const hasExplicitScheme = /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i.test(trimmed);
  if (hasExplicitScheme && !/^https?:\/\//i.test(trimmed)) {
    return '';
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    if (!parsed.hostname) {
      return '';
    }
    const cleanPath = stripKnownSuffixes(parsed.pathname);
    return `${parsed.origin}${cleanPath}`;
  } catch {
    // Fallback for malformed inputs: still discard fragment/query and normalize suffixes.
    const withoutFragmentOrQuery = candidate.split(/[?#]/, 1)[0];
    const clean = stripKnownSuffixes(withoutFragmentOrQuery);
    return clean;
  }
};

/** An unusable address yields null: the key must never go to a server the user did not enter. */
export const resolveLoginBase = (input: string, detectedBase: string): string | null =>
  input.trim() ? normalizeApiBase(input) || null : detectedBase;

export const computeApiUrl = (base: string): string => {
  const normalized = normalizeApiBase(base);
  if (!normalized) return '';
  return `${normalized}${MANAGEMENT_API_PREFIX}`;
};

export const detectApiBaseFromLocation = (): string => {
  const fallback = `http://localhost:${DEFAULT_API_PORT}`;
  if (typeof window === 'undefined' || !window.location) {
    return fallback;
  }
  try {
    const { protocol, hostname, port } = window.location;
    if ((protocol !== 'http:' && protocol !== 'https:') || !hostname) {
      return fallback;
    }
    const normalizedPort = port ? `:${port}` : '';
    return normalizeApiBase(`${protocol}//${hostname}${normalizedPort}`) || fallback;
  } catch (error) {
    console.warn('Failed to detect api base from location, fallback to default', error);
    return fallback;
  }
};
