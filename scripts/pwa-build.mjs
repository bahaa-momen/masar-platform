// Phase 11A — the installable app's colours and icons, made from the design tokens (the only palette, P-1).
//   node scripts/pwa-build.mjs          → writes product/pwa/gen/theme.json and, when `rsvg-convert` is
//                                          installed, the PNG icons in public/icons/
//   node scripts/pwa-build.mjs --check  → exits 1 if theme.json is out of date or an icon is missing (P-20)
// The icons are the provisional mark (D-02, src/components/brand/Logo.tsx) in the default colours. They are
// committed, so the site build needs no image tool. Run again after changing the brand colours or the mark.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const css = fs.readFileSync('src/styles/tokens.css', 'utf8');
/** First definition = the default (light, emerald) theme. */
const token = (name) => {
  const m = css.match(new RegExp(`--${name}\\s*:\\s*([^;]+);`));
  if (!m) throw new Error(`token --${name} not found in src/styles/tokens.css`);
  return m[1].trim();
};
const theme = { brand: token('color-brand'), onBrand: token('color-on-brand'), gold: token('color-hero-gold'), background: token('color-bg') };
const THEME_FILE = 'product/pwa/gen/theme.json';
const themeText = `${JSON.stringify(theme)}\n`;

/** The mark of Logo.tsx on a 40-unit grid; `pad` shrinks it into the maskable safe zone. */
const mark = ({ rounded, pad }) => {
  const s = (40 - 2 * pad) / 40;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">
  <rect width="40" height="40" rx="${rounded ? 9 : 0}" fill="${theme.brand}"/>
  <g transform="translate(${pad} ${pad}) scale(${s})">
    <path d="M10 29c4 0 5-6 9-6s5 4 9 0 2-9 2-9" fill="none" stroke="${theme.onBrand}" stroke-width="3" stroke-linecap="round"/>
    <circle cx="30" cy="12" r="4" fill="${theme.gold}" stroke="${theme.brand}" stroke-width="1.5"/>
  </g>
</svg>`;
};
export const ICONS = [
  { file: 'icon-192.png', size: 192, rounded: true, pad: 0 },
  { file: 'icon-512.png', size: 512, rounded: true, pad: 0 },
  { file: 'maskable-512.png', size: 512, rounded: false, pad: 5 }, // content inside the central 75 %
  { file: 'apple-touch-icon.png', size: 180, rounded: false, pad: 2 }, // iOS rounds the corners itself
];
const DIR = 'public/icons';

/** Width and height from a PNG header (no image library). */
export const pngSize = (buf) => (buf.length > 24 && buf.toString('latin1', 1, 4) === 'PNG' ? [buf.readUInt32BE(16), buf.readUInt32BE(20)] : null);

if (process.argv.includes('--check')) {
  const problems = [];
  if (!fs.existsSync(THEME_FILE) || fs.readFileSync(THEME_FILE, 'utf8') !== themeText) problems.push(`${THEME_FILE} is out of date (run node scripts/pwa-build.mjs)`);
  for (const i of ICONS) {
    const p = `${DIR}/${i.file}`;
    const size = fs.existsSync(p) ? pngSize(fs.readFileSync(p)) : null;
    if (!size || size[0] !== i.size || size[1] !== i.size) problems.push(`${p} is missing or not ${i.size}×${i.size}`);
  }
  if (problems.length) { console.log(problems.join('\n')); process.exit(1); }
} else if (import.meta.url === `file://${process.argv[1]}`) {
  fs.mkdirSync('product/pwa/gen', { recursive: true });
  fs.writeFileSync(THEME_FILE, themeText);
  fs.mkdirSync(DIR, { recursive: true });
  for (const i of ICONS) {
    try {
      const png = execFileSync('rsvg-convert', ['-w', String(i.size), '-h', String(i.size)], { input: mark(i) });
      fs.writeFileSync(`${DIR}/${i.file}`, png);
      console.log(`wrote ${DIR}/${i.file}`);
    } catch (e) {
      console.log(`skipped ${i.file}: rsvg-convert is not available (${String(e.message).split('\n')[0]})`);
    }
  }
  console.log(`wrote ${THEME_FILE}`);
}
