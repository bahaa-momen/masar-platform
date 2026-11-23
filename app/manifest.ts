import type { MetadataRoute } from 'next';
import { brand } from '../src/config/brand';
import ar from '../src/i18n/ar.json';
import theme from '../product/pwa/gen/theme.json';

/**
 * Phase 11A — the web app manifest (served at /manifest.webmanifest): what the phone or computer needs
 * to install the site as an app. The name comes from the brand configuration (D-02: still provisional),
 * the colours from the design tokens (scripts/pwa-build.mjs). Built on the server; ships no texts to the browser.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: brand.product.name.ar,
    short_name: brand.product.name.ar,
    description: ar.product.meta.description,
    lang: 'ar',
    dir: 'rtl',
    start_url: '/#app',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: theme.background,
    theme_color: theme.brand,
    // ?v=3: the new icons (2026-11-23, v3) — a new address, so phones and the offline store fetch them again.
    icons: [
      { src: '/icons/icon-192.png?v=3', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png?v=3', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png?v=3', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
