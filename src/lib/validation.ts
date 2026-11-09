/**
 * Framework-free validation rules. Each rule returns an i18n key (or null).
 * The same rule objects will be reused on the server in Phase 2, so messages
 * are keys, not text.
 */
export interface RuleError { key: string; vars?: Record<string, string | number> }
export type Rule = (value: string, all: Record<string, string>) => RuleError | null;

export const rules = {
  required: (): Rule => (v) => (v.trim() ? null : { key: 'validation.required' }),
  email: (): Rule => (v) => (!v.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) ? null : { key: 'validation.email' }),
  minLength: (n: number): Rule => (v) => (!v || v.length >= n ? null : { key: 'validation.minLength', vars: { n } }),
  maxLength: (n: number): Rule => (v) => (v.length <= n ? null : { key: 'validation.maxLength', vars: { n } }),
  password: (): Rule => (v) => (!v || (/[A-Za-z\u0600-\u06FF]/.test(v) && /\d/.test(v)) ? null : { key: 'validation.passwordMix' }),
  matches: (field: string): Rule => (v, all) => (v === (all[field] ?? '') ? null : { key: 'validation.mismatch' }),
  checked: (): Rule => (v) => (v === 'true' ? null : { key: 'validation.mustAccept' }),
  /** Optional international phone (WhatsApp): optional '+', 8–15 digits, no leading 0. Spaces and dashes ignored. */
  intlPhone: (): Rule => (v) => {
    const raw = v.trim();
    if (!raw) return null;
    const digits = raw.replace(/[\s-]/g, '');
    return /^\+?[1-9]\d{7,14}$/.test(digits) ? null : { key: 'validation.phone', vars: { min: 8, max: 15 } };
  },
};

export type Schema = Record<string, Rule[]>;

export function validate(schema: Schema, values: Record<string, string>): Record<string, RuleError> {
  const errors: Record<string, RuleError> = {};
  for (const [field, list] of Object.entries(schema)) {
    for (const rule of list) {
      const res = rule(values[field] ?? '', values);
      if (res) { errors[field] = res; break; }
    }
  }
  return errors;
}

/** Normalises a valid international phone to digits with a leading '+', or null when empty. */
export function normalisePhone(v: string): string | null {
  const digits = v.trim().replace(/[\s-]/g, '').replace(/^\+/, '');
  return digits ? `+${digits}` : null;
}
