import type { TFunction } from 'i18next';
import { MAX_CREDENTIAL_WEIGHT } from '@/utils/credentialWeight';
import { PROVIDER_DESCRIPTORS } from '../../descriptors';
import { validateModelOptions } from '../../modelOptions';
import { validateRuntimePolicy } from '../../runtimePolicy';
import { validateConnectionPool } from '../../validateConnectionPool';
import type { ProviderBrand, ProviderEntryFormInput } from '../../types';

export type FormScope = 'shared' | 'member' | 'standard';

/** Everything that would be saved; the model picked for a connectivity test is not. */
export const persistedForm = (form: ProviderEntryFormInput) =>
  JSON.stringify({ ...form, testModel: '' });

export function validateProviderForm(
  form: ProviderEntryFormInput,
  initialForm: ProviderEntryFormInput,
  brand: ProviderBrand,
  mode: 'create' | 'edit',
  scope: FormScope,
  t: TFunction
): string | null {
  const descriptor = PROVIDER_DESCRIPTORS[brand];
  const poolError = validateConnectionPool(form.connectionPool, initialForm.connectionPool);
  if (poolError) return t(poolError);
  const modelError = validateModelOptions(form.models);
  if (modelError) return t(modelError);
  if (form.runtimePolicy) {
    const policyError = validateRuntimePolicy(
      form.runtimePolicy,
      descriptor.supportsRequestScopedErrors
    );
    if (policyError) return t(policyError);
  }
  if (descriptor.supportsName && !form.name.trim()) {
    return t('providersPage.form.validation.nameRequired');
  }
  if (scope !== 'shared' && descriptor.supportsApiKey && mode === 'create' && !form.apiKey.trim()) {
    return t('providersPage.form.validation.apiKeyRequired');
  }
  if (scope !== 'member' && descriptor.baseUrlRequired && !form.baseUrl.trim()) {
    return t('providersPage.form.validation.baseUrlRequired');
  }
  if (form.cloak?.sensitiveWordsInvalidDraft) {
    return t('sensitive_replacements.duplicate_key');
  }
  if (form.priority !== undefined && !Number.isSafeInteger(form.priority)) {
    return t('plugin_management.invalid_priority');
  }
  const weights = [
    ...(brand === 'openaiCompatibility'
      ? (form.apiKeyEntries ?? []).map((entry) => entry.weight)
      : []),
    ...(brand !== 'openaiCompatibility' ? [form.weight] : []),
  ];
  if (weights.some((weight) => weight !== undefined && !Number.isSafeInteger(weight))) {
    return t('providersPage.form.validation.weightInteger');
  }
  if (weights.some((weight) => weight !== undefined && weight > MAX_CREDENTIAL_WEIGHT)) {
    return t('providersPage.form.validation.weightMax', { max: MAX_CREDENTIAL_WEIGHT });
  }
  return null;
}
