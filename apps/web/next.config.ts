import type { NextConfig } from 'next';
import { networkInterfaces } from 'node:os';

const config: NextConfig = {
  distDir: process.env.SORAPLAY_WEB_DIST_DIR ?? '.next',
  poweredByHeader: false,
  agentRules: false,
  allowedDevOrigins: ['127.0.0.1', ...Object.values(networkInterfaces()).flatMap((addresses) =>
    (addresses ?? []).filter((entry) => entry.family === 'IPv4' && !entry.internal).map((entry) => entry.address))],
  experimental: { proxyClientMaxBodySize: '100mb', proxyTimeout: 300_000 },
  async rewrites() {
    const apiOrigin = process.env.API_ORIGIN ?? `http://127.0.0.1:${process.env.API_PORT ?? 4000}`;
    return [{ source: '/api/:path*', destination: `${apiOrigin}/api/:path*` }];
  },
};

export default config;
