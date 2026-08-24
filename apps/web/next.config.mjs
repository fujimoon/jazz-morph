/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The workspace packages ship TypeScript source, so Next compiles them itself.
  transpilePackages: ['@jazz-morph/core', '@jazz-morph/ui'],
  experimental: {
    // Files live outside apps/web (packages/*, assets/*).
    externalDir: true,
  },
};

export default nextConfig;
