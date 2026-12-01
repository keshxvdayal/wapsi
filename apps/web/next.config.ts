import type { NextConfig } from "next";

const API_URL = process.env.API_URL ?? "http://localhost:4000";

const config: NextConfig = {
  // Separate dev and production output so `next build` never wipes a running dev server's assets.
  distDir: process.env.NODE_ENV === "production" ? ".next" : ".next-dev",
  devIndicators: false,
  transpilePackages: ["@wapsi/ui", "@wapsi/i18n", "@wapsi/sdk", "@wapsi/loyalty-engine"],
  // Same-origin API: the session cookie stays httpOnly and first-party.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/v1/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  webpack(cfg) {
    // Workspace packages use NodeNext-style ".js" specifiers that point at .ts sources.
    cfg.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"] };
    return cfg;
  },
};

export default config;
