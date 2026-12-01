import type { NextConfig } from "next";

const config: NextConfig = {
  // Separate dev and production output so `next build` never wipes a running dev server's assets.
  distDir: process.env.NODE_ENV === "production" ? ".next" : ".next-dev",
  devIndicators: false,
  transpilePackages: ["@wapsi/ui", "@wapsi/loyalty-engine", "@wapsi/messaging"],
  webpack(cfg) {
    cfg.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"] };
    return cfg;
  },
};
export default config;
