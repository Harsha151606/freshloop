import type { NextConfig } from 'next';
// Dependencies are reviewed locally; builds must not export advisory metadata.
const nextConfig: NextConfig = { experimental: { agentUpgrade: false } };
export default nextConfig;
