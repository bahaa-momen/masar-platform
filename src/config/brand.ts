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
  /**
   * The real product's name and lines (owner's decision W-3, 2026-11-17: shown now; the legal and digital
   * check of D-02 is still open, so they change here only). The Phase 1 preview keeps `name` (G-1).
   */
  product: {
    name: { ar: 'مدار', en: 'MADAR' },
    tagline: { ar: 'عالمك الأكاديمي', en: 'Your Academic Universe' },
    description: { ar: 'منظومة أكاديمية ذكية', en: 'An Intelligent Academic Ecosystem' },
  },
};

export type AccentId = 'emerald' | 'sapphire' | 'plum' | 'sand';
export const accents: AccentId[] = ['emerald', 'sapphire', 'plum', 'sand'];
