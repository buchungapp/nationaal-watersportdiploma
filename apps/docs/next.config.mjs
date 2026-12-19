import { createMDX } from "fumadocs-mdx/next";

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The API contract package ships TypeScript source.
  transpilePackages: ["@nawadi/api-contract"],
  async redirects() {
    // Addresses of the earlier docs site, kept so existing links still work.
    return [
      { source: "/introduction", destination: "/docs", permanent: true },
      {
        source: "/development/quickstart",
        destination: "/docs/development/quickstart",
        permanent: true,
      },
      { source: "/support", destination: "/docs/support", permanent: true },
    ];
  },
};

export default withMDX(config);
