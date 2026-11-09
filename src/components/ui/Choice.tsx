import { useId } from 'react';
import type { InputHTMLAttributes, Ref } from 'react';
import { Icon } from '../icons/Icon';
import { cx } from '../../lib/cx';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: string;
  error?: string;
  ref?: Ref<HTMLInputElement>;
}

export function Checkbox({ label, error, className, ref, ...input }: CheckboxProps) {
  const id = useId();
  return (
    <div className={cx('ui-check', error && 'has-error', className)}>
      <span className="ui-check__row">
        <input ref={ref} id={id} type="checkbox" className="ui-check__input" aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : undefined} {...input} />
        <span className="ui-check__box" aria-hidden="true"><Icon name="check" size={14} /></span>
        <label htmlFor={id} className="ui-check__label">{label}</label>
      </span>
      {error && <p id={`${id}-err`} className="ui-field__error"><Icon name="alert" size={15} /> {error}</p>}
    </div>
  );
}

export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (next: boolean) => void }) {
  const id = useId();
  return (
    <span className="ui-switch">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={id}
        className={cx('ui-switch__track', checked && 'is-on')}
        onClick={() => onChange(!checked)}
      >
        <span className="ui-switch__thumb" aria-hidden="true" />
      </button>
      <span id={id} className="ui-switch__label" onClick={() => onChange(!checked)}>{label}</span>
    </span>
  );
}

export interface RadioGroupProps {
  legend: string;
  name: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  inline?: boolean;
}

export function RadioGroup({ legend, name, value, options, onChange, inline = true }: RadioGroupProps) {
  const base = useId();
  return (
    <fieldset className={cx('ui-radio-group', inline && 'is-inline')}>
      <legend className="ui-field__label">{legend}</legend>
      <div className="ui-radio-group__items">
        {options.map((o) => (
          <span className="ui-radio" key={o.value}>
            <input id={`${base}-${o.value}`} type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="ui-radio__input" />
            <label htmlFor={`${base}-${o.value}`} className="ui-radio__label">{o.label}</label>
          </span>
        ))}
      </div>
    </fieldset>
  );
}

/** Segmented control built on native radios (keyboard: arrow keys). */
export function Segmented({ legend, name, value, options, onChange }: { legend: string; name: string; value: string; options: Array<{ value: string; label: string }>; onChange: (v: string) => void }) {
  const base = useId();
  return (
    <fieldset className="ui-segmented">
      <legend className="ui-field__label">{legend}</legend>
      <div className="ui-segmented__track">
        {options.map((o) => (
          <span key={o.value} className="ui-segmented__opt">
            <input id={`${base}-${o.value}`} type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
            <label htmlFor={`${base}-${o.value}`}>{o.label}</label>
          </span>
        ))}
      </div>
    </fieldset>
  );
}
