import { expect, test } from "vitest";

import { shouldLoadAnalytics } from "../app/lib/analytics.ts";

test("loads on the live site", () => {
  expect(shouldLoadAnalytics("bukitjalilstadium.com")).toBe(true);
  expect(shouldLoadAnalytics("www.bukitjalilstadium.com")).toBe(true);
});

test("stays out of the preview deployments", () => {
  expect(
    shouldLoadAnalytics("feat-analytics.bukitjalilstadium-1ms.pages.dev"),
  ).toBe(false);
  expect(shouldLoadAnalytics("bukitjalilstadium-1ms.pages.dev")).toBe(false);
});

test("stays out of local development", () => {
  expect(shouldLoadAnalytics("localhost")).toBe(false);
  expect(shouldLoadAnalytics("127.0.0.1")).toBe(false);
  expect(shouldLoadAnalytics("")).toBe(false);
});

test("a lookalike host is not the live site", () => {
  expect(shouldLoadAnalytics("bukitjalilstadium.com.evil.test")).toBe(false);
  expect(shouldLoadAnalytics("notbukitjalilstadium.com")).toBe(false);
});
