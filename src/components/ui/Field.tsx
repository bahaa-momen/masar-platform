import { useId, useState } from 'react';
import type { InputHTMLAttributes, ReactNode, Ref, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Icon } from '../icons/Icon';
import { cx } from '../../lib/cx';

interface ShellProps {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  disabledReason?: string;
  children: (ids: { inputId: string; describedBy?: string; invalid: boolean }) => ReactNode;
  className?: string;
}

/** Label + hint + error wiring shared by every text-like control. */
export function FieldShell({ label, hint, error, required, disabledReason, children, className }: ShellProps) {
  const { t } = useApp();
  const base = useId();
  const inputId = `${base}-input`;
  const hintId = hint || disabledReason ? `${base}-hint` : undefined;
  const errorId = error ? `${base}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx('ui-field', error && 'has-error', disabledReason && 'is-unavailable', className)}>
      <label className="ui-field__label" htmlFor={inputId}>
        {label}
        {required && <span className="ui-field__req" aria-hidden="true"> *</span>}
        {required && <span className="visually-hidden"> ({t('ui.required')})</span>}
      </label>
      {children({ inputId, describedBy, invalid: Boolean(error) })}
      {error && (
        <p id={errorId} className="ui-field__error">
          <Icon name="alert" size={15} /> {error}
        </p>
      )}
      {(hint || disabledReason) && (
        <p id={hintId} className="ui-field__hint">
          {disabledReason ? <><Icon name="lock" size={14} /> {disabledReason}</> : hint}
        </p>
      )}
    </div>
  );
}

type Common = { label: string; hint?: string; error?: string; required?: boolean; disabledReason?: string };

export interface TextFieldProps extends Common, Omit<InputHTMLAttributes<HTMLInputElement>, 'required'> {
  ref?: Ref<HTMLInputElement>;
  /** Content rendered inside the field at the inline end (e.g. a toggle). */
  trailing?: ReactNode;
}

export function TextField({ label, hint, error, required, disabledReason, trailing, className, ref, ...input }: TextFieldProps) {
  return (
    <FieldShell label={label} hint={hint} error={error} required={required} disabledReason={disabledReason} className={className}>
      {({ inputId, describedBy, invalid }) => (
        <span className={cx('ui-input-wrap', trailing ? 'has-trailing' : false)}>
          <input
            ref={ref}
            id={inputId}
            className="ui-input"
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            aria-required={required || undefined}
            readOnly={Boolean(disabledReason) || input.readOnly}
            {...input}
          />
          {trailing}
        </span>
      )}
    </FieldShell>
  );
}

export type PasswordFieldProps = Common & Omit<InputHTMLAttributes<HTMLInputElement>, 'required' | 'type'> & { ref?: Ref<HTMLInputElement> };

export function PasswordField(props: PasswordFieldProps) {
  const { t } = useApp();
  const [visible, setVisible] = useState(false);
  return (
    <TextField
      {...props}
      type={visible ? 'text' : 'password'}
      autoComplete={props.autoComplete ?? 'current-password'}
      dir="ltr"
      trailing={
        <button
          type="button"
          className="ui-input-toggle"
          aria-pressed={visible}
          aria-label={visible ? t('ui.hidePassword') : t('ui.showPassword')}
          title={visible ? t('ui.hidePassword') : t('ui.showPassword')}
          onClick={() => setVisible((v) => !v)}
        >
          <Icon name={visible ? 'eyeOff' : 'eye'} size={18} />
        </button>
      }
    />
  );
}

export interface TextAreaProps extends Common, Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'required'> { ref?: Ref<HTMLTextAreaElement> }

export function TextArea({ label, hint, error, required, disabledReason, className, ...area }: TextAreaProps) {
  return (
    <FieldShell label={label} hint={hint} error={error} required={required} disabledReason={disabledReason} className={className}>
      {({ inputId, describedBy, invalid }) => (
        <textarea id={inputId} className="ui-input ui-textarea" aria-invalid={invalid || undefined} aria-describedby={describedBy} aria-required={required || undefined} readOnly={Boolean(disabledReason)} {...area} />
      )}
    </FieldShell>
  );
}

export interface SelectProps extends Common, Omit<SelectHTMLAttributes<HTMLSelectElement>, 'required'> {
  options: Array<{ value: string; label: string }>;
  placeholder?: string;
}

export function Select({ label, hint, error, required, disabledReason, options, placeholder, className, ...select }: SelectProps) {
  return (
    <FieldShell label={label} hint={hint} error={error} required={required} disabledReason={disabledReason} className={className}>
      {({ inputId, describedBy, invalid }) => (
        <span className="ui-select-wrap">
          <select id={inputId} className="ui-input ui-select" aria-invalid={invalid || undefined} aria-describedby={describedBy} aria-required={required || undefined} {...select}>
            {placeholder !== undefined && <option value="">{placeholder}</option>}
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <Icon name="chevronDown" size={16} className="ui-select__chevron" />
        </span>
      )}
    </FieldShell>
  );
}
