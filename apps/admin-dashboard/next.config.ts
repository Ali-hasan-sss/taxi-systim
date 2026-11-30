import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@taxi/ui", "@taxi/types", "jszip"],
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve = config.resolve ?? {};
      config.resolve.fallback = {
        ...(config.resolve.fallback ?? {}),
        fs: false,
        path: false,
        os: false,
        crypto: false,
        stream: false,
        buffer: false
      };
    }
    return config;
  }
};

export default nextConfig;
