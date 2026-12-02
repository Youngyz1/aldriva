import "server-only";
import type { NextRequest } from "next/server";
import { getSiteUrl } from "@/lib/site-url";

export function getAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  try {
    origins.add(new URL(getSiteUrl()).origin.toLowerCase());
  } catch {
    // Ignore invalid URL
  }
  for (const envHost of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]) {
    if (envHost && typeof envHost === "string") {
      try {
        const normalized = envHost.startsWith("http") ? envHost : `https://${envHost}`;
        origins.add(new URL(normalized).origin.toLowerCase());
      } catch {
        // Ignore malformed preview URL
      }
    }
  }
  if (process.env.NODE_ENV !== "production") {
    origins.add("http://localhost:3000");
    origins.add("http://127.0.0.1:3000");
  }
  return origins;
}

export function isAllowedRequestOrigin(req: NextRequest): boolean {
  const allowed = getAllowedOrigins();
  if (allowed.size === 0) return false;

  const originHeader = req.headers.get("origin");
  if (originHeader) {
    return allowed.has(originHeader.trim().toLowerCase());
  }

  const refererHeader = req.headers.get("referer");
  if (refererHeader) {
    try {
      return allowed.has(new URL(refererHeader).origin.toLowerCase());
    } catch {
      return false;
    }
  }

  return false;
}
