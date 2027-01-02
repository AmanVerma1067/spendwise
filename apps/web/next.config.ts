import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Nest serves the live /health endpoint in the single-service pilot.
  ...(process.env.NEXT_PUBLIC_PILOT === 'true'
    ? { output: 'export', pageExtensions: ['tsx'] }
    : {}),
  transpilePackages: ['@spendwise/shared'],
  poweredByHeader: false,
};

export default nextConfig;
