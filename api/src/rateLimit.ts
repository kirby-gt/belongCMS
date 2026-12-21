import type { Context } from "hono";

// Naive per-process, per-IP rate limiter to blunt casual abuse and brute-force
// attempts on auth and public endpoints. A multi-instance deployment should
// swap this for a shared store (e.g. Redis).
export function clientIp(c: Context): string {
  const fwd = c.req.header("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return c.req.header("x-real-ip") || "unknown";
}

export function createRateLimiter(opts: { max: number; windowMs: number }) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  setInterval(() => {
    const now = Date.now();
    for (const [key, rec] of hits) {
      if (now > rec.resetAt) hits.delete(key);
    }
  }, opts.windowMs).unref();

  return function isLimited(key: string): boolean {
    const now = Date.now();
    const rec = hits.get(key);
    if (!rec || now > rec.resetAt) {
      hits.set(key, { count: 1, resetAt: now + opts.windowMs });
      return false;
    }
    rec.count += 1;
    return rec.count > opts.max;
  };
}
