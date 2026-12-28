import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["three", "@shadergradient/react"],
  async rewrites() {
    return [
      {
        source: "/ingest/static/:path*",
        destination: "https://us-assets.i.posthog.com/static/:path*",
      },
      {
        source: "/ingest/array/:path*",
        destination: "https://us-assets.i.posthog.com/array/:path*",
      },
      {
        source: "/ingest/:path*",
        destination: "https://us.i.posthog.com/:path*",
      },
    ];
  },
  // The lesson player shows text a model wrote about someone else's repo, so it
  // runs cut off from the site: no cookies, no requests, only our pages can frame it.
  async headers() {
    return [
      {
        source: "/lesson.html",
        headers: [
          {
            key: "Content-Security-Policy",
            value:
              "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-ancestors 'self'",
          },
        ],
      },
    ];
  },
  skipTrailingSlashRedirect: true,
};

export default nextConfig;
