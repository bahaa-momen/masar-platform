import type { ChangeEvent } from 'react';
import type { useForm } from '../../components/form/useForm';

type Form = ReturnType<typeof useForm>;

/** Wires a text field to useForm (value, change, blur, translated error). */
export function bindField(f: Form, t: (k: string, v?: Record<string, string | number>) => string, name: string, required = true) {
  const e = f.errors[name];
  return {
    name,
    value: f.values[name],
    onChange: (ev: ChangeEvent<HTMLInputElement>) => f.setValue(name, ev.target.value),
    onBlur: () => f.blur(name),
    error: e ? t(e.key, e.vars) : undefined,
    required,
  };
}
