# Playable previews

Use the [preview index](https://main.jgengine-preview.pages.dev/previews) to see the latest successful
build of main and open pull requests. The main address is `https://main.jgengine-preview.pages.dev`;
a pull request uses `https://pr-<number>.jgengine-preview.pages.dev`. Add `/games` for the
gallery or `/games/<game-id>` to play a particular game. A new successful push replaces the build
at the same address. The PR’s preview comment also reports failed builds or missing credentials.

These are public, noindex test builds, including builds from forks. Don’t enter real credentials
or sensitive data. A failed build doesn’t replace the previous successful build. The index lists
open PRs only; old preview deployments are subject to
[Cloudflare’s retention limits](https://developers.cloudflare.com/pages/platform/limits/#deployments).

## Set up the repository’s preview project

1. In GitHub **Settings → Environments**, create `jgengine-preview`. Under deployment branches and
   tags, choose **Selected branches and tags** and add only the `main` branch (no tag or PR rules).
   In that environment set **variable** `JGENGINE_PREVIEW_CF_ACCOUNT_ID` and **secret**
   `JGENGINE_PREVIEW_CF_API_TOKEN`. The token needs **Account → Cloudflare Pages → Edit** restricted
   to the configured account. That permission is account-wide; prefer a dedicated preview account.
   Do not add the token at repository or organization scope, and do not reuse the production Worker token.
   For games with a backend, also set **secret** `JGENGINE_PREVIEW_CF_WORKERS_TOKEN` (**Account →
   Workers Scripts → Edit** on the same account) and **variable** `JGENGINE_PREVIEW_CF_WORKERS_SUBDOMAIN`
   (the account's workers.dev subdomain). The publisher deploys only scripts named
   `jgengine-preview-<game>-<branch>` and refuses any other name; see
   [Cloudflare backend → Previews](cloudflare-backend.md#previews).
2. Push to main or run **Build playable preview** on main. The first publish creates the separate
   **Direct Upload** Pages project `jgengine-preview` if it doesn't exist, with the reserved production
   branch `no-production` (which is never deployed). It won't edit an existing project's settings.
   Don't connect Git, attach a custom domain, set runtime secrets or add database/service bindings.
   The publisher checks the project's identity, branch and domain, uploads to the preview branch,
   then checks the stable URL against the commit it uploaded.

To backfill existing PRs (or build a conflicted PR or a fork waiting on Actions approval) from a
shell authenticated to GitHub. The build uses GitHub's test merge of the requested head with main
when available. The displayed SHA identifies the PR head, so you can tell whether the latest
changes are published even when the build also includes main. A conflicted PR builds from its
head instead; use main's index to find that preview:

```sh
gh pr list --base main --state open --limit 100 --json number,headRefOid \
  --jq '.[] | [.number, .headRefOid] | @tsv' |
while read -r pr sha; do
  gh workflow run build-preview.yml --ref main -f "pull_request=$pr" -f "head_sha=$sha"
done
```

The first workflow builds and provisions assets using read-only GitHub access. The separate
publisher runs from the default branch, is the only workflow that uses the restricted preview
environment, and receives only static files from the build. Its own
Worker serves the site's public GitHub and agent-guide routes; it receives no production secrets.
Neither workflow runs the release, npm publish, jgengine.com or llmville.com deploy workflows.

## Test without Cloudflare credentials

From the repository root, in a fresh install:

```sh
bun install --frozen-lockfile
JG_DEV_PROVISION=1 bun run games:provision
VITE_JG_REPO_PREVIEW=1 bun --cwd=apps/web run build:checked
preview=$(mktemp -d)
cp -a apps/web/dist/client/. "$preview/"
bun scripts/repo-preview.ts "$preview" main "$(git rev-parse HEAD)"
bun build apps/web/src/previewWorker.ts --target=browser --outfile "$preview/_worker.js"
(cd "$preview" && bunx wrangler@4.127.1 pages dev . --port 3001)
```

Open `http://localhost:3001/previews` for the index or `http://localhost:3001/games` to play.

## Play LLMville locally

The LLMville preview shows the actual game screens and is compiled to use only the loopback Convex
endpoints (`127.0.0.1:3210` and `:3211`). Cloud previews do not offer accounts or shared worlds.
For full gameplay, serve the local preview above on port 3001, and follow the **Develop** steps in the
[LLMville README](../games/llmville/README.md) to start an anonymous local Convex deployment. Set
the local backend's `SITE_URL` to `http://localhost:3001`, then open
`http://localhost:3001/games/llmville`. No Convex account or production credentials are needed.
