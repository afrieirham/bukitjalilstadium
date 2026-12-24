import { expect, test } from "vitest";

import {
  notifyContribution,
  type TelegramConfiguration,
} from "./notify-contribution.ts";

const CONFIG: TelegramConfiguration = {
  botToken: "12345:test-token",
  chatId: "-100123456",
};

function eventPayload(overrides: Record<string, unknown> = {}): unknown {
  return {
    action: "opened",
    repository: { full_name: "afrieirham/bukitjalilstadium" },
    pull_request: {
      number: 73,
      title: "Contribution: Section 321",
      body: [
        "Contribution `c-1f1b51c7` for **Section 321**, 2 photo(s).",
        "",
        "- Contributor: `Aisyah`",
      ].join("\n"),
      html_url: "https://github.com/afrieirham/bukitjalilstadium/pull/73",
      head: { ref: "contribution/c-1f1b51c7" },
      ...overrides,
    },
  };
}

test("names every missing Telegram secret", async () => {
  const fetchImpl = (async () => {
    throw new Error("should not be called");
  }) as unknown as typeof fetch;

  await expect(
    notifyContribution(
      eventPayload(),
      { botToken: "", chatId: undefined },
      fetchImpl,
    ),
  ).rejects.toThrow(
    "Missing required Telegram repository secret(s): TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID",
  );
  await expect(
    notifyContribution(
      eventPayload(),
      { botToken: "   ", chatId: "-100123456" },
      fetchImpl,
    ),
  ).rejects.toThrow("TELEGRAM_BOT_TOKEN");
  await expect(
    notifyContribution(
      eventPayload(),
      { botToken: "token", chatId: "" },
      fetchImpl,
    ),
  ).rejects.toThrow("TELEGRAM_CHAT_ID");
});

test("JSON-encodes the Telegram sendMessage request", async () => {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (
    url: string | URL | Request,
    init?: RequestInit,
  ) => {
    requests.push({ url: String(url), init: init ?? {} });
    return new Response(
      JSON.stringify({ ok: true, result: { message_id: 1 } }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      },
    );
  }) as typeof fetch;

  const result = await notifyContribution(eventPayload(), CONFIG, fetchImpl);

  expect(result).toEqual({ status: "sent", pullRequestNumber: 73 });
  expect(requests).toHaveLength(1);
  expect(requests[0].url).toBe(
    "https://api.telegram.org/bot12345:test-token/sendMessage",
  );
  expect(requests[0].init.method).toBe("POST");
  expect(requests[0].init.headers).toEqual({
    "content-type": "application/json",
  });

  const body = JSON.parse(String(requests[0].init.body)) as Record<
    string,
    unknown
  >;
  expect(body.chat_id).toBe("-100123456");
  expect(body.parse_mode).toBe("HTML");
  expect(body.text).toContain("<b>New photo contribution</b>");
  expect(body.text).toContain("Section: <b>321</b>");
  expect(body.reply_markup).toEqual({
    inline_keyboard: [
      [
        {
          text: "Review PR",
          url: "https://github.com/afrieirham/bukitjalilstadium/pull/73",
        },
      ],
    ],
  });
});

test("fails clearly with the Telegram response when the API rejects it", async () => {
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        ok: false,
        description: "Bad Request: chat not found",
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    )) as typeof fetch;

  await expect(
    notifyContribution(eventPayload(), CONFIG, fetchImpl),
  ).rejects.toThrow(
    'Telegram sendMessage failed (HTTP 400): {"ok":false,"description":"Bad Request: chat not found"}',
  );
});

test("ignores pull requests outside the contribution branch flow", async () => {
  let called = false;
  const fetchImpl = (async () => {
    called = true;
    throw new Error("should not be called");
  }) as unknown as typeof fetch;

  const result = await notifyContribution(
    eventPayload({ head: { ref: "feature/telegram-notifications" } }),
    CONFIG,
    fetchImpl,
  );
  expect(result).toEqual({ status: "ignored", pullRequestNumber: 73 });
  expect(called).toBe(false);
});
