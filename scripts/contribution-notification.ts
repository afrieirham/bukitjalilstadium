export const CANONICAL_REPOSITORY = "afrieirham/bukitjalilstadium";
export const CONTRIBUTION_BRANCH_PREFIX = "contribution/";

export interface PullRequestOpenedEvent {
  number: number | null;
  title: string;
  body: string;
  url: string;
  headRef: string;
  repository: string | null;
}

export interface ContributionDetails {
  contributionId: string | null;
  section: string | null;
  photoCount: number | null;
  contributorName: string | null;
}

export interface TelegramInlineKeyboardButton {
  text: string;
  url: string;
}

export interface ContributionNotification {
  text: string;
  replyMarkup: {
    inline_keyboard: TelegramInlineKeyboardButton[][];
  };
}

export interface TelegramSendMessageBody {
  chat_id: string;
  text: string;
  parse_mode: "HTML";
  link_preview_options: { is_disabled: true };
  reply_markup?: ContributionNotification["replyMarkup"];
}

const HEADING_PATTERN =
  /^Contribution `([^`\n]+)` for \*\*Section ([^*\n]+)\*\*, (\d+) photo\(s\)\.\s*$/m;
const TITLE_PATTERN = /^Contribution:\s*Section\s+(.+?)\s*$/;
const CONTRIBUTOR_LINE_PATTERN = /^- Contributor:\s*(.*)$/m;
const PHOTO_PREVIEW_PATTERN = /^\[!\[Photo \d+\]\([^)]+\)\]\([^)]+\)\s*$/gm;

/**
 * Reads the opened pull request event payload defensively. Returns null when
 * the payload is not an `opened` pull_request event.
 */
export function parsePullRequestOpenedEvent(
  payload: unknown,
): PullRequestOpenedEvent | null {
  if (!isRecord(payload) || payload.action !== "opened") return null;

  const pull = payload.pull_request;
  if (!isRecord(pull)) return null;

  const head = isRecord(pull.head) ? pull.head : {};
  const repository = isRecord(payload.repository)
    ? stringOrNull(payload.repository.full_name)
    : null;

  return {
    number:
      typeof pull.number === "number" && Number.isSafeInteger(pull.number)
        ? pull.number
        : null,
    title: stringOrEmpty(pull.title),
    body: stringOrEmpty(pull.body),
    url: stringOrEmpty(pull.html_url),
    headRef: stringOrEmpty(head.ref),
    repository,
  };
}

export function isContributionPullRequest(
  event: PullRequestOpenedEvent,
): boolean {
  return (
    event.repository === CANONICAL_REPOSITORY &&
    event.headRef.startsWith(CONTRIBUTION_BRANCH_PREFIX)
  );
}

/**
 * Extracts the machine-readable fields the Contribution pull request body
 * starts with, without treating anything else in the body as markup or a
 * command.
 */
export function parseContributionBody(body: string): ContributionDetails {
  const heading = HEADING_PATTERN.exec(body);
  const contributorMatch = CONTRIBUTOR_LINE_PATTERN.exec(body);
  const contributorValue = contributorMatch?.[1]?.trim() ?? "";

  const contributorName =
    contributorValue === "" || contributorValue === "anonymous"
      ? null
      : parseInlineCodePrefix(contributorValue);

  return {
    contributionId: heading?.[1] ?? null,
    section: heading?.[2] ?? null,
    photoCount: heading ? Number.parseInt(heading[3], 10) : null,
    contributorName: contributorName ? contributorName : null,
  };
}

export function parseSectionFromTitle(title: string): string | null {
  const match = TITLE_PATTERN.exec(title.trim());
  return match?.[1]?.trim() || null;
}

export function contributionIdFromHeadRef(headRef: string): string | null {
  if (!headRef.startsWith(CONTRIBUTION_BRANCH_PREFIX)) return null;
  const id = headRef.slice(CONTRIBUTION_BRANCH_PREFIX.length).trim();
  return id.length > 0 ? id : null;
}

export function countPhotoPreviews(body: string): number | null {
  const count = body.match(PHOTO_PREVIEW_PATTERN)?.length ?? 0;
  return count > 0 ? count : null;
}

export function contributionDetailsFromPullRequest(
  event: PullRequestOpenedEvent,
): ContributionDetails {
  const fromBody = parseContributionBody(event.body);
  return {
    contributionId:
      fromBody.contributionId ?? contributionIdFromHeadRef(event.headRef),
    section: fromBody.section ?? parseSectionFromTitle(event.title),
    photoCount: fromBody.photoCount ?? countPhotoPreviews(event.body),
    contributorName: fromBody.contributorName,
  };
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function buildContributionNotification(
  event: PullRequestOpenedEvent,
): ContributionNotification {
  const details = contributionDetailsFromPullRequest(event);
  const lines = ["<b>New photo contribution</b>"];

  if (details.section) {
    lines.push(`Section: <b>${escapeHtml(details.section)}</b>`);
  }
  if (details.photoCount !== null) {
    lines.push(`Photos: ${details.photoCount}`);
  }
  if (details.contributionId) {
    lines.push(
      `Contribution: <code>${escapeHtml(details.contributionId)}</code>`,
    );
  }
  if (details.contributorName) {
    lines.push(`Contributor: ${escapeHtml(details.contributorName)}`);
  }

  const url = pullRequestUrl(event);
  if (url) {
    const label = event.number === null ? "PR" : `PR #${event.number}`;
    lines.push(`<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`);
  }

  return {
    text: lines.join("\n"),
    replyMarkup: {
      inline_keyboard: url === null ? [] : [[{ text: "Review PR", url }]],
    },
  };
}

export function buildTelegramSendMessageBody(
  chatId: string,
  notification: ContributionNotification,
): TelegramSendMessageBody {
  const hasKeyboard = notification.replyMarkup.inline_keyboard.length > 0;
  return {
    chat_id: chatId,
    text: notification.text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(hasKeyboard ? { reply_markup: notification.replyMarkup } : {}),
  };
}

/**
 * Extracts the leading inline code span produced by `inlineCode` in
 * `functions/lib/markdown.ts`, including its longer fence and padding for
 * values that start or end with a backtick.
 */
function parseInlineCodePrefix(value: string): string | null {
  const opening = /^(`+)/.exec(value);
  if (!opening) return null;

  const fence = opening[1];
  const rest = value.slice(fence.length);
  const end = rest.indexOf(fence);
  if (end === -1) return null;

  let content = rest.slice(0, end);
  if (content.startsWith(" ") && content.endsWith(" ")) {
    content = content.slice(1, -1);
  }
  return content;
}

function pullRequestUrl(event: PullRequestOpenedEvent): string | null {
  const expectedPrefix = `https://github.com/${CANONICAL_REPOSITORY}/pull/`;
  if (event.url.startsWith(expectedPrefix)) return event.url;
  if (event.repository === CANONICAL_REPOSITORY && event.number !== null) {
    return `${expectedPrefix}${event.number}`;
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function stringOrEmpty(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}
