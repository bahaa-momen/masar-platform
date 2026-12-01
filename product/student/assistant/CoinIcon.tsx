import { useId } from 'react';

/**
 * 14A-4 (owner, item 9): MADAR's coin — a gold coin with a raised rim, the letter Meem struck in the
 * middle and a soft shine. Decorative next to a number (aria-hidden), sized by the text around it.
 * Colours are the brand gold tokens (fallbacks only for a print or an old browser).
 */
export function CoinIcon({ size = '1.15em', className }: { size?: number | string; className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className={`coin-icon${className ? ` ${className}` : ''}`} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false" data-coin="">
      <defs>
        <radialGradient id={`${id}f`} cx="38%" cy="32%" r="75%">
          <stop offset="0" stopColor="var(--coin-hi)" />
          <stop offset="0.55" stopColor="var(--coin-mid)" />
          <stop offset="1" stopColor="var(--coin-lo)" />
        </radialGradient>
        <linearGradient id={`${id}r`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--coin-mid)" />
          <stop offset="1" stopColor="var(--coin-edge)" />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16" r="15" fill={`url(#${id}r)`} />
      <circle cx="16" cy="16" r="12.2" fill={`url(#${id}f)`} stroke="var(--coin-edge)" strokeWidth="0.8" />
      <circle cx="16" cy="16" r="10.2" fill="none" stroke="var(--coin-hi)" strokeOpacity="0.55" strokeWidth="0.6" strokeDasharray="1.2 1.4" />
      <text x="16" y="17.2" textAnchor="middle" dominantBaseline="middle" fontSize="13" fontWeight="800" fill="var(--coin-ink)" fontFamily="var(--font-display, sans-serif)">{String.fromCharCode(0x645)}</text>
      <path d="M8.5 10.5 A9 9 0 0 1 14 7.6" fill="none" stroke="var(--coin-shine)" strokeWidth="1.4" strokeLinecap="round" strokeOpacity="0.8" />
    </svg>
  );
}

/** A number of coins with the coin before it. */
export function CoinAmount({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={`coin-amount${className ? ` ${className}` : ''}`}><CoinIcon />{children}</span>;
}
