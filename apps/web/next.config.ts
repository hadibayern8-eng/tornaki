import type { NextConfig } from 'next';

// Static export: the web apps are served as static assets from S3 behind CloudFront
// (docs/decisions/0001-technology-baseline.md, Web row). Authenticated screens call the API.
const config: NextConfig = {
  output: 'export',
  // /en/sign-in/ is emitted as en/sign-in/index.html, which static hosting serves directly.
  trailingSlash: true,
  reactStrictMode: true,
  poweredByHeader: false,
};

export default config;
