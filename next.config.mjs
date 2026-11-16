/**
 * Phase 2 product build (D-01, D-14): Next.js App Router on Netlify.
 * The Phase 1 esbuild preview (scripts/build.mjs) is untouched and still builds dist/.
 */
const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  typescript: { tsconfigPath: 'tsconfig.next.json' },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // Phase 11A: the browser must always ask for the newest service worker; it may control the whole site.
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }, { key: 'Service-Worker-Allowed', value: '/' }] },
    ];
  },
};

export default nextConfig;
