# Reviewer commands run in CI on Contribution pull requests

A moderator needs to rotate a pending photo or reject one before publishing a
Contribution, without editing R2 objects or checking out the pull request
branch by hand. A deterministic comment command on the pull request is handled
by GitHub Actions: `/rotate <n> left`, `/rotate <n> right`,
`/rotate <n> 180`, and `/delete <n>`.

`<n>` is the contribution file index `data/contributions/<id>/photo-<n>.json`.
Commands are only accepted on open, same-repo `contribution/*` pull requests
from commenters with write or admin permission on the repository (or the exact
repository owner); bots and ordinary comments are ignored. The comment body is
strictly parsed as data by `scripts/contribution-actions.ts` and is never
interpolated into a shell command. Malformed slash commands receive a short
usage reply without side effects.

Rotation downloads the pending R2 object, rotates the pixels clockwise with
`sharp` (left = 270° clockwise, right = 90°, 180 = 180°), and overwrites the
same key preserving its content type and `no-store` cache control, so the
preview URL does not change and the browser refetches it. Deletion runs
`git rm` in a temporary worktree of the PR head commit, commits and pushes the
removal to the PR branch, updates the preview list and photo count in the PR
body, and leaves the unreferenced pending object to the existing cleanup
sweep.

An `eyes` reaction on the command comment is recorded before any side effect so
a workflow rerun sees an already-processed comment ID and does nothing (it is
then completed with a `rocket` reaction and confirmation comment). A
concurrency group per pull request serializes commands so two rotations cannot
race.

## Considered Options

- **`pull_request_target` with the PR head checked out and executed.** Allows a
  write token on the PR, but running PR-controlled code with that token is
  unsafe. Instead the workflow listens to `issue_comment`, runs only trusted
  default-branch code, and touches the PR head solely through git commands in a
  temporary worktree and the GitHub API.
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
  repository secrets. The R2 token must allow `GetObject` and `PutObject` on
  the photos bucket.
- Rotation is destructive and accumulative: pending objects have no versioning
  (ADR 0005), so each `/rotate` applies to the current bytes. It is intended
  only for pre-merge pending objects; after merge the watermark Action owns the
  published object.
- Deleting a photo commits to the pull request branch with the Actions token.
  The PR body preview labels stay tied to the original `photo-<n>.json` index,
  so remaining photos keep their existing labels while the count and deleted
  preview line are updated; rerunning the update is a no-op.
- The pending upload for a deleted photo is not deleted immediately; the
  existing sweep eventually removes unreferenced objects, and the PR body no
  longer lists the deleted URL.
- Command parsing and body updates live in `scripts/contribution-actions.ts`
  and `functions/lib/pull-request-body.ts` so they are covered by Vitest
  without installing `sharp` or the AWS SDK; the IO adapter lives in
  `tools/contribution-actions/`, kept out of the app's `package.json` for the
  same native-binary reason as `tools/watermark/`.
