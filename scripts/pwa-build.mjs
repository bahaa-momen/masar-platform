// Phase 11A — the installable app's colours and icons, made from the design tokens (the only palette, P-1).
//   node scripts/pwa-build.mjs          → writes product/pwa/gen/theme.json and, when `rsvg-convert` is
//                                          installed, the PNG icons in public/icons/
//   node scripts/pwa-build.mjs --check  → exits 1 if theme.json is out of date or an icon is missing (P-20)
// The icons (2026-11-19, owner-approved, option B) come from the masters in product/pwa/art/ — made once from
// the owner's image by scripts/icons-art.py. They are committed, so the site build needs no image tool.
// Run again after changing the masters or the brand colours.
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

/** One icon: a master from product/pwa/art/, scaled; `round` cuts the corners (a fraction of the size). */
const ART = 'product/pwa/art';
const mark = ({ art, round }) => {
  const data = fs.readFileSync(`${ART}/${art}`).toString('base64');
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100">
  <defs><clipPath id="c"><rect width="100" height="100" rx="${round * 100}"/></clipPath></defs>
  <image width="100" height="100" clip-path="url(#c)" preserveAspectRatio="none" xlink:href="data:image/png;base64,${data}"/>
</svg>`;
};
export const ICONS = [
  { file: 'icon-192.png', size: 192, art: 'icon.png', round: 0.225 },
  { file: 'icon-512.png', size: 512, art: 'icon.png', round: 0.225 },
  { file: 'maskable-512.png', size: 512, art: 'maskable.png', round: 0 }, // the mark inside the central 66 %
  { file: 'apple-touch-icon.png', size: 180, art: 'icon.png', round: 0 }, // iOS rounds the corners itself
  { file: 'favicon-32.png', size: 32, art: 'small.png', round: 0.18 }, // the browser tab: the mark without the cap
  { file: 'mark-96.png', size: 96, art: 'small.png', round: 0.24 }, // the in-product logo (LogoMark) up to 48 px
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
