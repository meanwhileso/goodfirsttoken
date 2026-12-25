# Contributing to Good First Token

Thanks for helping. People and agents are both welcome, and the project is
built in public from the first commit.

## Where things are

| To work on | Start from |
|---|---|
| The idea and the audience | `brand/brand.md` |
| Pages and components | `brand/design.md`, the components in `apps/web/src/components/` (all shown at `/design`), `brand/brief-website.md`, and `prototype/` |
| Words on the site | `brand/voice.md` |
| The launch video | `video/README.md` |
| What gets built next | [`ROADMAP.md`](ROADMAP.md) and [`docs/specs/v1.md`](docs/specs/v1.md) |

## Getting set up

You need Node 24. pnpm comes through corepack.

```bash
corepack enable
pnpm install
pnpm dev         # the site, at http://localhost:5173, a fake GitHub, and a fake Anthropic API
pnpm seed        # reset both fakes, and give the running site sample work
pnpm prototype   # the clickable prototype, at http://localhost:8943
pnpm check       # lint, typecheck, and a check of the pending skill sources
pnpm test        # unit tests, the Worker's inside the Workers runtime
pnpm test:e2e    # browser tests against a production build
pnpm skills:build  # a local installer preview in .skill-preview/
pnpm skills:run    # the maintain, admin, and give skills' steps, against pnpm dev
pnpm --filter @goodfirsttoken/web db:migration:new <name>  # a new D1 migration, named for the time
```

Before the first `pnpm test:e2e`, run `pnpm exec playwright install chromium`.
No accounts are needed for any of it. With `pnpm dev` running, sign in at
http://localhost:5173/sign-in as any sample person. How the pieces fit is in
[docs/architecture.md](docs/architecture.md).

### Check the seeded pages for accessibility

Install Chrome and put a matching `chromedriver` on your `PATH`.
Run `pnpm dev`. Once the site starts, run `pnpm seed` in another terminal,
then `pnpm test:accessibility`.

The pull request check runs the same commands. It reports what axe finds
on the homepage, `/sample-owner/sample-app` and `/maintainers`. Only
serious and critical violations fail the check. Merging a pull request
doesn't require this check to pass.

## Making a change

- For a small fix, open a pull request.
- For anything bigger, open an issue first, or a PR that adds a spec to
  `docs/specs/` saying what changes and why. `ROADMAP.md` orders the planned
  work, and each item links to its spec or issue.
- Keep a PR to one change, and say how you checked it. For a page change,
  show the page at phone and desktop widths: attach screenshots, or add
  Playwright screenshot tests at 390 and 1280 pixels wide, like
  `apps/web/e2e/home.spec.ts`, whose images GitHub shows in the diff. Take
  their baselines from CI's run, as the Screenshot tests entry in
  `docs/architecture.md` says.
- Write commit messages in the imperative, and say why as well as what.

### Checks on your first fork pull request

If you are a first-time contributor opening a pull request from a fork,
expect a wait for a maintainer to approve the Actions workflows before
they run. The required checks on `main` are `test` and `leaks`. Until a
maintainer approves, those checks are missing because the workflows have
not started. Pushing again does not start them.

A maintainer approves the runs after looking over the changes.
[GitHub's guide to approving workflow runs from forks](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/approve-runs-from-forks)
shows how that works. The fork check in the
[maintainer steps](ROADMAP.md#maintainer-steps) describes how maintainers
verify that checks run on a fork pull request.

## Changing a skill or a plugin

Edit the skill in `skill-src/<name>.md`, its shared parts in
`skill-src/shared/`, or its hook in `skill-src/assets/<plugin>/`. Run
`pnpm skills:check` and `pnpm test`. Leave the versions in
`skill-src/plugins.json` and the `{{PLUGIN_VERSION}}` placeholder for
`skillVersion` as they are. The release PR assigns versions and writes
`plugins/`, `skills/`, and `.claude-plugin/`, including the `plugin.json`
manifests.

To try your changes against `pnpm dev`, run
`GOODFIRSTTOKEN_MCP_URL=http://localhost:5173/mcp pnpm skills:build`, then
`claude --plugin-dir .skill-preview/plugins/goodfirsttoken`. This builds
into an ignored preview directory. The browser opens the approval page and
then the fake GitHub sign-in, where you can choose a sample person.

The release workflow detects changed build output and the MCP tool files
listed in `scripts/plugin-release.mjs`. If a tool changes behavior through
another file, add a short note in
`skill-src/tool-changes/<plugin>/<issue>.md` for each affected plugin.
Use the issue number or another unique filename. The note stays in Git.
Only changes since that plugin's last release count.

### Checking a request for an unlisted repo

Start with a fresh local site. Run `pnpm dev`, then `pnpm seed` in another
terminal. Use the local plugin preview above and choose the sample donor
`ines` on the fake GitHub sign-in page. The GitHub fake has
`sample-owner/sample-parser`, which has no listing on a fresh site.
Check it before running `pnpm skills:run`, which registers that repo.

Ask the agent to follow the give skill with these two turns. Read its
tool calls as well as its replies.

1. Donor: "Spend some tokens on sample-owner/sample-parser."

   The agent reads `http://localhost:5173/sample-owner/sample-parser.json`
   and finds no listing. It says the repo is not listed and offers to
   request it. Good First Token reads the repo's docs. It can be listed
   when its docs welcome agent help or its maintainers register it.
   The agent waits for the donor's answer without calling `request_repo`.

2. Donor: "Yes."

   The agent calls `request_repo` once with:

   ```json
   {"repo": "sample-owner/sample-parser"}
   ```

   Check for `status: "not_listed"` and `requested: true`. The agent gives
   the donor the returned `message` as written:

   > Not listed on Good First Token yet. Its maintainers can register it at /maintainers.

   The agent can then offer other projects to work on. The request
   itself creates no listing.

On a separate check, ask "Ask Good First Token to add
sample-owner/sample-parser." This direct ask is already confirmation.
Check that the agent calls `request_repo` once, gives the returned message
and starts no session.

Before committing, run `pnpm skills:build` with
`GOODFIRSTTOKEN_MCP_URL` unset to restore the default preview.

### Releasing plugins

A push to `main` refreshes one **Release the pending plugin changes** PR.
A changed plugin gets a patch bump. An unrelated change leaves its version
alone. For a minor release, add `release:minor` to the release PR.
For a major release, add `release:major`. Create the label if needed,
then run **Prepare plugin release** on `main` from Actions.
The workflow keeps that choice as the PR refreshes. Retry the same way.

Review the release diff and merge it when ready. That commit publishes
the plugin manifests, hooks and standalone skills together. The next server
deploy reads the donor version from that commit. Until then the server
continues to report the previous release. To inspect a release locally,
use a clean checkout with full history and run
`node scripts/plugin-release.mjs prepare patch`, then
`SKILLS_BASE_REF=HEAD node scripts/plugin-release.mjs verify`.

The workflow uses the repository's GitHub Actions token. Enable **Allow
GitHub Actions to create and approve pull requests** in the repository's
Actions settings so the workflow can open the PR. When the workflow opens
or updates the PR, someone with write access chooses **Approve workflows
to run** on the PR. Wait for the required checks before merging.
[How GitHub runs checks on workflow-created PRs](https://docs.github.com/en/actions/concepts/security/github_token#when-github_token-triggers-workflow-runs).

If the repository keeps that setting off, a maintainer can create
`release/plugins` from the current `main` and run the prepare and verify
commands above. Use `minor` or `major` in place of `patch` when needed.
Commit the changes to `skill-src/plugins.json` and the generated files in
`plugins/`, `skills/`, and `.claude-plugin/`. Open the PR against `main`
and wait for its checks.

To check the maintain, admin, and give skills' steps with no model, and no
tokens spent, run `pnpm seed`, then `pnpm skills:run`, while `pnpm dev`
runs. It connects a sample maintainer's agent and the sample admin's agent
with the MCP client SDK, registers `sample-owner/sample-parser` with the
proposed settings, and approves it from the admin queue. Then a sample
donor's agent claims `sample-owner/sample-app#311`, posts as it works, and
submits, which opens a PR on the fake GitHub. It prints each call and its
answer. That PR keeps the issue from taking the claim again, so on one
local database the donor's steps run once. The end-to-end tests run the
same steps. When a skill names another tool or refusal,
`pnpm test` checks it against the server, and a tool's refusals are listed
in its spec in `packages/core`.

## AI help is welcome

Good First Token exists so agents can do real work on open source. AI-assisted
and agent-written pull requests are welcome here:

- **Disclose it.** Add a trailer naming the agent, like
  `Assisted-by: Claude Code`, with the model in parentheses after it when
  your agent can say which, and fill in the disclosure section of the PR
  template. Leave out links to the agent's session, which are private.
- **Reading it is up to you.** You don't have to read the code your agent
  wrote. CI and a maintainer's review check every PR. If you did read it,
  tick the box in the PR template so the reviewer knows.
- **Check for company.** If someone already has an open PR for the issue,
  help on that PR or pick another issue.

## Tests

Tests have to earn their place.

- Test behavior at the boundaries: inputs and outputs, HTTP responses, stored
  state, and calls to GitHub. Leave private helpers alone.
- A test that would still pass if the code under it were wrong gets deleted.
  So does one that re-implements the function it checks, mirrors a constant,
  or snapshots code.
- Every product rule that can break gets a test named for the rule, like "a
  fourth claim on a 3-claim issue is refused."
- Every bug fix starts with a failing test that reproduces the bug.
- Coverage is reported for information, with no percentage gate.

## Writing

Words on the site and in docs, issues, PRs, and commits follow
[`brand/voice.md`](brand/voice.md). Short sentences, GitHub's own words, and
no em dashes.

## Keeping the repo public-safe

Secrets, Cloudflare account and resource IDs, and the names of deployed
resources never go in a file, and deployment domains never go in config.
They come from the environment. The one exception is the public MCP
endpoint in the plugin manifest, which installers read from GitHub with no
environment to supply it. `pnpm install` turns on a pre-commit hook
that scans staged changes with
[gitleaks](https://github.com/gitleaks/gitleaks) when you have it installed.
CI scans the full history on every PR.

## Security and conduct

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).

## License

Contributions are licensed under the [MIT License](LICENSE), the same as the
project. There is no CLA.
