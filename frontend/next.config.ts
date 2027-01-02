import type { NextConfig } from "next";

// DOCURAG_EXPORT=1 builds a static site (frontend/out) for the desktop app, which
// has no Node server; a normal build keeps serving the web app with `next start`.
const desktop = process.env.DOCURAG_EXPORT === "1";

const nextConfig: NextConfig = {
  // Next.js can't yet export a static site with Cache Components on; every page here is
  // static and nothing uses 'use cache', so the desktop build simply turns them off.
  ...(desktop ? { output: "export" as const, images: { unoptimized: true } } : {}),
  cacheComponents: !desktop,
  partialPrefetching: !desktop,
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
