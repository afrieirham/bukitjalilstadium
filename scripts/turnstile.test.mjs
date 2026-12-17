import assert from "node:assert/strict";
import test from "node:test";

import { verifyTurnstile } from "../functions/lib/turnstile.ts";

test("refuses empty or unreasonably large turnstile tokens without calling siteverify", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return new Response("{}");
  };

  try {
    assert.equal(await verifyTurnstile("secret", ""), false);
    assert.equal(await verifyTurnstile("secret", "a".repeat(4097)), false);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(called, false);
});
