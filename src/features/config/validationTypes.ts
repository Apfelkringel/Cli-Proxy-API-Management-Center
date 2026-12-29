import type { VisualConfigFieldPath, VisualConfigValidationErrorCode } from '@/types/visualConfig';

/** Replacement maps whose editor can hold rows that a map cannot represent. */
export type LiteralDraftField = 'antigravitySensitiveWordsReplace' | 'devinSensitiveWordsReplace';

export type ConfigValidationField =
  VisualConfigFieldPath | LiteralDraftField | 'rmSecretKey' | 'pluginStoreAuth';

export type ConfigValidationErrorCode =
  | VisualConfigValidationErrorCode
  | 'secret_key_too_long'
  | 'duplicate_key'
  | 'required_field'
  | 'invalid_channel';

export type ConfigValidationErrors = Partial<
  Record<ConfigValidationField, ConfigValidationErrorCode>
>;
