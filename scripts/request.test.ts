import { expect, test } from "vitest";

import {
  readJsonObject,
  type JsonObjectReadResult,
} from "../functions/lib/request.ts";

function post(body: string, headers: Record<string, string> = {}): Request {
  return new Request("https://example.test/api", {
    method: "POST",
    body,
    headers,
  });
}

function expectRejected(
  result: JsonObjectReadResult,
): Extract<JsonObjectReadResult, { ok: false }> {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("Expected readJsonObject to reject");
  return result;
}

test("reads a JSON object", async () => {
  const result = await readJsonObject(
    post(JSON.stringify({ apply: true }), {
      "content-type": "application/json",
    }),
    { maxBytes: 1024 },
  );

  expect(result).toEqual({ ok: true, value: { apply: true } });
});

test("reports malformed JSON as a 400 rather than throwing", async () => {
  const result = expectRejected(
    await readJsonObject(post("{not json"), { maxBytes: 1024 }),
  );

  expect(result.status).toBe(400);
});

test("rejects arrays, null and primitives", async () => {
  for (const body of ["[]", "null", '"text"', "42"]) {
    const result = expectRejected(
      await readJsonObject(post(body), { maxBytes: 1024 }),
    );
    expect(result.status, body).toBe(400);
  }
});

test("empty bodies are optional only when allowed", async () => {
  const required = expectRejected(
    await readJsonObject(post(""), { maxBytes: 1024 }),
  );
  expect(required.status).toBe(400);

  const optional = await readJsonObject(post(""), {
    maxBytes: 1024,
    allowEmpty: true,
  });
  expect(optional).toEqual({ ok: true, value: {} });
});

test("rejects an oversized declared body without reading it", async () => {
  const result = expectRejected(
    await readJsonObject(post("{}", { "content-length": "2048" }), {
      maxBytes: 1024,
    }),
  );

  expect(result.status).toBe(413);
});

test("rejects an oversized streamed body", async () => {
  const result = expectRejected(
    await readJsonObject(post("x".repeat(2048)), {
      maxBytes: 1024,
    }),
  );

  expect(result.status).toBe(413);
});
