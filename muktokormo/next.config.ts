import type { NextConfig } from "next";

const devOrigins = new Set<string>([
  "localhost",
  "127.0.0.1",
  "*.ngrok-free.dev",
  "**.ngrok-free.dev",
  "*.ngrok-free.app",
  "**.ngrok-free.app",
  "*.ngrok.io",
  "**.ngrok.io",
]);

if (process.env.APP_URL) {
  try {
    const parsedHost = new URL(process.env.APP_URL).hostname;
    if (parsedHost) {
      devOrigins.add(parsedHost);
    }
  } catch {
    // Ignore malformed APP_URL values during config loading
  }
}

const nextConfig: NextConfig = {
  allowedDevOrigins: Array.from(devOrigins),
  async headers() {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabase = supabaseUrl ? new URL(supabaseUrl).origin : "";
    const realtime = supabase.replace(/^http/, "ws");
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "Content-Security-Policy", value: "base-uri 'self'; object-src 'none'; frame-ancestors 'none'" },
        ...(process.env.NODE_ENV === "production" ? [
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
          { key: "Content-Security-Policy-Report-Only", value: [
            "default-src 'self'",
            "script-src 'self' https://cdn.talkjs.com",
            "style-src 'self' 'unsafe-inline'",
            `img-src 'self' data: blob: https://images.unsplash.com ${supabase}`.trim(),
            `connect-src 'self' ${supabase} ${realtime} https://*.talkjs.com wss://*.talkjs.com`.trim(),
            "frame-src https://*.talkjs.com",
            "font-src 'self'",
            "object-src 'none'",
            "base-uri 'self'",
            "frame-ancestors 'none'",
          ].join("; ") },
        ] : []),
      ],
    }];
  },
  // Lets integration tests build into a separate folder without touching .next
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
};

export default nextConfig;
