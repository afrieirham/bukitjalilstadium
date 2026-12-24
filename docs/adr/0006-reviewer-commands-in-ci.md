# Reviewer commands run in CI on Contribution pull requests

A moderator needs to rotate a pending photo or reject one before publishing a
Contribution, without editing R2 objects or checking out the pull request
branch by hand. Deterministic comment commands on the pull request are handled
by GitHub Actions: `/rotate <n> left`, `/rotate <n> right`,
`/rotate <n> 180`, and `/delete <n>`. A comment may hold up to 10 command
lines; blank lines are ignored, CRLF is normalised, and a comment with no line
starting with `/` is treated as ordinary prose and ignored. If any line starts
with `/`, every non-empty line must be valid or the whole comment is rejected
with no side effects.

`<n>` is the contribution file index `data/contributions/<id>/photo-<n>.json`.
Commands are only accepted on open, same-repo `contribution/*` pull requests
from commenters with write or admin permission on the repository (or the exact
repository owner); bots and ordinary comments are ignored. The comment body is
strictly parsed as data by `scripts/contribution-actions.ts` and is never
interpolated into a shell command. Malformed command comments from an
authorized commenter receive a short usage reply without side effects.

Commands in one comment run sequentially in written order. The first failed
command stops the rest; one concise result comment lists the succeeded,
failed and skipped commands.

Rotation downloads the pending R2 object, rotates the pixels clockwise with
`sharp` (left = 270° clockwise, right = 90°, 180 = 180°), and overwrites the
same key preserving its content type and `no-store` cache control, so the
preview URL does not change and the browser refetches it. Object metadata
records applied `<commentId>:<ordinal>` markers, so a retried comment position
is a no-op. Deletion runs `git rm` in a temporary worktree of the PR head
commit, commits and pushes the removal to the PR branch with a
`Contribution-Action: <commentId>:<ordinal>` trailer, deletes the pending R2
object, and updates the preview list and photo count in the PR body. If a run
fails between steps, a retry reconciles from those markers, the PR body preview
and git history without rotating twice or deleting twice; multiple deletes
update the body sequentially with fresh fetches.

An `eyes` reaction marks a comment in progress before any side effect, and a
terminal `rocket` (all commands succeeded) or `confused` (rejected/usage or any
handled command failure) reaction marks it complete; the initial `eyes`
remains alongside that terminal reaction. A retry that sees only `eyes` resumes
the command list safely, skipping positions already applied; a workflow rerun
that sees a terminal reaction does nothing. Unexpected infrastructure errors
fail the workflow without posting the terminal summary or reaction, leaving
`eyes` so a rerun resumes from the per-position markers. A concurrency group
per pull request serializes comments so two actions cannot race; GitHub keeps
only one pending run per group, so wait for the terminal reaction before
posting the next command (a superseded queued command was never applied and
can be re-commented). A dependency-free preflight checks the parser, PR and
commenter permission before the workflow installs dependencies.

## Considered Options

- **`pull_request_target` with the PR head checked out and executed.** Allows a
  write token on the PR, but running PR-controlled code with that token is
  unsafe. Instead the workflow listens to `issue_comment`, runs only trusted
  default-branch code, does not persist checkout credentials, and touches the
  PR head solely through git commands in a temporary worktree and the GitHub
  API.
- **A manual `workflow_dispatch` or local script.** Safer in isolation, but
  interrupts review and needs the moderator to hold R2 and git credentials.
- **Letting the reviewer edit the PR body to encode actions.** Fragile and
  harder to authorize than a narrow command parser.
- **Removing pixels from the request path or a Cloudflare Worker.** Already
  ruled out for image transforms in ADR 0005 (CPU budget) and the pending photo
  is not served through the app.

## Consequences

- `.github/workflows/contribution-actions.yml` needs `contents: write`,
  `pull-requests: write` and `issues: write`, and reuses the existing
  `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET`
  repository secrets. The R2 token must allow `GetObject`, `PutObject` and
  `DeleteObject` on the photos bucket.
- Rotation is destructive and accumulative: pending objects have no versioning
  (ADR 0005), so each `/rotate` applies to the current bytes. It is intended
  only for pre-merge pending objects; after merge the watermark Action owns the
  published object. Object metadata records the applied command comment IDs
  and line ordinals (comma-separated `<commentId>:<ordinal>` tokens) so retries
  and later comments never rotate the same comment position twice. Because
  rotation re-encodes the image, JPEG output is written at quality 90
  (compounding loss across repeated rotations) while PNG stays lossless.
- Deleting a photo commits to the pull request branch with the Actions token.
  The PR body preview labels stay tied to the original `photo-<n>.json` index,
  so remaining photos keep their existing labels while the count and deleted
  preview line are updated; rerunning the update is a no-op. The pending R2
  object is deleted after the push; if that step or the body update fails, a
  retry reconciles from the PR body preview and the git commit's
  `Contribution-Action` marker, and the sweep still catches any object left
  unreferenced.
- Multi-command comments report one concise summary after the sequence finishes;
  a failed position stops later positions and marks the reaction `confused`
  even if earlier positions succeeded. The summary names the failed command and
  the skipped ones so the reviewer can re-comment the corrected remainder.
  Deleting the same photo twice in one comment treats the second delete as
  already done rather than failing the list.
- The workflow runs `pnpm install` only after a dependency-free preflight
  confirms a parsed slash command, an open same-repo Contribution PR and a
  write/admin or owner commenter. Checkout credentials are not persisted, so
  install scripts never see a write-scoped token; the action process passes
  `GITHUB_TOKEN` to git through process-local `GIT_CONFIG_*` environment
  variables.
- Command parsing and body updates live in `scripts/contribution-actions.ts`
  and `functions/lib/pull-request-body.ts` so they are covered by Vitest
  without installing `sharp` or the AWS SDK; the IO adapters live in
  `tools/contribution-actions/`, kept out of the app's `package.json` for the
  same native-binary reason as `tools/watermark/`. Shared pending-key and R2
  setup helpers live in `app/lib/submission.ts` and `scripts/r2.ts`.
