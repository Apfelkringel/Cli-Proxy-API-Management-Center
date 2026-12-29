import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { InfoTip } from '@/components/ui/Tooltip';
import { ROUTING_STRATEGIES, type RoutingSettings, type RoutingStrategy } from '@/types/routing';
import { parseCount } from '../logic';
import styles from '../RoutingPage.module.scss';

const strategyKey = (strategy: RoutingStrategy) => strategy.replace(/-/g, '_');

export interface PolicyPanelProps {
  settings: RoutingSettings;
  disabled?: boolean;
  onChange: (next: RoutingSettings) => void;
}

function StrategyMark({ strategy }: { strategy: RoutingStrategy }) {
  // Three dots: even (round-robin), graded (weighted), first one filled (fill-first).
  const opacities =
    strategy === 'round-robin'
      ? [1, 1, 1]
      : strategy === 'weighted-round-robin'
        ? [1, 0.6, 0.3]
        : [1, 0.25, 0.25];
  return (
    <svg width="18" height="10" viewBox="0 0 18 10" aria-hidden="true" focusable="false">
      {opacities.map((opacity, index) => (
        <circle
          key={index}
          cx={3 + index * 6}
          cy={5}
          r={2.4}
          fill="currentColor"
          opacity={opacity}
        />
      ))}
    </svg>
  );
}

interface CountFieldProps {
  id: string;
  label: string;
  hint: string;
  value: number;
  disabled: boolean;
  onChange: (value: number) => void;
}

/**
 * A whole number that can be cleared and retyped. Only valid input reaches the draft; leaving the
 * field shows the number the draft really holds.
 */
function CountField({ id, label, hint, value, disabled, onChange }: CountFieldProps) {
  const { t } = useTranslation();
  const [text, setText] = useState<string | null>(null);
  const invalid = text !== null && parseCount(text) === null;
  return (
    <div className={styles.numberRow}>
      <div className={styles.numberField}>
        <FieldLabel
          htmlFor={id}
          label={label}
          hint={hint}
          hintId={`${id}-desc`}
          className={styles.policyRowText}
          labelClassName={styles.policyRowLabel}
        />
        <input
          id={id}
          aria-describedby={invalid ? `${id}-desc ${id}-error` : `${id}-desc`}
          aria-invalid={invalid || undefined}
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={text ?? String(value)}
          disabled={disabled}
          onChange={(event) => {
            setText(event.target.value);
            const next = parseCount(event.target.value);
            if (next !== null) onChange(next);
          }}
          onBlur={() => setText(null)}
        />
      </div>
      {invalid ? (
        <p id={`${id}-error`} className={styles.fieldError} role="alert">
          {t('config_management.visual.validation.non_negative_integer')}
        </p>
      ) : null}
    </div>
  );
}

export function PolicyPanel({ settings, disabled = false, onChange }: PolicyPanelProps) {
  const { t } = useTranslation();
  const id = useId();
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const update = (patch: Partial<RoutingSettings>) => onChange({ ...settings, ...patch });

  const selectStrategy = (index: number) => {
    const strategy =
      ROUTING_STRATEGIES[(index + ROUTING_STRATEGIES.length) % ROUTING_STRATEGIES.length];
    update({ strategy });
    optionRefs.current[ROUTING_STRATEGIES.indexOf(strategy)]?.focus();
  };

  const handleStrategyKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = ROUTING_STRATEGIES.indexOf(settings.strategy);
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      event.preventDefault();
      selectStrategy(current + 1);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault();
      selectStrategy(current - 1);
    }
  };

  return (
    <aside
      className={styles.policy}
      aria-labelledby={`${id}-title`}
      // The floating save bar lines up with this column (see RoutingSaveBar).
      data-routing-policy-column=""
    >
      <div className={styles.policyHead}>
        <h2 id={`${id}-title`} className={styles.policyTitle}>
          {t('routing.policy_title')}
        </h2>
        <InfoTip content={t('routing.policy_subtitle')} label={t('routing.policy_title')} />
      </div>

      <section className={styles.policySection}>
        <div className={styles.policyLabelRow}>
          <h3 id={`${id}-strategy`} className={styles.policyLabel}>
            {t('routing.strategy_label')}
          </h3>
          {/* Every strategy explained at once, so they can be compared before choosing. */}
          <InfoTip
            label={t('routing.strategy_label')}
            content={
              <span className={styles.strategyTips}>
                {ROUTING_STRATEGIES.map((strategy) => (
                  <span key={strategy} className={styles.strategyTip}>
                    <strong>{t(`routing.strategy_${strategyKey(strategy)}`)}</strong>{' '}
                    {t(`routing.strategy_${strategyKey(strategy)}_desc`)}
                  </span>
                ))}
              </span>
            }
          />
        </div>
        <div
          role="radiogroup"
          aria-labelledby={`${id}-strategy`}
          className={styles.strategyGroup}
          onKeyDown={handleStrategyKeyDown}
        >
          {ROUTING_STRATEGIES.map((strategy, index) => {
            const checked = settings.strategy === strategy;
            return (
              <button
                key={strategy}
                ref={(node) => {
                  optionRefs.current[index] = node;
                }}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                disabled={disabled}
                className={checked ? styles.strategyOptionActive : styles.strategyOption}
                onClick={() => update({ strategy })}
              >
                <StrategyMark strategy={strategy} />
                {t(`routing.strategy_${strategyKey(strategy)}`)}
              </button>
            );
          })}
        </div>
      </section>

      <section className={styles.policyRow}>
        {/* The hidden hint copy describes both the switch and the InfoTip. */}
        <FieldLabel
          id={`${id}-affinity`}
          label={t('routing.affinity_label')}
          hint={t('routing.affinity_desc')}
          hintId={`${id}-affinity-desc`}
          className={styles.policyRowText}
          labelClassName={styles.policyRowLabel}
        />
        <ToggleSwitch
          checked={settings.sessionAffinity}
          disabled={disabled}
          onChange={(sessionAffinity) => update({ sessionAffinity })}
          ariaLabel={t('routing.affinity_label')}
          ariaDescribedBy={`${id}-affinity-desc`}
        />
      </section>

      <section className={styles.policySection}>
        <h3 className={styles.policyLabel}>{t('routing.retry_label')}</h3>
        <CountField
          id={`${id}-retry`}
          label={t('routing.request_retry')}
          hint={t('routing.request_retry_desc')}
          value={settings.requestRetry}
          disabled={disabled}
          onChange={(requestRetry) => update({ requestRetry })}
        />
        <CountField
          id={`${id}-credentials`}
          label={t('routing.max_retry_credentials')}
          hint={t('routing.max_retry_credentials_desc')}
          value={settings.maxRetryCredentials}
          disabled={disabled}
          onChange={(maxRetryCredentials) => update({ maxRetryCredentials })}
        />
      </section>
    </aside>
  );
}
