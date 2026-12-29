import type { TFunction } from 'i18next';
import type { AuthFileItem, CredentialRecovery } from '@/types/authFile';
import { validateDevinCallback, type DevinCallbackError } from '@/features/oauth/devinOAuth';
import { normalizeOAuthProviderKey } from '@/utils/providerKeys';
import { isSafeHttpUrl } from '@/utils/safeUrl';

/**
 * The backend's own verdict: automatic renewal hit a terminal rejection and only a sign-in on
 * this instance can fix it. `next_action: sign_in` is only sent alongside it. v8 reports the
 * other recovery fields for every credential, so nothing else earns a prompt.
 */
export const needsRecoverySignIn = (recovery: CredentialRecovery | undefined): boolean =>
  recovery?.requiresSignIn === true || recovery?.action === 'sign_in';

export const fileNeedsRecoverySignIn = (file: Pick<AuthFileItem, 'recovery'>) =>
  needsRecoverySignIn(file.recovery);

/** "Expired" tells why sign-in is needed; otherwise the plain request. */
export const recoverySignInLabel = (t: TFunction, recovery: CredentialRecovery | undefined) =>
  t(
    recovery?.renewal === 'expired_sign_in_required'
      ? 'recovery.expired_sign_in_required'
      : 'recovery.sign_in_required'
  );

/**
 * Validate a pasted recovery callback against the current attempt's state.
 * Devin keeps its strict query validator; other providers and plugins accept
 * any safe http(s) callback carrying the matching state in query or fragment.
 */
export function validateRecoveryCallback(
  provider: string,
  input: string,
  expectedState?: string
): DevinCallbackError | undefined {
  if (normalizeOAuthProviderKey(provider) === 'devin') {
    return validateDevinCallback(input, expectedState);
  }
  const trimmed = input.trim();
  if (!isSafeHttpUrl(trimmed)) return 'invalid';
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return 'invalid';
  }
  const queryStates = url.searchParams
    .getAll('state')
    .map((value) => value.trim())
    .filter(Boolean);
  const hashRaw = url.hash.replace(/^#/, '');
  const hashStates = hashRaw.includes('=')
    ? new URLSearchParams(hashRaw)
        .getAll('state')
        .map((value) => value.trim())
        .filter(Boolean)
    : [];
  const states = queryStates.length > 0 ? queryStates : hashStates;
  if (states.length !== 1) return 'invalid';
  if (!expectedState || states[0] !== expectedState) return 'state_mismatch';
  return undefined;
}
