import { memo, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { FieldLabel } from '@/components/ui/FieldLabel';
import type {
  PluginStoreAuthApplyTo,
  PluginStoreAuthRule,
  PluginStoreAuthType,
} from '@/types/visualConfig';
import { makeClientId } from '@/types/visualConfig';
import {
  changePluginStoreAuthType,
  missingPluginStoreAuthFields,
  type PluginStoreAuthField,
} from '../../visualPluginStoreAuth';
import { FieldShell } from '../fields/FieldPrimitives';
import { ExpandableInput } from './ExpandableInput';
import { getValidationMessage } from './shared';
import styles from './Blocks.module.scss';

const PLUGIN_STORE_AUTH_TYPE_OPTIONS: Array<{ value: PluginStoreAuthType; labelKey: string }> = [
  { value: 'bearer', labelKey: 'config_management.visual.sections.system.store_auth_type_bearer' },
  {
    value: 'github-token',
    labelKey: 'config_management.visual.sections.system.store_auth_type_github_token',
  },
  { value: 'basic', labelKey: 'config_management.visual.sections.system.store_auth_type_basic' },
  { value: 'header', labelKey: 'config_management.visual.sections.system.store_auth_type_header' },
  { value: 'none', labelKey: 'config_management.visual.sections.system.store_auth_type_none' },
];

const PLUGIN_STORE_AUTH_APPLY_TO_OPTIONS: Array<{
  value: PluginStoreAuthApplyTo;
  labelKey: string;
}> = [
  {
    value: 'registry',
    labelKey: 'config_management.visual.sections.system.store_auth_apply_registry',
  },
  {
    value: 'metadata',
    labelKey: 'config_management.visual.sections.system.store_auth_apply_metadata',
  },
  {
    value: 'artifact',
    labelKey: 'config_management.visual.sections.system.store_auth_apply_artifact',
  },
];

const createPluginStoreAuthRule = (): PluginStoreAuthRule => ({
  id: makeClientId(),
  match: '',
  applyTo: [],
  type: 'bearer',
  tokenEnv: '',
  usernameEnv: '',
  passwordEnv: '',
  headerName: '',
  headerValueEnv: '',
  allowInsecure: false,
});

export const PluginStoreAuthEditor = memo(function PluginStoreAuthEditor({
  value,
  disabled,
  onChange,
}: {
  value: PluginStoreAuthRule[];
  disabled?: boolean;
  onChange: (next: PluginStoreAuthRule[]) => void;
}) {
  const { t } = useTranslation();
  const id = useId();

  const replaceRule = (next: PluginStoreAuthRule) =>
    onChange(value.map((rule) => (rule.id === next.id ? next : rule)));
  const updateRule = (id: string, patch: Partial<PluginStoreAuthRule>) => {
    onChange(value.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)));
  };
  const addRule = () => onChange([...value, createPluginStoreAuthRule()]);
  const removeRule = (id: string) => onChange(value.filter((rule) => rule.id !== id));
  const toggleApplyTo = (rule: PluginStoreAuthRule, kind: PluginStoreAuthApplyTo) => {
    const nextApplyTo = rule.applyTo.includes(kind)
      ? rule.applyTo.filter((item) => item !== kind)
      : [...rule.applyTo, kind];
    updateRule(rule.id, { applyTo: nextApplyTo });
  };

  const renderField = (
    rule: PluginStoreAuthRule,
    field: PluginStoreAuthField,
    label: string,
    placeholder?: string
  ) => {
    const fieldId = `${id}-${rule.id}-${field}`;
    const error = missingPluginStoreAuthFields(rule).has(field)
      ? getValidationMessage(t, 'required_field')
      : undefined;
    return (
      <FieldShell label={label} htmlFor={fieldId} error={error} errorId={`${fieldId}-error`}>
        <ExpandableInput
          id={fieldId}
          value={rule[field]}
          placeholder={placeholder}
          errorId={error ? `${fieldId}-error` : undefined}
          disabled={disabled}
          onChange={(next) => updateRule(rule.id, { [field]: next })}
        />
      </FieldShell>
    );
  };

  return (
    <div className={styles.storeAuthEditor}>
      {value.length === 0 ? (
        <p className={styles.storeAuthEmpty}>
          {t('config_management.visual.sections.system.store_auth_empty')}
        </p>
      ) : null}
      {value.map((rule) => {
        const usesToken = rule.type === 'bearer' || rule.type === 'github-token';
        const usesBasic = rule.type === 'basic';
        const usesHeader = rule.type === 'header';
        return (
          <div key={rule.id} className={styles.storeAuthRule}>
            <div className={styles.storeAuthRuleHeader}>
              <strong>
                {rule.match || t('config_management.visual.sections.system.store_auth_rule')}
              </strong>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => removeRule(rule.id)}
                disabled={disabled}
              >
                {t('config_management.visual.common.delete')}
              </Button>
            </div>
            <div className={styles.storeAuthGrid}>
              {renderField(
                rule,
                'match',
                t('config_management.visual.sections.system.store_auth_match'),
                'https://api.github.com/repos/owner/repo/releases/'
              )}
              <FieldShell
                label={t('config_management.visual.sections.system.store_auth_type')}
                labelId={`${id}-${rule.id}-type-label`}
                htmlFor={`${id}-${rule.id}-type`}
              >
                <Select
                  id={`${id}-${rule.id}-type`}
                  ariaLabelledBy={`${id}-${rule.id}-type-label`}
                  value={rule.type}
                  options={PLUGIN_STORE_AUTH_TYPE_OPTIONS.map((option) => ({
                    value: option.value,
                    label: t(option.labelKey),
                  }))}
                  disabled={disabled}
                  onChange={(type) =>
                    replaceRule(changePluginStoreAuthType(rule, type as PluginStoreAuthType))
                  }
                />
              </FieldShell>
            </div>

            {/* 复选框组：以「应用到」命名；「都不选 = 全部」收进组名后的 InfoTip。 */}
            <div
              className={styles.storeAuthApplyTo}
              role="group"
              aria-labelledby={`${id}-${rule.id}-apply-to`}
              aria-describedby={`${id}-${rule.id}-apply-to-hint`}
            >
              <FieldLabel
                id={`${id}-${rule.id}-apply-to`}
                label={t('config_management.visual.sections.system.store_auth_apply_to')}
                hint={t('config_management.visual.sections.system.store_auth_apply_to_hint')}
                hintId={`${id}-${rule.id}-apply-to-hint`}
                className={styles.storeAuthApplyToLabel}
              />
              <div className={styles.storeAuthCheckboxes}>
                {PLUGIN_STORE_AUTH_APPLY_TO_OPTIONS.map((option) => (
                  <label key={option.value} className={styles.storeAuthCheckbox}>
                    <input
                      type="checkbox"
                      checked={rule.applyTo.includes(option.value)}
                      disabled={disabled}
                      onChange={() => toggleApplyTo(rule, option.value)}
                    />
                    <span>{t(option.labelKey)}</span>
                  </label>
                ))}
              </div>
            </div>

            {usesToken
              ? renderField(
                  rule,
                  'tokenEnv',
                  t('config_management.visual.sections.system.store_auth_token_env'),
                  'CLIPROXY_PLUGIN_STORE_TOKEN'
                )
              : null}

            {usesBasic ? (
              <div className={styles.storeAuthGrid}>
                {renderField(
                  rule,
                  'usernameEnv',
                  t('config_management.visual.sections.system.store_auth_username_env')
                )}
                {renderField(
                  rule,
                  'passwordEnv',
                  t('config_management.visual.sections.system.store_auth_password_env')
                )}
              </div>
            ) : null}

            {usesHeader ? (
              <div className={styles.storeAuthGrid}>
                {renderField(
                  rule,
                  'headerName',
                  t('config_management.visual.sections.system.store_auth_header_name'),
                  'X-Plugin-Token'
                )}
                {renderField(
                  rule,
                  'headerValueEnv',
                  t('config_management.visual.sections.system.store_auth_header_value_env')
                )}
              </div>
            ) : null}

            <label className={styles.storeAuthCheckbox}>
              <input
                type="checkbox"
                checked={rule.allowInsecure}
                disabled={disabled}
                onChange={(event) => updateRule(rule.id, { allowInsecure: event.target.checked })}
              />
              <span>{t('config_management.visual.sections.system.store_auth_allow_insecure')}</span>
            </label>
          </div>
        );
      })}
      <div className={styles.actionRow}>
        <Button variant="secondary" size="sm" onClick={addRule} disabled={disabled}>
          {t('config_management.visual.sections.system.store_auth_add')}
        </Button>
      </div>
    </div>
  );
});
