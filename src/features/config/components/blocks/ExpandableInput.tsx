import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@/components/ui/Tooltip';
import styles from './Blocks.module.scss';

/** Minimum character count before the expand/collapse toggle appears. */
const EXPAND_THRESHOLD = 30;

/** Auto-expanding textarea that collapses back to a single-line input on demand. */
export function ExpandableInput({
  id,
  value,
  placeholder,
  ariaLabel,
  errorId,
  disabled,
  className,
  onChange,
}: {
  id?: string;
  value: string;
  placeholder?: string;
  ariaLabel?: string;
  /** Id of the visible error of this field; marks the field invalid. */
  errorId?: string;
  disabled?: boolean;
  className?: string;
  onChange: (nextValue: string) => void;
}) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState(true);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const autoResize = useCallback((el: HTMLTextAreaElement) => {
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    // Strip newlines — these fields are single-line identifiers/paths that
    // would break YAML serialization if they contained line breaks.
    const sanitized = e.target.value.replace(/[\r\n]/g, '');
    onChange(sanitized);
    // autoResize is handled by useLayoutEffect after React syncs the
    // sanitized value back to the DOM — calling it here would measure
    // stale content.
  };

  // Resize synchronously before paint to avoid visual flicker.
  useLayoutEffect(() => {
    if (!collapsed && textareaRef.current) {
      autoResize(textareaRef.current);
    }
  }, [collapsed, value, autoResize]);

  if (collapsed) {
    return (
      <div className={styles.expandableInputWrapper}>
        <input
          id={id}
          className={`input ${className ?? ''}`}
          placeholder={placeholder}
          aria-label={ariaLabel}
          aria-invalid={errorId ? true : undefined}
          aria-describedby={errorId}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[\r\n]/g, ''))}
          disabled={disabled}
        />
        {value.length > EXPAND_THRESHOLD && (
          <Tooltip content={t('common.expand')}>
            <button
              type="button"
              className={styles.expandableToggle}
              disabled={disabled}
              onClick={() => {
                setCollapsed(false);
                requestAnimationFrame(() => {
                  textareaRef.current?.focus();
                });
              }}
              aria-label={t('common.expand')}
            >
              ▼
            </button>
          </Tooltip>
        )}
      </div>
    );
  }

  return (
    <div className={`${styles.expandableInputWrapper} ${styles.expandableInputExpanded}`}>
      <textarea
        ref={textareaRef}
        id={id}
        className={`input ${styles.expandableTextarea} ${className ?? ''}`}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        value={value}
        onChange={handleChange}
        disabled={disabled}
        rows={2}
      />
      <Tooltip content={t('common.collapse')}>
        <button
          type="button"
          className={styles.expandableToggle}
          disabled={disabled}
          onClick={() => setCollapsed(true)}
          aria-label={t('common.collapse')}
        >
          ▲
        </button>
      </Tooltip>
    </div>
  );
}
