import { useApp } from '../../i18n/I18nProvider';

/**
 * Original illustration (D-16): a study path through lectures, tasks and exams
 * to a gold milestone, beside a stylised dashboard. No text inside, so it works
 * in any language; colours come from design tokens.
 */
export function HeroIllustration() {
  const { t } = useApp();
  const s = (v: string) => ({ fill: `var(${v})` });
  const st = (v: string) => ({ stroke: `var(${v})` });
  return (
    <svg className="pub-hero__art" viewBox="0 0 480 400" role="img" aria-label={t('public.hero.illustration')}>
      <rect x="16" y="24" width="448" height="352" rx="36" style={s('--color-surface-2')} />
      {/* dashboard card */}
      <g>
        <rect x="64" y="70" width="270" height="200" rx="18" style={{ ...s('--color-surface'), ...st('--color-line') }} strokeWidth="1.5" />
        <rect x="84" y="92" width="110" height="12" rx="6" style={s('--color-ink')} opacity="0.85" />
        <rect x="84" y="112" width="70" height="8" rx="4" style={s('--color-muted')} opacity="0.6" />
        <rect x="84" y="138" width="230" height="44" rx="10" style={s('--color-brand')} />
        <rect x="98" y="152" width="120" height="8" rx="4" style={s('--color-on-brand')} />
        <rect x="98" y="166" width="80" height="6" rx="3" style={s('--color-on-brand')} opacity="0.7" />
        {[0, 1, 2].map((i) => (
          <g key={i}>
            <rect x="84" y={196 + i * 22} width="14" height="14" rx="4" style={i === 0 ? s('--color-brand') : { fill: 'none', ...st('--color-line-strong') }} strokeWidth="1.5" />
            <rect x="106" y={200 + i * 22} width={150 - i * 30} height="7" rx="3.5" style={s('--color-muted')} opacity="0.55" />
          </g>
        ))}
        {/* mini bars */}
        {[26, 40, 18, 48, 34].map((h, i) => (
          <rect key={i} x={268 + i * 10} y={258 - h} width="6" height={h} rx="3" style={s(i === 3 ? '--color-gold' : '--color-brand')} opacity={i === 3 ? 1 : 0.55} />
        ))}
      </g>
      {/* study path */}
      <path d="M40 350 C 120 340, 110 290, 190 300 S 300 340, 350 290 S 380 170, 420 110" fill="none" strokeWidth="6" strokeLinecap="round" strokeDasharray="2 14" style={st('--color-brand')} />
      {[[40, 350], [190, 300], [350, 290]].map(([x, y], i) => (
        <g key={i}>
          <circle cx={x} cy={y} r="13" style={{ ...s('--color-surface'), ...st('--color-brand') }} strokeWidth="4" />
          <circle cx={x} cy={y} r="4" style={s('--color-brand')} />
        </g>
      ))}
      {/* exam flag */}
      <g transform="translate(276 196)">
        <rect x="0" y="0" width="4" height="58" rx="2" style={s('--color-ink')} />
        <path d="M4 2 h38 l-8 12 8 12 h-38 z" style={s('--color-danger')} />
      </g>
      {/* gold milestone */}
      <circle cx="420" cy="110" r="34" style={s('--color-gold')} opacity="0.22" />
      <circle cx="420" cy="110" r="22" style={s('--color-gold')} />
      <path d="M420 97 l4 8.3 9.2 1.3 -6.6 6.4 1.5 9.1 -8.1 -4.3 -8.1 4.3 1.5 -9.1 -6.6 -6.4 9.2 -1.3z" style={s('--color-on-gold')} />
      {/* progress badge */}
      <g transform="translate(330 300)">
        <rect x="0" y="0" width="118" height="54" rx="14" style={{ ...s('--color-surface'), ...st('--color-line') }} strokeWidth="1.5" />
        <circle cx="27" cy="27" r="14" fill="none" strokeWidth="5" style={st('--color-surface-2')} />
        <circle cx="27" cy="27" r="14" fill="none" strokeWidth="5" strokeDasharray="66 88" strokeLinecap="round" transform="rotate(-90 27 27)" style={st('--color-gold')} />
        <rect x="50" y="18" width="52" height="8" rx="4" style={s('--color-ink')} opacity="0.8" />
        <rect x="50" y="32" width="36" height="6" rx="3" style={s('--color-muted')} opacity="0.6" />
      </g>
    </svg>
  );
}
