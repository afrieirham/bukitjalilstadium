import { expect, test, vi } from "vitest";

import { verifyTurnstile } from "../functions/lib/turnstile.ts";

test("refuses empty or unreasonably large turnstile tokens without calling siteverify", async () => {
  let called = false;
  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => {
      called = true;
      return new Response("{}");
    });

  try {
    expect(await verifyTurnstile("secret", "")).toBe(false);
    expect(await verifyTurnstile("secret", "a".repeat(4097))).toBe(false);
  } finally {
    fetchSpy.mockRestore();
  }

  expect(called).toBe(false);
});
