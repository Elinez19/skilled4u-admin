import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    instantInsights: {
      validationLevel: "manual-warning",
    },
  },
  async redirects() {
    return [
      { source: "/faq", destination: "/faqs", permanent: true },
      { source: "/vendors", destination: "/artisans", permanent: true },
      { source: "/more", destination: "/blog", permanent: true },
      { source: "/the-good-stuff", destination: "/blog", permanent: true },
      { source: "/updates", destination: "/blog", permanent: true },
      { source: "/whats-new", destination: "/blog", permanent: true },
      { source: "/updates/:slug", destination: "/blog/:slug", permanent: true },
      { source: "/whats-new/:slug", destination: "/blog/:slug", permanent: true },
      {
        source: "/blog-detail",
        destination: "/blog/the-all-new-skilled4u-app-experience",
        permanent: true,
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/v1/:path*",
        destination: "/api/v1/:path*",
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
