import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["three", "@shadergradient/react"],
  // Sign-in only works on tryrepomax.com: it's the address Supabase allows, and
  // the sign-in cookie belongs to one host. So pages on www, or with a stray dot
  // after .com, move there. /api and /ingest stay put, since webhooks don't follow redirects.
  async redirects() {
    return ["www\\.tryrepomax\\.com\\.?", "tryrepomax\\.com\\."].map((host) => ({
      source: "/:path((?!api/|ingest/).*)",
      has: [{ type: "host" as const, value: host }],
      destination: "https://tryrepomax.com/:path",
      permanent: false,
    }));
  },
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
