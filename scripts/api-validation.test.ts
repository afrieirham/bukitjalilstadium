import { expect, test } from "vitest";

import { onRequestPost as cleanup } from "../functions/api/cleanup.ts";
import { onRequestPost as contribute } from "../functions/api/contribute.ts";
import { onRequestPost as uploadPhoto } from "../functions/api/photos.ts";
import type { Env } from "../functions/lib/types.ts";

function env(overrides: Partial<Env> = {}): Env {
  const values = new Map<string, string>();
  const base: Env = {
    BUCKET: {
      async put() {},
      async head() {
        return null;
      },
      async list() {
        return { objects: [], truncated: false };
      },
      async delete() {},
    },
    RATE_LIMIT: {
      async get(key: string) {
        return values.get(key) ?? null;
      },
      async put(key: string, value: string) {
        values.set(key, value);
      },
    },
    TURNSTILE_SECRET: "test-secret",
    GITHUB_TOKEN: "test-token",
    GITHUB_REPO: "owner/repo",
  };
  return { ...base, ...overrides };
}

test("contribute returns 400 for malformed JSON instead of throwing", async () => {
  const request = new Request("https://example.test/api/contribute", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": "1.2.3.4",
    },
    body: "{not json",
  });

  const response = await contribute({ request, env: env() });

  expect(response.status).toBe(400);
  expect((await response.json()).error).toMatch(/valid JSON/);
});

test("contribute returns 400 for a non-object JSON body", async () => {
  const request = new Request("https://example.test/api/contribute", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": "1.2.3.4",
    },
    body: "null",
  });

  const response = await contribute({ request, env: env() });

  expect(response.status).toBe(400);
  expect((await response.json()).error).toMatch(/JSON object/);
});

test("contributions with an oversized body are refused with 413", async () => {
  const request = new Request("https://example.test/api/contribute", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "content-length": String(64 * 1024),
      "cf-connecting-ip": "1.2.3.4",
    },
    body: "{}",
  });

  const response = await contribute({ request, env: env() });

  expect(response.status).toBe(413);
});

test("photo upload returns 400 for a malformed multipart body", async () => {
  const request = new Request("https://example.test/api/photos", {
    method: "POST",
    headers: {
      "content-type": "multipart/form-data; boundary=broken",
      "cf-connecting-ip": "1.2.3.4",
    },
    body: "not a multipart body",
  });

  const response = await uploadPhoto({ request, env: env() });

  expect(response.status).toBe(400);
  expect((await response.json()).error).toMatch(/could not be read/);
});

test("cleanup rejects a non-object body after authenticating", async () => {
  const request = new Request("https://example.test/api/cleanup", {
    method: "POST",
    headers: {
      authorization: "Bearer test-token",
      "content-type": "application/json",
    },
    body: "[]",
  });

  const response = await cleanup({ request, env: env() });

  expect(response.status).toBe(400);
  expect((await response.json()).error).toMatch(/JSON object/);
});

test("cleanup refuses an incorrect bearer token", async () => {
  const request = new Request("https://example.test/api/cleanup", {
    method: "POST",
    headers: {
      authorization: "Bearer wrong-token",
      "content-type": "application/json",
    },
    body: "{}",
  });

  const response = await cleanup({ request, env: env() });

  expect(response.status).toBe(401);
});
