/**
 * Sends a Telegram notification when a Contribution pull request opens.
 *
 * The pull request title/body/author are untrusted data: they are read from
 * the event JSON, parsed as plain strings, HTML-escaped for Telegram, and
 * JSON-encoded for `sendMessage`. Nothing from the event is ever put into a
 * shell command or interpolated into a URL.
 */

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import {
  buildContributionNotification,
  buildTelegramSendMessageBody,
  isContributionPullRequest,
  parsePullRequestOpenedEvent,
  type PullRequestOpenedEvent,
} from "./contribution-notification.ts";
import { messageFor } from "./errors.ts";

export interface TelegramConfiguration {
  botToken: string | undefined;
  chatId: string | undefined;
}

export function missingTelegramConfiguration(
  config: TelegramConfiguration,
): string[] {
  const missing: string[] = [];
  if (!config.botToken?.trim()) missing.push("TELEGRAM_BOT_TOKEN");
  if (!config.chatId?.trim()) missing.push("TELEGRAM_CHAT_ID");
  return missing;
}

function assertTelegramConfiguration(config: TelegramConfiguration): void {
  const missing = missingTelegramConfiguration(config);
  if (missing.length > 0) {
    throw new Error(
      `Missing required Telegram repository secret(s): ${missing.join(", ")}`,
    );
  }
}

export function readEventPayload(eventPath: string): unknown {
  try {
    return JSON.parse(readFileSync(eventPath, "utf8")) as unknown;
  } catch (error) {
    throw new Error(`could not read the event payload: ${messageFor(error)}`, {
      cause: error,
    });
  }
}

export interface NotifyResult {
  status: "sent" | "ignored";
  pullRequestNumber: number | null;
}

export async function notifyContribution(
  payload: unknown,
  config: TelegramConfiguration,
  fetchImpl: typeof fetch = fetch,
): Promise<NotifyResult> {
  assertTelegramConfiguration(config);

  const event = parsePullRequestOpenedEvent(payload);
  if (!event) {
    throw new Error("event payload is not an opened pull request");
  }

  if (!isContributionPullRequest(event)) {
    return { status: "ignored", pullRequestNumber: event.number };
  }

  await sendTelegramMessage(event, config, fetchImpl);
  return { status: "sent", pullRequestNumber: event.number };
}

async function sendTelegramMessage(
  event: PullRequestOpenedEvent,
  config: TelegramConfiguration,
  fetchImpl: typeof fetch,
): Promise<void> {
  const botToken = config.botToken?.trim() ?? "";
  const chatId = config.chatId?.trim() ?? "";
  const notification = buildContributionNotification(event);
  const requestBody = JSON.stringify(
    buildTelegramSendMessageBody(chatId, notification),
  );

  const response = await fetchImpl(
    `https://api.telegram.org/bot${botToken}/sendMessage`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: requestBody,
      signal: AbortSignal.timeout(15_000),
    },
  );
  const detail = await response.text();

  if (!response.ok || !isTelegramOkResponse(detail)) {
    throw new Error(
      `Telegram sendMessage failed (HTTP ${response.status}): ${detail.slice(0, 500)}`,
    );
  }
}

function describeError(error: unknown): string {
  const message = messageFor(error);
  if (!(error instanceof Error) || error.cause === undefined) return message;
  return `${message} (${messageFor(error.cause)})`;
}

function isTelegramOkResponse(body: string): boolean {
  try {
    const parsed = JSON.parse(body) as unknown;
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { ok?: unknown }).ok === true
    );
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const config: TelegramConfiguration = {
    botToken: process.env.TELEGRAM_BOT_TOKEN,
    chatId: process.env.TELEGRAM_CHAT_ID,
  };

  assertTelegramConfiguration(config);
  if (!eventPath) throw new Error("GITHUB_EVENT_PATH is not set");

  const payload = readEventPayload(eventPath);
  const result = await notifyContribution(payload, config);
  console.log(
    `notify-contribution: ${result.status} for PR #${result.pullRequestNumber ?? "unknown"}`,
  );
}

const entryPoint = process.argv[1] ? pathToFileURL(process.argv[1]).href : null;
if (entryPoint === import.meta.url) {
  main().catch((error: unknown) => {
    console.error(`notify-contribution: ${describeError(error)}`);
    process.exitCode = 1;
  });
}
