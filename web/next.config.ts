import type { NextConfig } from "next";

const API = process.env.PACELAB_API ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  // The API may queue requests to respect OpenF1's rate limit, so allow slow responses.
  experimental: { proxyTimeout: 180_000 },
  // The browser talks to /api/* on the same origin; Next forwards it to the Python API.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API}/api/:path*` }];
  },
};

export default nextConfig;
