/**
 * 14A-4 (owner, item 9; design chosen by the owner 2026-12-01 14:40): MADAR's coin — the gold coin with the
 * navy face and the open-book mark, from the owner's own artwork (public/icons/coin-96.png and -192.png,
 * cut round with a transparent edge). Decorative next to a number (empty alt), sized by the text around it.
 */
export function CoinIcon({ size = '1.15em', className }: { size?: number | string; className?: string }) {
  return (
    <img className={`coin-icon${className ? ` ${className}` : ''}`} src="/icons/coin-96.png" srcSet="/icons/coin-96.png 1x, /icons/coin-192.png 2x"
      width={typeof size === 'number' ? size : undefined} height={typeof size === 'number' ? size : undefined}
      style={typeof size === 'string' ? { width: size, height: size } : undefined} alt="" aria-hidden="true" draggable={false} data-coin="" />
  );
}

/** A number of coins with the coin before it. */
export function CoinAmount({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={`coin-amount${className ? ` ${className}` : ''}`}><CoinIcon />{children}</span>;
}
