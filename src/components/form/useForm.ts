import { useCallback, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { validate, type RuleError, type Schema } from '../../lib/validation';

/**
 * Minimal form state: validation on blur and on submit, focus on the first
 * invalid field, and a hard guard against duplicate submissions.
 */
export function useForm(schema: Schema, initial: Record<string, string>) {
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [errors, setErrors] = useState<Record<string, RuleError>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const [submitCount, setSubmitCount] = useState(0);

  const setValue = useCallback((name: string, value: string) => {
    setValues((v) => {
      const next = { ...v, [name]: value };
      setErrors((e) => {
        if (!touched[name] && !e[name]) return e;
        const all = validate(schema, next);
        const copy = { ...e };
        if (all[name]) copy[name] = all[name]; else delete copy[name];
        return copy;
      });
      return next;
    });
  }, [schema, touched]);

  const blur = useCallback((name: string) => {
    setTouched((t) => ({ ...t, [name]: true }));
    setErrors((e) => {
      const all = validate(schema, values);
      const copy = { ...e };
      if (all[name]) copy[name] = all[name]; else delete copy[name];
      return copy;
    });
  }, [schema, values]);

  const handleSubmit = useCallback((onValid: (values: Record<string, string>) => Promise<void>) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (inFlight.current) return; // duplicate submission blocked
    const all = validate(schema, values);
    setErrors(all);
    setTouched(Object.fromEntries(Object.keys(schema).map((k) => [k, true])));
    const firstInvalid = Object.keys(schema).find((k) => all[k]);
    if (firstInvalid) {
      const form = e.currentTarget;
      window.setTimeout(() => form.querySelector<HTMLElement>(`[name="${firstInvalid}"]`)?.focus(), 0);
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    setSubmitCount((n) => n + 1);
    try { await onValid(values); } finally { inFlight.current = false; setSubmitting(false); }
  }, [schema, values]);

  const reset = useCallback(() => { setValues(initial); setErrors({}); setTouched({}); }, [initial]);

  return { values, errors, touched, submitting, submitCount, setValue, blur, handleSubmit, reset };
}
