import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

export default function config(phase: string): NextConfig {
  const dev = phase === PHASE_DEVELOPMENT_SERVER;
  return {
    // The page is static; the Cloudflare worker serves it and answers /api
    output: dev ? undefined : "export",
    // The idle badge sits on top of the page's bottom-left corner
    devIndicators: false,
    turbopack: {
      rules: {
        "*.css": {
          loaders: ["@tailwindcss/turbopack"],
          as: "*.css",
        },
      },
    },
    // In dev the worker runs on its own port (pnpm dev starts both)
    rewrites: dev ? async () => [{ source: "/api/:path*", destination: "http://localhost:8787/api/:path*" }] : undefined,
  };
}
