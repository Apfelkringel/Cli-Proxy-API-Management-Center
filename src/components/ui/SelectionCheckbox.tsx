import type { ChangeEvent, ReactNode } from 'react';
import { IconCheck } from './icons';
import { Tooltip } from './Tooltip';
import styles from './SelectionCheckbox.module.scss';

interface SelectionCheckboxProps {
  checked: boolean;
  onChange: (value: boolean) => void;
  label?: ReactNode;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
  className?: string;
  labelClassName?: string;
}

export function SelectionCheckbox({
  checked,
  onChange,
  label,
  ariaLabel,
  title,
  disabled = false,
  className,
  labelClassName,
}: SelectionCheckboxProps) {
  const rootClassName = [styles.root, disabled ? styles.disabled : '', className]
    .filter(Boolean)
    .join(' ');
  const boxClassName = [styles.box, checked ? styles.boxChecked : ''].filter(Boolean).join(' ');
  const textClassName = [styles.label, labelClassName].filter(Boolean).join(' ');

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange(event.target.checked);
  };

  const control = (
    <label className={rootClassName}>
      <input
        className={styles.input}
        type="checkbox"
        checked={checked}
        onChange={handleChange}
        aria-label={ariaLabel}
        disabled={disabled}
      />
      <span className={boxClassName} aria-hidden="true">
        {checked ? <IconCheck size={14} /> : null}
      </span>
      {label ? <span className={textClassName}>{label}</span> : null}
    </label>
  );

  return title ? <Tooltip content={title}>{control}</Tooltip> : control;
}
