import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { OAUTH_PROVIDER_PRESETS } from '@/features/authFiles/constants';
import { ErrorRulesEditor } from '@/features/providers/sheets/forms/ErrorRulesEditor';
import type { OAuthChannelRules } from '@/types/visualConfig';
import { invalidOAuthRule, isValidOAuthChannel } from '../../visualOAuthErrorRules';
import { FieldShell } from '../fields/FieldPrimitives';
import { getValidationMessage } from './shared';
import styles from './Blocks.module.scss';

/** Show what needs attention first; rules of another channel would otherwise stay hidden. */
const initialChannel = (groups: OAuthChannelRules[]) =>
  invalidOAuthRule(groups)?.channel ??
  groups.find((group) => !isValidOAuthChannel(group.channel))?.channel ??
  groups.find((group) => group.rules.length > 0)?.channel ??
  'copilot';

export function OAuthErrorRulesEditor({
  value,
  disabled,
  onChange,
}: {
  value: OAuthChannelRules[];
  disabled: boolean;
  onChange: (groups: OAuthChannelRules[]) => void;
}) {
  const { t } = useTranslation();
  const listId = useId();
  const [selection, setSelection] = useState(() => initialChannel(value));
  const normalized = selection.trim().toLowerCase();
  const current =
    value.find(({ channel }) => channel === selection) ??
    value.find(({ channel }) => channel.trim().toLowerCase() === normalized);
  const channel = current?.channel ?? normalized;
  const errorId = listId + '-channel-error';
  const channelError =
    channel && !isValidOAuthChannel(channel)
      ? getValidationMessage(t, 'invalid_channel')
      : undefined;
  const options = new Set([...OAUTH_PROVIDER_PRESETS, ...value.map((group) => group.channel)]);
  return (
    <div className={styles.blockStack}>
      <FieldShell
        label={t('config_management.visual.additions.oauthErrorRules.channel')}
        htmlFor={listId + '-channel'}
        error={channelError}
        errorId={errorId}
      >
        <input
          className="input"
          id={listId + '-channel'}
          list={listId}
          value={selection}
          onChange={(event) => setSelection(event.target.value)}
          disabled={disabled}
          aria-invalid={channelError ? true : undefined}
          aria-describedby={channelError ? errorId : undefined}
          spellCheck={false}
          autoComplete="off"
        />
        <datalist id={listId}>
          {Array.from(options, (name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </FieldShell>
      <ErrorRulesEditor
        trimMatches
        key={channel}
        rules={current?.rules ?? []}
        // Existing rules under an unusable name stay removable; new ones cannot be added.
        disabled={disabled || !channel || (Boolean(channelError) && !current)}
        onChange={(rules) => {
          if (!rules.length) onChange(value.filter((group) => group.channel !== channel));
          else if (current)
            onChange(value.map((group) => (group === current ? { channel, rules } : group)));
          else onChange([...value, { channel, rules }]);
        }}
      />
    </div>
  );
}
