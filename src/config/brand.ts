/**
 * Brand configuration (decision D-02: approved provisionally).
 * The platform name and colours are NOT final. Change them here only —
 * no component hardcodes the name. In production the name is also read from
 * the `platform_settings` table so the owner can change it without a deploy.
 */
export const brand = {
  /** Temporary name per D-02. Shown in Arabic and English UIs. */
  name: { ar: 'مسار', en: 'Masar' },
  /** Default colour theme (see styles/tokens.css → [data-accent]). */
  defaultAccent: 'emerald' as AccentId,
  status: 'provisional' as const,
};

export type AccentId = 'emerald' | 'sapphire' | 'plum' | 'sand';
export const accents: AccentId[] = ['emerald', 'sapphire', 'plum', 'sand'];
