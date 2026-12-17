/**
 * Minimal structural types for the bindings the contribute path uses.
 *
 * Deliberately not `@cloudflare/workers-types`: that package declares globals
 * that collide with the DOM lib this app already compiles against. The Pages
 * runtime wires handlers by export name, so these types exist for our own
 * checking only.
 */
export interface ListedObject {
  key: string;
  uploaded: Date;
}

export interface PhotoBucket {
  put(
    key: string,
    value: Uint8Array,
    options?: {
      httpMetadata?: { contentType?: string; cacheControl?: string };
    },
  ): Promise<unknown>;
  head(key: string): Promise<unknown>;
  list(options: {
    prefix?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ objects: ListedObject[]; truncated: boolean; cursor?: string }>;
  delete(key: string): Promise<unknown>;
}

export interface CounterNamespace {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void>;
}

export interface Env {
  BUCKET: PhotoBucket;
  RATE_LIMIT: CounterNamespace;
  TURNSTILE_SECRET: string;
  /** Public Turnstile site key, handed to the browser by /api/config. */
  TURNSTILE_SITE_KEY?: string;
  GITHUB_TOKEN: string;
  GITHUB_REPO: string;
  /** Overridable so the pull request path can be exercised against a stub. */
  GITHUB_API?: string;
  /** Set by Pages; used to avoid serving a stale build manifest from cache. */
  CF_PAGES_COMMIT_SHA?: string;
}

export interface PagesContext {
  request: Request;
  env: Env;
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

export function missingConfiguration(env: Env): string | null {
  if (!env.BUCKET) return "The photo bucket is not connected yet.";
  if (!env.RATE_LIMIT) return "The rate limiter is not connected yet.";
  if (!env.TURNSTILE_SECRET) return "The bot challenge is not configured yet.";
  return null;
}
