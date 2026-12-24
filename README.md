# Bukit Jalil Stadium — Seat Views

[bukitjalilstadium.com](https://bukitjalilstadium.com)

A crowd-sourced reference of real seat views inside **Bukit Jalil National
Stadium (TM Stadium Nasional)** in Kuala Lumpur. Fans share photos from the
Section they sat in, and every Contribution is reviewed by hand before it
appears on the site, so the next fan can see what the pitch or stage actually
looks like from a seat before buying a ticket.

The site covers one Stadium and its 104 Sections across Levels 1–3, with no
accounts, no database, and no server at runtime for the public pages.

## Features

- **Interactive seat map** — an SVG plan of every Section with zoom, pan,
  level filters, Section search, keyboard navigation, and a mobile Sections
  sheet.
- **Section pages** — a gallery of real fan photos for each Section, with a
  full-size lightbox (zoom, pan, keyboard controls, and photo credits).
- **Contribution form** — upload up to six JPEG/PNG photos (10 MB each), add
  seat details and an optional credit, and submit for review without creating
  an account. Photos are checked, stripped of location metadata, and uploaded
  directly to R2.
- **GitHub pull request moderation** — each submission becomes one pull request
  with one JSON file per photo. Merging publishes, deleting files rejects
  individual photos, `/delete <n>` and `/rotate <n>` commands let a reviewer
  act from a PR comment, and closing rejects the submission.
- **Publish-time watermarking** — a GitHub Action composites a tiled
  `BUKITJALILSTADIUM.COM` wordmark onto new photos when a Contribution merges,
  while keeping a pristine copy in a private originals bucket.
- **Static, search-friendly pages** — every page is prerendered with slashless
  URLs, sitemap, robots.txt, canonical metadata, and JSON-LD structured data.
- **Privacy-conscious analytics** — Cloudflare Web Analytics on the Pages
  project and self-hosted Umami loaded only on the production domain after
  hydration; preview deployments stay out of analytics.

## Architecture and tech stack

| Area           | Implementation                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------------- |
| Frontend       | React 19, React Router 8 (static prerender, `ssr: false`), TypeScript, Vite 8, Tailwind CSS 4              |
| UI             | Base UI components, Hugeicons, shadcn-style primitives, self-hosted Inter via `@fontsource-variable/inter` |
| Hosting        | Cloudflare Pages, static output in `build/client`, Functions only under `/api/*`                           |
| Dynamic APIs   | Cloudflare Pages Functions in `functions/api/`                                                             |
| Photo storage  | Cloudflare R2 bucket bound as `BUCKET`, served from `https://storage.bukitjalilstadium.com`                |
| Rate limiting  | Cloudflare KV namespace bound as `RATE_LIMIT`, fixed-window counters per visitor IP                        |
| Bot protection | Cloudflare Turnstile (`/api/config` serves the public site key; the secret stays server-side)              |
| Moderation     | GitHub API opens pull requests against `main`; merging triggers a Pages rebuild                            |
| Watermarking   | GitHub Actions + `tools/watermark/` (`sharp` + `@aws-sdk/client-s3` against R2's S3 API)                   |
| Review actions | GitHub Actions + `tools/contribution-actions/` (`sharp` + `@aws-sdk/client-s3`; comment command parser)    |
| Analytics      | Cloudflare Web Analytics (dashboard-injected) and self-hosted Umami (live host only)                       |

### How the pieces fit together

- **Static site:** `react-router build` prerenders the home page, `/404`,
  `/contribute`, and all 104 Section pages. Build steps flatten directory-style
  output to `/<section>.html` so `/201A-B` remains the canonical slashless URL,
  generate `referenced-photos.json` from committed Contributions, and write
  `sitemap.xml`.
- **Pages Functions:** `public/_routes.json` sends only `/api/*` to Functions:
  - `GET /api/config` — returns the public Turnstile site key.
  - `POST /api/photos` — validates Turnstile, rate-limits by IP, checks size
    and JPEG/PNG magic bytes, strips EXIF/location metadata, and stores the
    photo under `pending/<uuid>.<ext>` in R2 with `Cache-Control: no-store`.
  - `POST /api/contribute` — validates Turnstile and fields, confirms the
    uploaded keys exist, and opens one GitHub pull request with the
    Contribution JSON files.
  - `POST /api/cleanup` — bearer-authenticated maintenance sweep for rejected
    or abandoned `pending/` photos (dry run unless `{"apply": true}`).
- **Repository as source of truth:** approved Contributions are committed JSON
  files in `data/contributions/` (one file per photo). Photo binaries stay in
  R2. There is no database or admin UI.

## Repository structure

The app lives at the repository root.

```text
app/                      React Router app (routes, components, hooks, lib, data)
  routes/                 home, section, contribute, not-found
  components/             core UI primitives and widget components
  lib/                    shared submission validation, sections, analytics, theme, URLs
  data/contributions.ts   eager import of committed Contribution JSON records
functions/
  api/                    Pages Functions endpoints (config, photos, contribute, cleanup)
  lib/                    GitHub, image sanitising, rate limit, Turnstile, sweep, helpers
data/contributions/       committed moderation records (one JSON per photo)
public/                   static assets: logo, social image, robots.txt, _routes.json, _headers
scripts/                  tests, build helpers, credential/cutover wizards
tools/watermark/          isolated sharp/AWS SDK watermarking tool
tools/contribution-actions/ isolated sharp/AWS SDK review-action tool
tools/tool-dependencies.d.ts  shared ambient declarations for the isolated tools
docs/adr/                 architecture decision records
wrangler.jsonc            Pages project config: R2/KV bindings and public vars
package.json              app scripts and dependencies (repo root)
pnpm-lock.yaml            root pnpm lockfile
pnpm-workspace.yaml       pnpm build-script approvals and supply-chain policy config
tools/watermark/pnpm-lock.yaml    isolated watermark tool lockfile
tools/watermark/pnpm-workspace.yaml  pnpm policy config for the watermark tool
tools/contribution-actions/pnpm-lock.yaml    isolated review-action tool lockfile
tools/contribution-actions/pnpm-workspace.yaml  pnpm policy config for the review-action tool
```

## Local development

Requirements: Node.js 22.18 or newer (for native TypeScript type stripping
when build helpers and the watermark tool are run directly with Node) and
pnpm 12.29.0. The version is pinned in both `package.json` files via
`packageManager`; enable Corepack where available (`corepack enable`) or
install that pnpm version directly.

```bash
pnpm install --frozen-lockfile
pnpm run dev
```

The dev server runs at `http://localhost:5173`. Use `pnpm run dev:host` to
expose it on the local network. The Vite dev server serves the static app; to
exercise Pages Functions locally, build the site and run it with Wrangler using
a git-ignored `.dev.vars` file for secrets, or test the Functions directly
through the handler modules and scripts.

### Scripts

| Command               | Purpose                                                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------------------- |
| `pnpm run dev`        | Start the React Router dev server with HMR                                                                      |
| `pnpm run dev:host`   | Same, bound to the local network                                                                                |
| `pnpm run build`      | Prerender the site, flatten routes, generate the referenced-photos manifest and sitemap                         |
| `pnpm run lint`       | Run ESLint                                                                                                      |
| `pnpm run typecheck`  | Generate React Router route types and run `tsc`                                                                 |
| `pnpm test`           | Run the Vitest suite in `scripts/` (unit tests for validation, sweep, images, rate limit, watermark plan, etc.) |
| `pnpm run test:watch` | Run Vitest in watch mode while editing tests                                                                    |
| `pnpm run format`     | Format with Prettier                                                                                            |
| `pnpm audit`          | Audit dependencies for known vulnerabilities                                                                    |

Watermark and review-action tool checks (separate installs so `sharp` never
enters the Pages build):

```bash
cd tools/watermark
pnpm install --frozen-lockfile
pnpm audit
pnpm exec node --input-type=module -e "import sharp from 'sharp'; import { S3Client } from '@aws-sdk/client-s3'; console.log('sharp', sharp.versions.sharp, 'S3Client', typeof S3Client)"

cd ../contribution-actions
pnpm install --frozen-lockfile
pnpm audit
pnpm exec node --input-type=module -e "import sharp from 'sharp'; import { S3Client } from '@aws-sdk/client-s3'; console.log('sharp', sharp.versions.sharp, 'S3Client', typeof S3Client)"
```

### Build verification

A normal build logs the flattened client output and generates:

- `build/client/referenced-photos.json` — every photo key referenced by the
  committed Contributions.
- `build/client/sitemap.xml` — home page and every built Section page (excluding
  `404`, `contribute`, and fallback files).
- `build/client/_headers` — static security headers copied from `public/`.

## Configuration and secrets

`wrangler.jsonc` is the source of truth for the Cloudflare Pages project. It
declares the Pages output directory, compatibility date, R2 bucket binding
`BUCKET`, KV namespace binding `RATE_LIMIT`, and public vars including
`GITHUB_REPO` (`afrieirham/bukitjalilstadium`) and `TURNSTILE_SITE_KEY`. Only
Secrets should be managed in the Cloudflare dashboard.

Local secrets go in `.dev.vars`, which is git-ignored. Never commit `.dev.vars`,
tokens, or secret keys.

| Name                   | Where it lives                      | Purpose                                                              |
| ---------------------- | ----------------------------------- | -------------------------------------------------------------------- |
| `BUCKET`               | `wrangler.jsonc` binding            | R2 bucket for pending and published photos                           |
| `RATE_LIMIT`           | `wrangler.jsonc` binding            | KV namespace for fixed-window rate counters                          |
| `GITHUB_REPO`          | `wrangler.jsonc` var                | Repository that receives Contribution pull requests                  |
| `TURNSTILE_SITE_KEY`   | `wrangler.jsonc` var (public)       | Public Turnstile site key served by `/api/config`                    |
| `TURNSTILE_SECRET`     | Pages Secret / `.dev.vars`          | Server-side Turnstile siteverify secret                              |
| `GITHUB_TOKEN`         | Pages Secret / `.dev.vars`          | Fine-grained GitHub token for opening PRs and authenticating cleanup |
| `GITHUB_API`           | Optional environment override       | Defaults to `https://api.github.com`; useful for stubs/tests         |
| `R2_ACCOUNT_ID`        | GitHub Actions secret / `.dev.vars` | Cloudflare account ID for the watermark and review-action Actions    |
| `R2_ACCESS_KEY_ID`     | GitHub Actions secret / `.dev.vars` | R2 S3 API access key                                                 |
| `R2_SECRET_ACCESS_KEY` | GitHub Actions secret / `.dev.vars` | R2 S3 API secret                                                     |
| `R2_BUCKET`            | GitHub Actions secret / `.dev.vars` | Public photos bucket for watermarking and review rotations           |
| `R2_ORIGINALS_BUCKET`  | GitHub Actions secret / `.dev.vars` | Private bucket for pristine originals                                |
| `TELEGRAM_BOT_TOKEN`   | GitHub Actions secret               | Telegram Bot API token for new-Contribution notifications            |
| `TELEGRAM_CHAT_ID`     | GitHub Actions secret               | Telegram chat that receives new-Contribution notifications           |

Interactive wizards help set these up without hand-editing secret values:
`scripts/setup-contribute-credentials.sh` (Turnstile, R2, KV, GitHub token,
Pages secrets, `wrangler.jsonc`, `.dev.vars`) and
`scripts/setup-watermark-credentials.sh` (R2 S3 token, buckets, GitHub Actions
secrets). `scripts/cutover-to-custom-domain.sh` walks through the custom-domain
cutover.

## Deployment

Cloudflare Pages settings:

- **Root directory:** repository root (`/`) — the app is no longer in a
  subdirectory.
- **Build command:** `pnpm install --frozen-lockfile && pnpm run build`
- **Build output directory:** `build/client`
- **Project config:** `wrangler.jsonc` (bindings and vars are committed; only
  secrets are set in the dashboard).
- **pnpm version:** if the Pages build image does not pick up the pinned
  `packageManager` field, set the `PNPM_VERSION` environment variable to
  `12.29.0` in the Pages project settings.

Merging a Contribution pull request to `main` triggers a Pages rebuild, which
includes the new JSON records and regenerates the referenced-photo manifest and
sitemap. All public routes are prerendered static assets; only `/api/*` is
dynamic.

## Contributing and moderation

1. A fan opens `/contribute`, chooses a Section, adds up to six JPEG/PNG photos
   (10 MB each), and submits. Each photo is uploaded to `/api/photos` with a
   Turnstile token; the server validates and sanitises it before writing it to
   `pending/` in R2.
2. The form posts the uploaded keys and typed fields to `/api/contribute`. The
   server revalidates Section, fields, photo keys, and Turnstile, confirms the
   pending objects exist, and opens one pull request containing one JSON file
   per photo under `data/contributions/<submissionId>/`.
3. The moderator reviews the pull request and its preview links:
   - **Publish all of it:** squash-merge the pull request. The merge triggers a
     rebuild, and the photos appear on the Section page and in photo credits.
   - **Publish some of it:** delete the JSON files for the photos to reject,
     then squash-merge. Deleting a file rejects that photo.
   - **Rotate a photo before publishing:** comment `/rotate <n> left`,
     `/rotate <n> right` (90°), or `/rotate <n> 180` on the pull request. CI
     downloads the pending R2 object, rotates the pixels with `sharp`, and
     overwrites the same key with `Cache-Control: no-store` so the preview
     refreshes in place.
   - **Reject a photo from a comment:** comment `/delete <n>`. CI removes
     `data/contributions/<id>/photo-<n>.json`, commits and pushes the removal to
     the PR head branch, removes the unreferenced pending R2 object, and updates
     the preview list and photo count in the PR body.
   - **Apply several actions at once:** put up to 10 commands on separate
     lines in one comment; blank lines are ignored and CRLF is normalised:

     ```text
     /rotate 1 right
     /rotate 3 right
     /delete 2
     ```

     A comment with no line starting with `/` is treated as ordinary prose and
     ignored. If any line starts with `/`, every non-empty line must be a valid
     command or the whole comment is rejected with a usage reply and no side
     effects. Commands run in written order; the first failed command stops the
     rest, and one concise result comment lists what succeeded, failed and was
     skipped. Deleting the same photo twice in one comment treats the later
     delete as already done. Handled failures and rejections mark the comment
     `confused`; unexpected infrastructure errors fail the workflow with `eyes`
     left in progress so a rerun can resume from the per-position markers.

   - **Reject all of it:** close the pull request without merging.

   The `<n>` in a command is the file index in
   `data/contributions/<id>/photo-<n>.json`. Commands only run on same-repo
   `contribution/*` pull requests from a commenter with write/admin permission
   (or the repo owner); bots, ordinary comments and other PRs are ignored.
   Each authorized command comment gets an `eyes` reaction while in progress,
   `rocket` only when every command succeeds, and `confused` when rejected or
   any command fails (the initial `eyes` remains alongside the terminal
   reaction). Each command position is idempotent via R2 metadata
   markers for rotations and git commit markers for deletes, so workflow
   retries skip completed commands, reconcile partial deletes, and never
   rotate twice. Malformed comments from an authorized reviewer receive a
   short usage reply and cause no side effects; comment text is parsed as data
   and never interpolated into a shell. GitHub keeps only one pending run per
   concurrency group, so wait for the terminal reaction before posting the next
   command; a superseded queued run was never applied and can be re-commented.

4. The pull request and its merge history are the audit trail. Photos rejected
   with `/delete` are removed from R2 immediately; photos rejected by editing
   or closing the pull request remain in R2 until the cleanup endpoint sweeps
   them.

### Cleanup sweep

`POST /api/cleanup` is authenticated with `Authorization: Bearer $GITHUB_TOKEN`
and defaults to a dry run. Pass `{"apply": true}` to delete eligible pending
photos.

```bash
curl -sS -X POST https://bukitjalilstadium.com/api/cleanup \
  -H "authorization: Bearer $GITHUB_TOKEN" \
  -H "content-type: application/json" \
  -d '{"olderThanDays": 30}'
```

The pull request decides each pending photo's fate:

| Submission pull request         | Pending photos                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------- |
| Open                            | Kept, however old                                                                     |
| Closed without merging          | Deleted (rejected)                                                                    |
| Merged                          | Published photos kept; photos removed from the PR deleted after a deploy grace period |
| No pull request knows the photo | Deleted once older than `olderThanDays` (default 30)                                  |

Photos rejected with `/delete` are removed immediately (the sweep is the
fallback if R2 cleanup fails).

`staleAfterDays` (default 14) reports open submissions waiting too long for
triage; it never acts on them.

## Watermarking and analytics

- **Watermarking:** `.github/workflows/watermark.yml` runs on pushes to `main`
  that touch `data/contributions/**`. It installs pnpm 12.29.0 with
  `pnpm/action-setup`, runs `pnpm install --frozen-lockfile` in
  `tools/watermark`, collects newly added/changed Contribution JSON files,
  filters to new `pending/` photo keys, archives each pristine original to
  `R2_ORIGINALS_BUCKET`, composites the outlined `BUKITJALILSTADIUM.COM` tile
  with `sharp`, and writes the marked image back to the same R2 key with
  immutable cache headers and a `watermarked: v1` metadata marker for
  idempotent re-runs. Legacy `seats/*` photos are never touched.
- **Review actions:** `.github/workflows/contribution-actions.yml` listens for
  new `issue_comment` events on pull requests. A dependency-free preflight uses
  the pure parser and GitHub API to skip ordinary comments, non-Contribution
  PRs, bots and unauthorized commenters before installing anything. Then it
  checks out trusted default-branch code without persisting credentials,
  installs `tools/contribution-actions`, and parses up to 10 command lines
  with `scripts/contribution-actions.ts`. For `/rotate` it rewrites the pending
  R2 object in place, preserving content type and `no-store` caching and
  recording `<commentId>:<ordinal>` markers in object metadata so retries never
  rotate twice; `/delete` uses a temporary PR-head worktree to `git rm`,
  commit (with a matching `Contribution-Action` marker), push, delete the
  pending object and update the PR body. Commands run in written order, stop at
  the first failure, and post one result summary; `eyes` marks work in progress,
  `rocket` means all succeeded, `confused` means rejected/any failed, and a
  per-PR concurrency group serializes comments. See ADR 0006.
- **Contribution notifications:** `.github/workflows/notify-contribution.yml`
  runs on `pull_request` `opened` for `contribution/` head branches in the
  canonical repository with `contents: read` permissions. It checks out trusted
  default-branch code and runs `scripts/notify-contribution.ts`, which reads the
  event JSON from `GITHUB_EVENT_PATH`, extracts the section, photo count,
  Contribution id and Contributor from the PR body, HTML-escapes untrusted
  text, and sends a short `sendMessage` with a **Review PR** inline button
  using `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. Missing secrets fail with
  an error naming the missing variables; Telegram API errors log the response
  body (without the bot token) and fail the job.
- **Analytics:** Cloudflare Web Analytics is enabled on the Pages project and
  injects its beacon on production only. Umami (`analytics.afrieirham.com`) is
  loaded by `app/components/widget/analytics.tsx` after hydration and only on
  `bukitjalilstadium.com` / `www.bukitjalilstadium.com`, so preview deployments
  and lookalike hosts never report.

## Security

Security controls in place:

- **Request validation:** `/api/contribute` and `/api/cleanup` reject malformed
  JSON, non-object bodies, and oversized request bodies with 400/413 responses
  instead of throwing 500s; `/api/photos` rejects malformed multipart bodies and
  oversized uploads. Contribution fields have explicit length limits
  (caption 280, name 60, row/seat 20, contributor link 500) and only
  `http:`/`https:` contributor links are accepted and rendered as anchors.
- **Abuse and cost controls:** Turnstile is verified server-side before any R2
  write or GitHub PR; tokens are length-bounded. KV rate limits apply per
  visitor IP (20 uploads/hour, 5 submissions/hour). Photos are limited to 6 per
  submission and 10 MB each, checked by magic bytes, and JPEG EXIF/PNG `eXIf`
  metadata is stripped to remove GPS/location data. Cleanup requires a
  constant-time bearer-token check and reports stale submissions without acting
  on them.
- **Output and PR safety:** React escapes rendered text; external contributor
  links are protocol-filtered; untrusted values in GitHub PR bodies are wrapped
  in length-safe inline code spans so markdown/HTML/mentions cannot be injected
  into the moderation review. JSON-LD is generated from static/known data.
- **Headers:** `public/_headers` sets `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`,
  `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`,
  and HSTS. API JSON responses set `Cache-Control: no-store` and
  `X-Content-Type-Options: nosniff` where appropriate. A restrictive
  script/style CSP is intentionally not set so Turnstile, Cloudflare Web
  Analytics, Umami, and the inline theme bootstrap continue to work.
- **Secrets and workflow hygiene:** secret values live only in Cloudflare
  Secrets, `.dev.vars` (ignored), and GitHub Actions secrets. The watermark
  workflow uses `permissions: contents: read`; the contribution-actions
  workflow needs `contents: write`, `pull-requests: write` and `issues: write`
  to push branch updates and reply. Neither persists checkout credentials:
  the review-action tool passes `GITHUB_TOKEN` to its git commands only for the
  action process, gates `pnpm install` behind a preflight authorization check,
  runs trusted default-branch code, never uses `pull_request_target`, and reads
  comment text only as parsed data. Only public identifiers (site key,
  bucket/namespace IDs, repo name) are committed.

Dependency audit status (2026-12-17): `pnpm audit` reports **0 vulnerabilities**
at the repository root and **0 vulnerabilities** in `tools/watermark/` (down
from 41 — 3 critical, 20 high, 18 moderate — and 2 — 1 high, 1 moderate —
respectively). Key updates include React Router 8.5.5, Vite 8.4.4, Wrangler
4.175.0, Tailwind CSS 4.3.5, ESLint 10.17.0, typescript-eslint 8.76.0, shadcn
4.24.1 (with patched `zod`/`ts-morph`), `sharp` 0.35.6 in the watermark tool,
and `@aws-sdk/client-s3` 3.1192.0. `tools/contribution-actions/` also audits at
**0 vulnerabilities** with the same two locked dependencies. Dependencies are
managed with pnpm 12.29.0 and frozen lockfiles at the root and in both tools.

Run the audit locally with:

```bash
pnpm audit
cd tools/watermark && pnpm audit
cd ../contribution-actions && pnpm audit
```
