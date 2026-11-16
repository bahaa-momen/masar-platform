import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
// P2-5: fonts are served from this site (no Google Fonts request).
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import '@fontsource/readex-pro/500.css';
import '@fontsource/readex-pro/600.css';
import '@fontsource/readex-pro/700.css';
// The same global stylesheets as the approved Phase 1 preview (src/preview/main.tsx).
import '../src/styles/tokens.css';
import '../src/styles/base.css';
import '../src/styles/components.css';
import '../src/features/public/public.css';
import '../src/features/auth/auth.css';
import { brand } from '../src/config/brand';
import ar from '../src/i18n/ar.json';
// Phase 11A: colours for the installed app's window, generated from the design tokens (scripts/pwa-build.mjs).
import theme from '../product/pwa/gen/theme.json';

export const metadata: Metadata = {
  title: brand.name.ar,
  description: ar.product.meta.description,
  robots: { index: false, follow: false }, // test deployment (P2-9): not for search engines yet
  // Phase 11A — installable app: the manifest is app/manifest.ts; these are the icons and the iOS home-screen settings.
  icons: { icon: [{ url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }], apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }] },
  appleWebApp: { capable: true, title: brand.name.ar, statusBarStyle: 'default' },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: theme.brand };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <body>
        <div id="root">{children}</div>
        <noscript>{ar.product.noscript}</noscript>
      </body>
    </html>
  );
}
