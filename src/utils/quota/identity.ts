import { deriveAuthFileIdentity } from '@/features/authFiles/identity';
import type { AuthFileItem } from '@/types';
import { normalizeRecentRequestAuthIndex } from '@/utils/recentRequests';
import { isDevinFile, isPluginQuotaFile, resolveAuthProvider } from './validators';

const QUOTA_IDENTITY_SEPARATOR = '\0';

/**
 * Devin and backend quota providers can expose multiple credential identities
 * from one physical file, distinguished by auth_index. MiniMax keys have no
 * file at all, so a replaced key must not inherit the old numbers.
 */
export function getQuotaCacheKey(file: AuthFileItem): string {
  const isMinimax = resolveAuthProvider(file) === 'minimax';
  if (!isDevinFile(file) && !isPluginQuotaFile(file) && !isMinimax) return file.name;
  const authIndex = normalizeRecentRequestAuthIndex(file.authIndex);
  return `${file.name}${QUOTA_IDENTITY_SEPARATOR}${authIndex ?? ''}`;
}

/** Name the account like the accounts page does, never by its `account` (a secret). */
export function getQuotaDisplayName(file: AuthFileItem): string {
  const { primary, kind } = deriveAuthFileIdentity(file);
  if (kind !== 'fileName' || (!isDevinFile(file) && !isPluginQuotaFile(file))) return primary;
  // One file can hold several accounts, which then differ in nothing but the index.
  const authIndex = normalizeRecentRequestAuthIndex(file.authIndex);
  return authIndex ? `${primary} · ${authIndex}` : primary;
}

/** Resolve a cache identity back to the physical filename used by file mutations. */
export function getQuotaCacheFileName(key: string): string {
  const separatorIndex = key.indexOf(QUOTA_IDENTITY_SEPARATOR);
  return separatorIndex === -1 ? key : key.slice(0, separatorIndex);
}
