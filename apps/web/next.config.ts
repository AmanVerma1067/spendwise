import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@spendwise/shared'],
  poweredByHeader: false,
};

export default nextConfig;
