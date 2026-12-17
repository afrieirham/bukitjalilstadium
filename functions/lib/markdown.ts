/**
 * Formats untrusted text as an inline code span for PR bodies. Code spans keep
 * markdown, HTML, links, mentions and line breaks inert, while a fence longer
 * than any backtick run in the value stops the value from closing the span.
 */
export function inlineCode(value: string): string {
  const singleLine = value.replace(/\s+/g, " ").trim();
  if (singleLine.length === 0) return "``";

  const longestRun = (singleLine.match(/`+/g) ?? []).reduce(
    (longest, run) => Math.max(longest, run.length),
    0,
  );
  const fence = "`".repeat(longestRun + 1);
  const pad = singleLine.startsWith("`") || singleLine.endsWith("`") ? " " : "";

  return `${fence}${pad}${singleLine}${pad}${fence}`;
}
