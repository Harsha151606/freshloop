import type { NextConfig } from 'next';

import { contentPolicy } from './src/lib/csp';

import { checkPublicConfig } from './src/lib/validate-config';

checkPublicConfig(process.env);

const nextConfig: NextConfig = {
  experimental: { agentUpgrade: false },
  poweredByHeader: false,
  async redirects() {
    // Keep signup, confirmation and login cookies on one local origin.
    const site = process.env.NEXT_PUBLIC_APP_URL;
    if (process.env.NODE_ENV !== 'development' || !process.env.FRESHLOOP_LOCAL_INBOX || !site) return [];
    return [
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'localhost' }],
        destination: site + '/:path*',
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: contentPolicy() },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
        ],
      },
      {
        // Apply after the site-wide policy, including on the final redirect.
        source: '/auth/callback',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
    ];
  },
};
export default nextConfig;
