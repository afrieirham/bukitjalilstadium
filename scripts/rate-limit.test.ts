import { expect, test } from "vitest";

import {
  withinRateLimit,
  type CounterStore,
} from "../functions/lib/rate-limit.ts";

interface FakeStore extends CounterStore {
  values: Map<string, string>;
  expiries: (number | undefined)[];
}

function fakeStore(initial: Record<string, string> = {}): FakeStore {
  const values = new Map<string, string>(Object.entries(initial));
  const expiries: (number | undefined)[] = [];

  return {
    values,
    expiries,
    async get(key: string) {
      return values.get(key) ?? null;
    },
    async put(
      key: string,
      value: string,
      options?: { expirationTtl?: number },
    ) {
      values.set(key, value);
      expiries.push(options?.expirationTtl);
    },
  };
}

const options = { limit: 3, windowSeconds: 3600 };

test("allows up to the limit and then refuses", async () => {
  const store = fakeStore();

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    expect(
      await withinRateLimit(store, "1.2.3.4", options),
      `attempt ${attempt}`,
    ).toBe(true);
  }
  expect(await withinRateLimit(store, "1.2.3.4", options)).toBe(false);
});

test("counts each source separately", async () => {
  const store = fakeStore();

  await withinRateLimit(store, "1.2.3.4", options);
  await withinRateLimit(store, "1.2.3.4", options);
  await withinRateLimit(store, "1.2.3.4", options);

  expect(await withinRateLimit(store, "1.2.3.4", options)).toBe(false);
  expect(await withinRateLimit(store, "5.6.7.8", options)).toBe(true);
});

test("starts again in the next window", async () => {
  const store = fakeStore();
  const start = 1_700_000_000_000;

  expect(
    await withinRateLimit(store, "1.2.3.4", { ...options, now: start }),
  ).toBe(true);
  expect(
    await withinRateLimit(store, "1.2.3.4", { ...options, now: start }),
  ).toBe(true);
  expect(
    await withinRateLimit(store, "1.2.3.4", { ...options, now: start }),
  ).toBe(true);
  expect(
    await withinRateLimit(store, "1.2.3.4", { ...options, now: start }),
  ).toBe(false);
  expect(
    await withinRateLimit(store, "1.2.3.4", {
      ...options,
      now: start + 3_600_000,
    }),
  ).toBe(true);
});

test("lets counters expire rather than holding them forever", async () => {
  const store = fakeStore();

  await withinRateLimit(store, "1.2.3.4", options);

  expect(store.expiries).toEqual([7200]);
});
