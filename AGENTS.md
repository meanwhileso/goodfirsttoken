# AGENTS.md

Good First Token (goodfirsttoken.org) lets people point their own coding
agent at open source issues that maintainers tagged for outside help. This
repo holds the whole thing: the site, the MCP server, and the agent
skills. The first launch is built and live.
docs/specs/v1.md is the design, and ROADMAP.md orders the work that
comes next into issues, one per session. docs/how-it-works.md and
docs/architecture.md describe the code as it is.

- Who it's for, how it looks, how it sounds: brand/brand.md,
  brand/design.md, brand/voice.md
- The pages: brand/brief-website.md and the static pages in prototype/

## Commands

- `corepack enable && pnpm install`
- `pnpm dev` serves the site at http://localhost:5173, with no accounts and
  no network. It starts a fake GitHub with sample data beside it, and a
  fake of the Anthropic API. `pnpm seed` resets both.
- `pnpm check` runs lint, typecheck, and `pnpm skills:check`.
- `pnpm skills:build` builds a local installer preview from skill-src/ in .skill-preview/.
- `pnpm test` runs the unit tests, the Worker's inside the Workers runtime.
- `pnpm test:e2e` runs the Playwright tests against a production build. Run
  `pnpm exec playwright install chromium` once first.
- `pnpm --filter @goodfirsttoken/web db:migration:new <name>` makes a D1
  migration named for the UTC time, `YYYYMMDDHHMMSS_name.sql`. Never use
  `wrangler d1 migrations create`, and never rename a migration that has
  shipped. `pnpm lint` fails a new file with a number.
- `pnpm eval:policy --dry-run` prints every request the model policy
  reader's eval would send, and its estimated cost, and sends nothing. A
  real run, with no `--dry-run`, needs `ANTHROPIC_API_KEY` and costs about
  $60 to $100. Don't start one without the owner's OK.
- `pnpm prototype` serves prototype/ at http://localhost:8943.
- `pnpm video:render` re-renders the launch video. It needs ffmpeg and cwebp.

## Easy to miss

- This repo is public. Secrets, account IDs, resource IDs, and the names of
  deployed resources never go in a file, and deployment domains never go in
  config. They come from the environment. The pre-commit hook and CI scan for
  secrets and IDs.
- Commits, PRs, and issues never link to an agent's session. Session links
  are private.
- `pnpm install` generates the Worker's types from apps/web/wrangler.jsonc.
  After changing that file, run `pnpm install` or
  `pnpm --filter @goodfirsttoken/web types`, or `pnpm typecheck` fails. Plain
  `wrangler types` writes the wrong variable types.
- Edit the sources in `skill-src/`. Leave the versions in `skill-src/plugins.json`
  and the `{{PLUGIN_VERSION}}` placeholder for `skillVersion` as they are.
  The release PR assigns versions and writes `plugins/`, `skills/`, and
  `.claude-plugin/`, including the `plugin.json` manifests.
  See "Changing a skill or a plugin" in CONTRIBUTING.md.
- Words on the site and in docs, issues, PRs, and commits follow
  brand/voice.md, including "Patterns to cut" and its copy review steps.
  No em dashes.
- Tests check behavior and must fail when the code is wrong. A bug fix
  starts with a failing test.
- A spec for a larger change goes in docs/specs/ as its own PR, and
  ROADMAP.md orders the work.
- Disclose AI help with an `Assisted-by:` trailer and the PR template's
  disclosure section.

## Before you call it done

1. Have a different agent review the change adversarially: a fresh
   subagent or session that didn't write it. Ask it to find what is wrong,
   missing, or false, prove each finding, and check the change against its
   issue's Done-when list.
2. Triage what comes back. Confirm each finding yourself before acting on
   it. Fix what holds up, with a failing test first for a bug.
3. In the PR, list what the review found, what you fixed, and what you
   dropped and why.
