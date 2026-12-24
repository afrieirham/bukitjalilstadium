import { expect, test } from "vitest";

import {
  buildContributionNotification,
  buildTelegramSendMessageBody,
  contributionDetailsFromPullRequest,
  escapeHtml,
  isContributionPullRequest,
  parseContributionBody,
  parsePullRequestOpenedEvent,
  type PullRequestOpenedEvent,
} from "./contribution-notification.ts";

const BODY = [
  "Contribution `c-1f1b51c7` for **Section 321**, 2 photo(s).",
  "",
  "Preview before merging (these links are public but unguessable):",
  "[![Photo 1](https://storage.example/pending/a.jpg)](https://storage.example/pending/a.jpg)",
  "[![Photo 2](https://storage.example/pending/b.jpg)](https://storage.example/pending/b.jpg)",
  "",
  "- Date: `2026-08-29`",
  "- Row: `12`",
  "- Seat: `8`",
  "- Contributor: `Aisyah` (`https://example.com/aisyah`)",
  "",
  "> `view from row 12`",
].join("\n");

function eventPayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    action: "opened",
    repository: { full_name: "afrieirham/bukitjalilstadium" },
    pull_request: {
      number: 73,
      title: "Contribution: Section 321",
      body: BODY,
      html_url: "https://github.com/afrieirham/bukitjalilstadium/pull/73",
      head: { ref: "contribution/c-1f1b51c7" },
      ...overrides,
    },
  };
}

function event(overrides: Partial<PullRequestOpenedEvent> = {}) {
  return {
    number: 73,
    title: "Contribution: Section 321",
    body: BODY,
    url: "https://github.com/afrieirham/bukitjalilstadium/pull/73",
    headRef: "contribution/c-1f1b51c7",
    repository: "afrieirham/bukitjalilstadium",
    ...overrides,
  };
}

test("parses the opened pull request event without trusting field types", () => {
  const parsed = parsePullRequestOpenedEvent(eventPayload());
  expect(parsed).toEqual({
    number: 73,
    title: "Contribution: Section 321",
    body: BODY,
    url: "https://github.com/afrieirham/bukitjalilstadium/pull/73",
    headRef: "contribution/c-1f1b51c7",
    repository: "afrieirham/bukitjalilstadium",
  });

  expect(parsePullRequestOpenedEvent({ action: "closed" })).toBeNull();
  expect(parsePullRequestOpenedEvent(null)).toBeNull();
  expect(parsePullRequestOpenedEvent({ action: "opened" })).toBeNull();
  expect(
    parsePullRequestOpenedEvent({
      action: "opened",
      pull_request: {
        number: "not-a-number",
        title: 123,
        body: null,
        head: { ref: null },
      },
    }),
  ).toEqual({
    number: null,
    title: "",
    body: "",
    url: "",
    headRef: "",
    repository: null,
  });
});

test("only accepts contribution branches in the canonical repository", () => {
  const parsed = parsePullRequestOpenedEvent(eventPayload());
  expect(parsed).not.toBeNull();
  if (!parsed) return;

  expect(isContributionPullRequest(parsed)).toBe(true);
  expect(
    isContributionPullRequest({
      ...parsed,
      headRef: "feature/not-a-contribution",
    }),
  ).toBe(false);
  expect(
    isContributionPullRequest({
      ...parsed,
      repository: "fork/bukitjalilstadium",
    }),
  ).toBe(false);
});

test("extracts contribution id, section, photo count and contributor", () => {
  expect(parseContributionBody(BODY)).toEqual({
    contributionId: "c-1f1b51c7",
    section: "321",
    photoCount: 2,
    contributorName: "Aisyah",
  });

  const details = contributionDetailsFromPullRequest(event());
  expect(details).toEqual({
    contributionId: "c-1f1b51c7",
    section: "321",
    photoCount: 2,
    contributorName: "Aisyah",
  });
});

test("handles anonymous, unicode and backtick-fenced contributors", () => {
  const anonymous = parseContributionBody(
    "Contribution `c-test` for **Section 201A/B**, 1 photo(s).\n\n- Contributor: anonymous",
  );
  expect(anonymous.contributorName).toBeNull();
  expect(anonymous.section).toBe("201A/B");

  const unicode = parseContributionBody(
    "Contribution `c-test` for **Section 201A/B**, 1 photo(s).\n\n- Contributor: `Aisyah 🌸`",
  );
  expect(unicode.contributorName).toBe("Aisyah 🌸");

  const backticks = parseContributionBody(
    "Contribution `c-test` for **Section 201A/B**, 1 photo(s).\n\n- Contributor: `` `code` `` (`https://example.com`)",
  );
  expect(backticks.contributorName).toBe("`code`");
});

test("falls back to title, branch and preview lines when the heading is missing", () => {
  const fallbackBody = [
    "[![Photo 1](https://storage.example/pending/a.jpg)](https://storage.example/pending/a.jpg)",
    "[![Photo 2](https://storage.example/pending/b.jpg)](https://storage.example/pending/b.jpg)",
  ].join("\n");

  expect(
    contributionDetailsFromPullRequest(
      event({
        body: fallbackBody,
        title: "Contribution: Section 107",
        headRef: "contribution/c-fallback",
      }),
    ),
  ).toEqual({
    contributionId: "c-fallback",
    section: "107",
    photoCount: 2,
    contributorName: null,
  });

  expect(
    contributionDetailsFromPullRequest(
      event({ body: "", title: "", headRef: "contribution/" }),
    ),
  ).toEqual({
    contributionId: null,
    section: null,
    photoCount: null,
    contributorName: null,
  });
});

test("escapes HTML so untrusted names cannot break Telegram formatting", () => {
  expect(escapeHtml(`<b>& "Mallory" 'x'</b>`)).toBe(
    "&lt;b&gt;&amp; &quot;Mallory&quot; &#39;x&#39;&lt;/b&gt;",
  );

  const parsed = parsePullRequestOpenedEvent(
    eventPayload({
      body: [
        "Contribution `c-test` for **Section 321**, 1 photo(s).",
        "",
        '- Contributor: `<img src=x onerror=alert(1)> & "friends"`',
      ].join("\n"),
    }),
  );
  expect(parsed).not.toBeNull();
  if (!parsed) return;

  const notification = buildContributionNotification(parsed);
  expect(notification.text).toContain(
    "Contributor: &lt;img src=x onerror=alert(1)&gt; &amp; &quot;friends&quot;",
  );
  expect(notification.text).not.toContain("<img");
  expect(notification.text).toContain("Section: <b>321</b>");
  expect(notification.text).toContain("Photos: 1");
  expect(notification.text).toContain("Contribution: <code>c-test</code>");
  expect(notification.replyMarkup.inline_keyboard).toEqual([
    [
      {
        text: "Review PR",
        url: "https://github.com/afrieirham/bukitjalilstadium/pull/73",
      },
    ],
  ]);
});

test("omits absent fields and escapes a fallback section from the title", () => {
  const parsed = parsePullRequestOpenedEvent(
    eventPayload({
      title: "Contribution: Section <321>",
      body: null,
      html_url: null,
      head: { ref: "contribution/c-abc" },
    }),
  );
  expect(parsed).not.toBeNull();
  if (!parsed) return;

  const notification = buildContributionNotification(parsed);
  expect(notification.text).toContain("Section: <b>&lt;321&gt;</b>");
  expect(notification.text).not.toContain("Photo");
  expect(notification.text).not.toContain("Contributor");
  expect(notification.text).not.toContain("null");
  expect(notification.text).not.toContain("undefined");
  expect(notification.replyMarkup.inline_keyboard).toEqual([
    [
      {
        text: "Review PR",
        url: "https://github.com/afrieirham/bukitjalilstadium/pull/73",
      },
    ],
  ]);
});

test("omits the keyboard when no canonical pull request URL is available", () => {
  const notification = buildContributionNotification(
    event({
      number: null,
      url: "https://evil.example/phish",
      repository: null,
    }),
  );
  expect(notification.replyMarkup.inline_keyboard).toEqual([]);
  const body = buildTelegramSendMessageBody("-100123456", notification);
  expect(body).not.toHaveProperty("reply_markup");
  expect(body.text).not.toContain("evil.example");
});

test("builds an HTML sendMessage body with a disabled link preview", () => {
  const parsed = parsePullRequestOpenedEvent(eventPayload());
  expect(parsed).not.toBeNull();
  if (!parsed) return;

  const body = buildTelegramSendMessageBody(
    "-100123456",
    buildContributionNotification(parsed),
  );
  expect(body).toMatchObject({
    chat_id: "-100123456",
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: "Review PR",
            url: "https://github.com/afrieirham/bukitjalilstadium/pull/73",
          },
        ],
      ],
    },
  });
  expect(body.text.startsWith("<b>New photo contribution</b>\n")).toBe(true);
  expect(body.text).toContain(
    '<a href="https://github.com/afrieirham/bukitjalilstadium/pull/73">PR #73</a>',
  );
});
