# Architecture

How the pieces fit today, and why the big choices were made. The plan for the
rest is in [specs/v1.md](specs/v1.md). This file changes in the same pull
request as the code it describes.

## The pieces

The repo is a pnpm workspace.

| Path | What it is |
|---|---|
| `apps/web` | One Cloudflare Worker for the whole service. Today it serves the homepage, the projects list, each project's page, each issue's page, sign-in with GitHub, the signed-in person's review queue at `/me`, the page for maintainers at `/maintainers`, the page to request a repo at `/request`, the MCP server at `/mcp` with its sign-in for agents and the views MCP Apps hosts show, the admin pages at `/admin`, the design system at `/design`, `/healthz`, the share cards, the live text streams and sockets, each page's markdown version, `/llms.txt`, `/robots.txt`, `/sitemap.xml`, and the JSON data at `/projects.json` and `/<owner>/<repo>.json`, and holds the D1 schema, the functions that read and write it, the issue room, the live feeds, the feed queue's consumer, the scheduled jobs that read GitHub, and the policy crawler with its queue's consumer. The rest of the site joins it here. |
| `packages/core` | Shared schemas and types: project settings, the claim state machine, every record the database stores, the input, output, and text of every MCP tool, feed events, refusal codes, the schema of the JSON data the site publishes, and the check that strips keys and tokens from posted text. Other packages import its TypeScript source directly, with no build step. |
| `packages/github-fake` | A fake GitHub for tests and local development, and the sample people and repos. It records whose token made each call. Only tests and dev tooling import it. |
| `packages/anthropic-fake` | A fake of the Anthropic Messages API and Message Batches API for tests and local development. It checks each request's shape as the API does for Claude Opus 5.5, answers from policy readings recorded for the GitHub fake's sample repos, and lets a test script any answer or failure. Only tests and dev tooling import it. |
| `scripts/` | The static server behind `pnpm prototype`, the static host's stand-in for the end-to-end tests, the skill build behind `pnpm skills:build`, the deploy scripts, and the check for advisories a pull request adds, with their tests. |
| `skill-src/` | The one source file per skill, the parts several skills share in `skill-src/shared/`, and each plugin's version and description. Nothing installs from here. |
| `skills/` | The standalone skills that `npx skills add meanwhileso/goodfirsttoken` installs. Built from `skill-src/`. |
| `plugins/` | The Claude Code plugins, `goodfirsttoken` and `goodfirsttoken-admin`. The release PR builds their manifests, skills, and hooks from source. |
| `.claude-plugin/marketplace.json` | Makes the repo a Claude Code plugin marketplace that lists both plugins. Built from `skill-src/`. |
| `.github/workflows/` | CI, and the deploy to staging and production. |
| `brand/`, `prototype/`, `video/` | The brand docs, the clickable prototype the site is built from, and the launch video source. |

### apps/web

- **TanStack Start on Vite**, with `@cloudflare/vite-plugin` running the
  server side inside `workerd`, the Workers runtime, in development, in
  tests, and in production.
- **`src/server.ts` is the Worker's entry point.** It answers a request to a
  redirect domain itself, with `src/redirect.ts`, and an agent's sign-in over
  its limit. It hands everything else to the MCP server's OAuth provider,
  which answers `/mcp` and the OAuth routes and passes the rest back, and
  ends an agent's connection when the agent revokes its grant at the token
  endpoint. Of the requests passed back, it sends every one under `/auth` to
  `src/auth/routes.ts`, every path shaped like a text stream to
  `src/feed/streams.ts`, which also takes a page's live socket there,
  `/start.md` to `src/start/start.ts`, the form on `/oauth/authorize`
  to `src/mcp/authorize.ts`, and a page's markdown version, `/llms.txt`,
  `/robots.txt`, `/sitemap.xml`, and the JSON data to
  `src/readable/routes.ts`. It hands every other one to TanStack Start,
  setting the status a page names, as the page on `/oauth/authorize` and an
  issue page do, and adds `Vary: Accept` to a page's HTML. Its `queue` handler hands a
  batch from the crawl queue, `crawl` locally and `<WORKER_NAME>-crawl`
  deployed, to the crawler's consumer, and every other batch to the feed
  queue's consumer. Its `scheduled` handler runs the job for each cron
  trigger, from `src/sync/`. The Durable Object classes are exported from
  it.
- **Routes live in `src/routes/`,** one file per route. Page routes export a
  component. HTTP endpoints like `/healthz` use `server.handlers`. The
  TanStack Router plugin writes `src/routeTree.gen.ts` on every dev run and
  build. It is committed, so a type check works without a build first.
- **Bindings and variables come from `cloudflare:workers`,** imported as
  `env`, so any module can read them.
- **Data access lives in `src/db/`,** one module per table, described under
  [Database](#database). The migrations that make the tables are in
  `migrations/`.
- **Durable Objects live in `src/rooms/`.** `issue-room.ts` is the issue
  room, described under [The issue room](#the-issue-room), and `feed.ts` the
  live feed, under [The live feeds](#the-live-feeds). `watchers.ts` holds
  what both do for the people watching.
- **The feed queue and the text streams live in `src/feed/`,** also under
  [The live feeds](#the-live-feeds).
- **`src/github.ts` makes every call to GitHub's API,** REST and GraphQL, at
  the base URL in `GH_API_URL`, or `https://api.github.com` when that is
  empty. Each call takes the token it runs with as an argument. There is no
  default token. Revoking a token takes the OAuth app's client ID and secret
  in its place. Sign-in trades codes for tokens at github.com itself, in
  `src/auth/auth.ts`. `gitHubRead` and `gitHubQuery` also hand back what the
  `x-ratelimit` headers say is left of the token's budget, and a
  `GitHubError` carries it too.
- **The scheduled jobs live in `src/sync/`,** described under
  [The sync](#the-sync).
- **Sign-in lives in `src/auth/`,** described under [Sign-in](#sign-in).
- **The homepage is `src/routes/index.tsx`,** with what it reads in
  `src/home/`, described under [The homepage](#the-homepage).
- **The issue page is `src/routes/$owner.$repo.issues.$number.tsx`,** with
  what it reads in `src/issue/`, described under
  [The issue page](#the-issue-page).
- **The projects list is `src/routes/projects.tsx`, and a project's page
  `src/routes/$owner.$repo.index.tsx`,** with what they read in
  `src/project/`, described under [The project pages](#the-project-pages).
- **`src/dev/` is for local development only:** the sample work `pnpm seed`
  gives a local site, and a route that works an issue as a sample person,
  described under [Sample data](#sample-data-in-development).
- **The MCP server lives in `src/mcp/`,** described under
  [The MCP server](#the-mcp-server).
- **What registering a project reads from GitHub, and the proposal's rules,
  live in `src/projects/`,** described under
  [The maintainer's tools](#the-maintainers-tools), with the rules for who
  may change a project's status. The files a repo's docs are read from, in
  `docs.ts`, are shared with the policy crawler, and the rules for what
  they say are in `rules.ts`.
- **What the donor's tools check, read, and write on GitHub, and how they
  order suggestions, live in `src/donor/`,** described under
  [The donor's tools](#the-donors-tools).
- **The policy crawler lives in `src/crawl/`,** described under
  [The policy crawler](#the-policy-crawler).
- **The admin's actions and the admin pages live in `src/admin/`,**
  described under [The admin's tools and pages](#the-admins-tools-and-pages).
- **`/start.md` is `src/start/`,** described under
  [Setup for agents](#setup-for-agents).
- **The site in the forms agents read lives in `src/readable/`:** each
  page's markdown version, `/llms.txt`, `/robots.txt`, `/sitemap.xml`, the
  JSON data, and every page's metadata, described under
  [Readable by agents](#readable-by-agents).
- **`/me` is `src/routes/me.tsx`, with what it reads and its forms in
  `src/me/`,** described under [/me](#me). **`/maintainers` is
  `src/routes/maintainers.tsx`,** which reads nothing.
- **`/request` is `src/routes/request.tsx`, with what it reads and its
  forms in `src/requests/`.** `page.ts` loads the page and answers its
  forms, `data.ts` is the server function the route loads with, and
  `words.ts` has the small words the page and its markdown share. A GET
  never records. The forms call `requestRepo`, as `request_repo` does, and
  the page's read is `lookAtRequest`, which records nothing. The rules are
  under [Requesting a repo](how-it-works.md#requesting-a-repo).
- **The share cards live in `src/cards/`,** described under
  [Share cards](#share-cards).

### Sign-in

The rules are in [how-it-works.md](how-it-works.md#signing-in).

| File | What it does |
|---|---|
| `src/auth/auth.ts` | Sets up Better Auth with its GitHub provider and D1 |
| `src/auth/routes.ts` | Answers every request under `/auth`: the allowed routes, the same-site check on forms, sign-out's revocation, the dev sign-in, and the routes an agent's sign-in and Disconnect use |
| `src/auth/rate-limit.ts` | The sign-in rate limit and the MCP server's token endpoint limit, each counted by client address |
| `src/auth/session.ts` | Reads who is signed in from a request, and makes them the caller a permission check takes, with the token from their sign-in |
| `src/auth/viewer.ts` | The server function the root route calls on every page load, for the nav, with whether the person is an admin |
| `src/auth/SiteNav.tsx` | The nav with the signed-in person in it |
| `src/auth/permissions.ts` | `requirePermission` and the named permissions |
| `src/auth/settings.ts` | Reads the settings sign-in needs, with the development stand-ins, and the admins' GitHub IDs |

- **Better Auth 1.7.14, pinned,** with its GitHub provider and
  `encryptOAuthTokens` on. It talks to D1 through its Kysely adapter, which
  has a D1 dialect. At its first request in each isolate, Better Auth checks
  that the tables have every column it expects. So one instance is kept per
  origin and settings.
- **A half-written sign-in.** D1 has no interactive transactions, so Better
  Auth writes a new user and their GitHub account one after the other, and a
  failure between them leaves a user with no account. Account linking is on
  for GitHub alone, as a trusted provider, with no need for a verified email.
  So the next sign-in finds that user by email and attaches the GitHub
  account. Each email is the placeholder made from the numeric GitHub ID, and
  GitHub is the one way in, so an email matches only the same GitHub account.
- **Replacing a token.** Better Auth writes each new token over the stored
  one. Our `getUserInfo` runs just before that write, so it looks up the
  person's GitHub account and revokes the stored token when the new one is
  different. Better Auth also calls `getUserInfo` with the stored token
  itself, for its account info, and that has to revoke nothing. It reads
  Better Auth's context from a small plugin that keeps it.
- **Sign-out** lists the person's sessions before it revokes anything, and
  ends only those. It forgets the token with one update through Better
  Auth's adapter that matches the account and the encrypted token it
  revoked. A sign-in in another browser meanwhile stores a token that
  doesn't match and a session that wasn't listed, so both stay.
- **GitHub's URLs come from `GH_WEB_URL` and `GH_API_URL`.** Better Auth's
  GitHub provider names github.com and api.github.com itself. The provider's
  options move the authorize page to `GH_WEB_URL`, reading the person goes
  through `src/github.ts`, and a small Better Auth plugin moves the code
  trade to `GH_WEB_URL`. With both settings empty, that is GitHub.
- **No email.** Sign-in asks for `public_repo` only, so reading `/user` is
  the one GitHub call it makes for a person. Better Auth's provider would
  also read `/user/emails`, which needs `user:email`, so we read the person
  ourselves. Better Auth's `user` row needs an email, so it gets a
  placeholder under `.invalid`.
- **Who is signed in** comes from Better Auth's session, then its user's
  GitHub account, whose `account_id` is the numeric GitHub ID, then that
  person in `people`. A request with no session cookie reads nothing, and
  with a sign-in setting missing, no one is signed in.
- **Cookies.** Better Auth puts `__Secure-` in front of cookie names over
  https. The `__Host-` prefix asks for more, so `useSecureCookies` is off and
  the names start with `__Host-gft`. better-call, which Better Auth builds
  on, sets `Secure` and `Path=/` and drops any `Domain` on every cookie named
  that way.
- **Forms, with no script.** The sign-in and sign-out buttons are plain
  forms, so they work before any script runs, like the nav. They post to our
  routes, which call Better Auth's API. Better Auth's own endpoints take JSON
  only, and every one of them but the callback answers 404.
- **Same-site forms.** Better Auth checks `Origin` only on the requests its
  router handles. Our form routes check it themselves, before the rate
  limit. Better Auth skips its own check when `NODE_ENV` is `test`, so it is
  turned on outright and the tests see it.
- **Cloudflare rate limiting,** through the `SIGN_IN_LIMITER` binding
  (`src/auth/rate-limit.ts`), counted per `cf-connecting-ip`, with an IPv6 address cut to its /64, and
  an IPv4 address written as IPv6 read as the IPv4 address. The MCP
  server's token endpoint counts against `TOKEN_LIMITER`, keyed the same way.
  Better Auth's own limiter is off, since it counts in each isolate's memory.
- **GitHub's return needs the state cookie before it counts.** A request to
  `/auth/callback/github` without `__Host-gft.state` goes back to `/sign-in`
  before the limit counts it, since Better Auth would refuse it anyway. Any
  site's page can make a browser send a `GET` there, as an image, and a
  request like that never carries a `SameSite=Lax` cookie.
- **Development** is checked in `src/auth/settings.ts`: `ENVIRONMENT` and a
  loopback `http` `GH_WEB_URL` both. The dev sign-in and the stand-ins for
  the secrets depend on it.
- **Also off in Better Auth:** its IP address tracking, so no session stores
  an address, ID token sign-in, and telemetry.

### The MCP server

The rules are in [how-it-works.md](how-it-works.md#connecting-an-agent).

| File | What it does |
|---|---|
| `src/mcp/provider.ts` | Sets up the OAuth provider, which answers the OAuth routes and checks the token on `/mcp`, with the props each grant carries and the callbacks that check registrations and token requests |
| `src/mcp/server.ts` | The MCP server behind `/mcp`: the rate limit, the check that the agent is still connected, and the tools it serves, each run as the caller, the admin's to admins only |
| `src/mcp/donor.ts` | The donor's tools, under [The donor's tools](#the-donors-tools) |
| `src/mcp/submit.ts` | `submit_work`, `open_pr`, and the review queue `my_work` lists, which `/me` uses too, under [The donor's tools](#the-donors-tools) |
| `src/mcp/maintainer.ts` | The maintainer's tools, under [The maintainer's tools](#the-maintainers-tools) |
| `src/mcp/admin.ts` | The admin's tools, under [The admin's tools and pages](#the-admins-tools-and-pages) |
| `src/mcp/apps.ts` | The views MCP Apps hosts show, as `ui://` resources, and the `_meta` that names each from its tool, under [The views for MCP Apps hosts](#the-views-for-mcp-apps-hosts) |
| `src/mcp/views/` | The views' own script and styles, which run in the host's frame |
| `src/mcp/authorize.ts` | An agent's sign-in: the rule for redirect URIs, the checks behind the page, the answer to its form, and GitHub's return |
| `src/mcp/consent.ts` | The server function that starts the page where a person approves an agent |
| `src/routes/oauth/authorize.tsx` | That page |
| `src/mcp/page-status.ts` | Sets the status that page names for itself |
| `src/mcp/connections.ts` | The `connected_agents` table, Disconnect, and ending connections whose grants ended |
| `src/mcp/paths.ts` | The paths, with no imports, so pages can use them |

- **`@cloudflare/workers-oauth-provider` 1.1.0, pinned,** set up the way
  Cloudflare's `remote-mcp-github-oauth` example does it: one Worker is both
  the authorization server and the MCP server, with GitHub as the upstream
  sign-in. The library answers the protected-resource and
  authorization-server metadata, dynamic client registration at
  `/oauth/register`, and `/oauth/token`, and checks the access token on every
  request to `/mcp`. Every other request goes on to the site. The example is
  written for the library's 0.x releases and builds its own consent page and
  state cookies. The 1.x library has helpers for both, `beginConsent` through
  `finishUpstream`, which this uses.
- **One provider per origin.** The library needs the resource's full URL,
  `<origin>/mcp`, when it starts, and the site's origin comes from the
  request when there is no primary domain. So `src/mcp/provider.ts` keeps one
  provider for each origin, like Better Auth's instances.
- **What a grant carries.** The grant's props hold the connection's ID, the
  person's numeric GitHub ID, their login when the agent signed in, and the
  GitHub token. Its user ID is the GitHub ID, and its metadata holds the
  connection's ID, so Disconnect can find it. The library encrypts the props
  with a key it wraps with each of the agent's tokens, and keeps only hashes
  of those tokens.
- **A second copy of the GitHub token, in D1.** Disconnect has to revoke a
  grant's GitHub token without the agent, and the props open only with the
  agent's own tokens. So `connected_agents` keeps a copy, encrypted with
  `AUTH_SECRET` through Better Auth's `symmetricEncrypt`, the way the site's
  own token is stored. Anyone with a copy of D1 and `AUTH_SECRET` can read
  every agent's GitHub token with it, as they can every site token today.
  The code reads the copy only to revoke a token, and to check that a token
  it revokes isn't held twice. [The spec](specs/v1.md#3-identity-permissions-and-token-storage)
  says why the copy is kept: it is the one way to revoke exactly one agent's
  token without that agent.
- **A tool call needs its row.** Before a request reaches the MCP server,
  the handler updates the connection's last use in `connected_agents`, and
  answers `401` when there is no row. Deleting the row cuts the agent off at
  once, while a KV delete can take up to a minute to reach every location.
- **So do trading the code and refreshing.** The provider's
  `tokenExchangeCallback` runs each time the agent gets tokens. It records
  the grant's ID and the time in the row, as `grant_id` and `renewed_at`.
  With no row it throws `invalid_grant`, and the library deletes the grant.
- **A connection ends with its grant.** A grant can end three ways without
  Disconnect, and each would leave a live GitHub token in the row, so each
  ends the connection the way Disconnect does.
  - The agent revokes its refresh token at `/oauth/token`, which the
    library answers by deleting the grant. `src/server.ts` reads the token
    from the form before the provider answers, taking the form as a
    revocation the way the library does: a `token` and no `grant_type`, or
    an empty one. After a `200` it checks the
    grant's key, `grant:<user ID>:<grant ID>`, in `OAUTH_KV`. The library's
    helpers have no lookup by ID, and a KV list can miss a key made in the
    last minute. When the grant is gone, the row with that `grant_id` ends.
    An access token revoked alone leaves the grant, and the row stays.
  - The agent never trades its code, and the library's 10 minutes run out.
  - The agent goes 30 days without a refresh, and the grant runs out in KV.
  - The last two follow from `connected_at` and `renewed_at` alone, with a
    minute more for each. `endLapsedConnections` finds them for one person,
    when that person opens `/me` or connects an agent.
    `endEveryLapsedConnection` finds them for everyone, from the daily cron
    under [The sync](#the-sync), at most `LAPSED_PER_RUN` a run, ordered by
    `COALESCE(renewed_at, connected_at)`. It reads the whole of
    `connected_agents`, which has no index on `renewed_at`, once a day.
    Unlike Disconnect, both revoke the token before they delete the row,
    through `endLapsedConnection`, and keep the row when GitHub fails, since
    a lapsed grant can't be used and can wait for the next try.
- **The MCP TypeScript SDK 2.4.0, pinned.** `@modelcontextprotocol/server`'s
  `createMcpHandler` serves both the 2026-07-28 protocol and 2025 clients,
  with a new `McpServer` for each request, so nothing is kept between
  requests and no Durable Object is needed. The example's `McpAgent` needs
  one. The tests use `@modelcontextprotocol/client` 2.4.0 as the agent.
- **The page is a TanStack route.** Its server function checks the request
  and starts the consent, and sets the library's headers: the cookie,
  `no-store`, and the two that keep the page out of frames. It never
  redirects. An error the agent should hear about gets a link back to the
  agent on the page, which only the person follows.
- **The page's status.** TanStack Start renders every page with `200`. So
  the server function names the page's status in the `x-gft-page-status`
  header, and `src/server.ts` sets it with `src/mcp/page-status.ts`, only
  when it is `400`, `429`, or `503`, and always removes the header.
- **The error page's reason** is a sentence the site wrote for each OAuth
  error code, with one for any other. The library's `error_description`
  repeats parts of the request, like its `response_type`, which anyone can
  write, so it goes only in the link back to the agent.
- **The server function has a URL of its own,** under `/_serverFn/`, which
  the client bundle names and anyone can call. So `openConsent` counts the
  sign-in limit itself, for the page and for each call there alike.
- **What another site's page asked for isn't counted.** Another site's
  page can make a browser load the page to approve an agent in an image or
  a frame, which would use up the person's sign-in limit. `openConsent`
  reads the browser's Sec-Fetch headers, which a page can't set. It answers
  `Sec-Fetch-Mode: navigate` with `Sec-Fetch-Dest: document`, a page opened
  in a tab, and `Sec-Fetch-Site: same-origin`, the site's own page loading
  the data. A request with no `Sec-Fetch-Mode` is answered and counted too,
  as from a browser too old to send it, a webview, or a proxy that drops it.
  Every current browser sends the headers on another site's requests too,
  so a page elsewhere can't use that. Anything else gets `400` before the
  limit counts it.
- **GitHub's return needs its cookie before it counts.**
  `finishConnecting` answers `400` to a request with no
  `__Host-gft.oauth-upstream-` cookie before the limit counts it, as the
  site's own callback does.
- **Redirect URIs.** The provider's `clientRegistrationCallback` refuses a
  registration with an `http` redirect URI to any host but `localhost`,
  `127.0.0.1`, or `[::1]`. The library refuses `javascript:`, `data:`, and a
  few other schemes itself. A scheme of an app's own stays allowed, since
  desktop harnesses sign in that way.
- **The upstream callback is `/auth/callback/mcp`,** under the same OAuth
  app's callback URL as the site's sign-in, as the spec plans.
  [self-hosting.md](self-hosting.md#3-create-the-github-oauth-apps) says how
  one app serves both.
- **Lifetimes.** Access tokens last the library's default hour. Grants use
  `refreshTokenTTL` and `refreshTokenIdleTTL` of 30 days, so a refresh
  extends one. Dynamically registered clients last the library's default 90
  days, and a client that keeps trading tokens keeps its registration.
- **No scopes.** The server declares none and grants none. What a caller may
  do is `requirePermission`'s to decide.
- **Client ID metadata documents are off.** The issue asked for dynamic
  registration, and the documents need the `global_fetch_strictly_public`
  compatibility flag, which changes how every outbound fetch from the Worker
  is routed. The library logs a warning that they are off when the Worker
  starts.
- **Cookies** are the library's, with the prefix `__Host-gft.oauth-`, which
  it requires to start with `__Host-`. It sets them `Secure`, `HttpOnly`,
  `SameSite=Lax`, and `Path=/`.
- **Rate limiting.** `MCP_LIMITER` counts each request to `/mcp` that has a
  valid token, by the person's GitHub ID, since agents on a shared host, like
  Grok Bot's, can share an address. An agent's sign-in counts against
  `SIGN_IN_LIMITER`, by address: `openConsent` counts the page, and the form
  and GitHub's return count where they are answered. `src/server.ts` counts
  registration before the library sees it, since each one writes a client
  to KV, on the same limiter under the key `register:<address>`. Any site's
  page can send a registration, since an agent in a web page does, so it
  can't use up the address's sign-ins. A shared host can register at most 20
  clients a minute from one address.
- **The token endpoint has a limit of its own.** `TOKEN_LIMITER` counts each
  request to `/oauth/token`, by address, 600 a minute. A shared host
  refreshes many people's tokens from one address, and at 20 a minute some
  of them would fail.
- **Over a limit, the OAuth routes answer in OAuth's terms.** At
  `/oauth/register` and `/oauth/token` the answer is `429` with a JSON body
  whose `error` is `temporarily_unavailable`, `Retry-After: 60`, and
  `no-store`. `@modelcontextprotocol/client` 2.4.0 reads any other body as a
  server error, and on a refresh a server error makes it drop to a new sign-in
  in the browser, which a headless agent can't finish. With this body it
  throws, keeps its tokens, and can refresh again later. A request with an
  `Origin` gets the CORS headers the library puts on its own answers there,
  so an agent in a web page can read the error too. Without them the
  browser hides it, and the SDK starts a new sign-in.
- A request to `/mcp` with a token the library doesn't know gets its `401`
  after one KV read, and no limit here counts it. The
  [threat model](#threat-model) says why, under A3 and C2.

### The maintainer's tools

The rules are in [how-it-works.md](how-it-works.md#registering-a-project).

| File | What it does |
|---|---|
| `src/mcp/maintainer.ts` | `register_project`, `update_project`, `project_status`, `pause_project`, and `request_removal`. `project_status` with `refresh` runs the sync for its project, by `refreshIssues` in `src/sync/read-now.ts`, under [The sync](#the-sync) |
| `src/projects/repo.ts` | What registration reads from GitHub, the eligibility rule, and creating the `goodfirsttoken` label |
| `src/projects/docs.ts` | The files a repo's docs are read from, where each is looked for, and the size limit, for the proposal and the policy crawler alike |
| `src/projects/rules.ts` | The proposal's rules over the text: labels that mean ready for help, the disclosure trailer, the person-written description, and the CLA link. The crawler shares only the labels kept for people |
| `src/projects/proposal.ts` | The proposal's rules, as a pure function of the labels, the files, and the label check's tags when it ran |
| `src/projects/label-check.ts` | `register_project`'s label check with the model, through the Messages API, streamed, with its cache, its limits, and its share of the budget |
| `src/projects/status.ts` | Who can lift a pause, the status a resume puts back, for the maintainer's tools and the admin's alike, and the pause an admin's resume puts back when Good First Token's pause took it over |
| `src/projects/repo-id.ts` | Whether the repo GitHub gives under a name is the one a project keeps there, by its GitHub ID, for `requirePermission`, the admin's listing, the sync, and the weekly read alike |

- **One permission check, one read.** Every tool starts with
  `requirePermission(caller, 'manage_project', { repo })`, which reads the
  repo with the caller's token and keeps nothing. For `manage_project` it
  hands back the repo as GitHub described it, as a `ManagedRepo`, and other
  permissions hand back nothing. So `register_project` checks visibility,
  archived, and who can open PRs from that one read, and an issue repo other
  than the code repo goes through the same check, whose answer gives the
  name to save and whether the repo is archived.

#### Repo IDs

The rules are under [Repo IDs](how-it-works.md#repo-ids) in how-it-works.md.

- **Kept on the project row.** `projects.repo_id` and
  `projects.issue_repo_id` hold GitHub's numeric `id` from the REST read of
  each repo, the same number as GraphQL's `databaseId`. The `node_id` is
  left alone, since nothing else here reads GraphQL IDs. `issue_repo_id`
  holds the code repo's ID when the issues live there, so each column
  always names the repo in the column beside it.
- **One rule, in `src/projects/repo-id.ts`.** `compareRepo` says whether a
  kept ID matches GitHub's, or may be filled in once from GitHub's
  `created_at`. `isStoredRepo` applies it to every ID kept for a name, and
  fills in only when none differs. `requirePermission` calls it for the
  name asked, and with `takesName`, from `register_project` and a new
  issue repo, for the name GitHub gives too. The admin's listing calls it
  for both names. `isProjectRepo` calls it for one project's own ID, for
  the sync and for the policy crawler's weekly read, which asks GraphQL for
  `databaseId` and `createdAt`. The sync's answer for a different ID is
  the `replaced` reason from core's `delistedReason`, through the same
  `setDelisted` and pause as a deleted repo. The weekly read skips it as
  `left_for_sync`.
- **One project per ID.** The admin's listing looks up the project that
  keeps GitHub's ID for the repo, `projectWithRepoId`, and lists that
  project again under its own name, or refuses another name, so a renamed
  repo is never listed twice.
- **Written with the settings.** `createProject`, `takeOverListing`,
  `reopenRegistration`, `relistFromPolicy`, and `changeSettings` take the
  IDs their caller read. A save that keeps the issues in the same repo
  keeps its ID, and one that moves them without an ID leaves none, for the
  next read to fill in. `storedRepoIds` and `fillRepoId` in
  `src/db/projects.ts` read and fill them. The time a kept issue repo
  counts from is the first settings save after the last one that named
  another repo, found in `project_settings`.
- **The crawler.** The crawler stages GitHub's `databaseId` with a seed's
  facts. The find keeps it in `crawl_candidates.repo_id` so the admin
  queue can match requests after a rename. Approving the find still lists
  the repo with the IDs from the admin's read.
- **Refusals and lost tokens.** `asCaller` in `src/mcp/server.ts` runs every
  tool. It turns a `PermissionRefused` into the tool's refusal, and a GitHub
  `401` from any call into the end of the connection.
- **Schemas from core.** Each tool is registered with its description and
  its input and output schemas from `packages/core`. The MCP SDK checks the
  input against the schema before the tool runs, and reports each issue's
  message with its field. Core's object schemas set their own message only
  for a value of the wrong type, so an unknown field keeps zod's message,
  which names it.
- **Reading the files takes two GraphQL queries.** The first lists the
  root, `.github/`, and `docs/` of `HEAD`, the default branch, with each
  entry's size. The second reads the files the listing found, each by an
  `object(expression:)` alias. The paths go in as GraphQL variables, so a
  file's name never becomes part of the query. Paths in a repo compare with
  case, and the rules match these names without it, so the listing is
  matched in code. Labels come from the REST API, 100 to a page.
- **The label is read before it is made.** `createOurLabel` asks for the
  label by name and creates it only on a `404`, and a `422` on the create
  is read again. When it runs, and what it does on a refusal, is under
  [the goodfirsttoken label](how-it-works.md#registering-a-project).
- **Taking over a listing** is `takeOverListing` in `src/db/projects.ts`. In
  one batch it adds the new settings version, when the settings changed, and
  sets the project's source, policy, and who added it. For a rejected
  listing it also adds a status change and sets the status to `pending`. No
  other takeover writes a status column. Every statement checks that the row
  is still a policy listing at the version and status read, so the project
  the call hands back is the one stored, and the save retries like
  `changeSettings`. A new registration uses `createProject`,
  whose insert does nothing when the repo became a project meanwhile, so
  the tool reads again and takes over or refuses. A rejected registration
  registered again is `reopenRegistration`, which checks the row the same
  way, against the rejection read.
- **The do-not-list changes with the status.** A registration leaves the
  list alone, so the admin who decides it sees the request to be removed.
  An approval runs `leaveDoNotListWhenApproved` from
  `src/db/do-not-list.ts` through `setProjectStatusFrom`'s `alongside`, a
  delete that applies only when the row is a registered project that this
  admin approved at this time. So the list and the status change in one
  transaction, and an approval that lost its compare-and-set takes nothing
  off.
- **A pause or resume is a compare-and-set.** `setProjectStatusFrom` writes
  the new status only while the project's status, reason, who set it, and
  when are the ones read, the way `changeSettings` checks the settings
  version. On a mismatch it writes nothing, and `pause_project` reads the
  project again and decides again, up to five times. The admin's tools make
  every status change the same way. A change to the status and reason
  already there writes nothing when the same person set them, and is a
  change of its own when someone else did, so an admin's pause over a
  maintainer's names the admin. `setProjectStatus` writes whenever the
  status or reason differs, and only the tests use it now.
- **A request to be removed needs the one read.** `request_removal` asks
  `requirePermission` and nothing more of GitHub, since no rule of the
  repo's own counts, and saves the request with `askRemoval` in
  `src/db/removals.ts`. Its insert does nothing while a request for the
  repo waits, through the partial unique index `removal_requests_waiting`,
  so two requests at the same moment leave one, and the tool then reads the
  one that waits. A withdrawal is `closeRemoval`, whose update applies only
  to a waiting request, so a withdrawal and an admin's removal at the same
  moment close it once. Who withdrew a request is its `closed_by`, beside
  its `requested_by`. `lastRemovalBy` reads one person's last request for a
  repo, for `request_removal` and the settings page to tell them.
  `withdrawnByOthers` reads, for the queue, a repo's requests withdrawn by
  someone other than their asker since the latest one an admin closed as
  `removed`, in one query: the
  first five withdrawn, with both logins joined from `people`, and a count
  of the rest from `COUNT(*) OVER ()`. `removalReason` in core folds the
  reason, under One fold for untrusted text. A `451` from GitHub is a
  `PermissionRefused` in `requirePermission`, as a `404` is, so every
  maintainer's tool refuses a repo GitHub blocked with `not_maintainer`.
- **Resuming reads the status history,** newest first, for the change
  before the pause. The project's row holds only its current status. A
  status change keeps who made it and no role, so whether a pause was an
  admin's is worked out when the maintainer resumes, as
  [Managing a project](how-it-works.md#managing-a-project) says.
- **A delisting is read from the sync's mark alone.** `project_status`
  already reads the project's row in `issue_syncs` for when its issues were
  read, after any refresh, and hands it to `readDelisting` in
  `src/project/shown.ts`, which reads the do-not-list entries of the
  project's two repos and calls `delistingOf`, which is private to that
  file. `hasPage` reads the mark through `delistingOf` too, so
  `project_status` reports a delisting exactly when the mark takes the page
  away, and no second rule decides it. `readDelisting` and `hasPage` each
  check first that the project is approved or paused, and `delistingOf`
  reads the mark alone. `admin_pause_project` calls `readDelisting` the
  same way, once its status change lands. The answer's `delisted` is
  `delistingSchema` in `packages/core/src/tools/shared.ts`, and its line
  of text is `delistingText` beside it, so both tools say the same.
- **The repo and what GitHub showed come from the reason.**
  `issue_syncs.delisted` keeps the sync's reason, which the sync writes
  from `delistedReason` in `packages/core/src/issues.ts`, and
  `readDelistedReason` there reads the repo and what GitHub showed back
  from the same words, which live in that one table. So they need no
  column. They are null for a reason in other words, like the one
  `0006_delisting.sql` gave a pause that had none, and the mark still
  hides the page then, since the mark alone decides. The sync's next check
  writes the reason again.
- **When the sync delisted a project** is `issue_syncs.delisted_at`, from
  migration `0012_delisted_at.sql`. `repos_read_at` moves with every read,
  so it says only when the sync last checked the repos, which the answer
  gives as `checkedAt`. `setDelisted` sets `delisted_at` in the same
  statement as the mark: to the read's time when the mark goes from none to
  set, kept while it stays set, whatever its words, and cleared when it
  comes off. An `UPDATE` reads the row as it was, so the `CASE` sees the
  mark before the read. A mark set before 0012 has no time, which stays
  unknown until the mark comes off.
- **The count of tagged issues** is null while the project is delisted,
  since nothing cached from its repos shows. `project_status` still reads
  the cached copies, and counts them only when `readDelisting` finds no
  mark.
- **A refusal can name the delisting.** `project_status` catches the
  `PermissionRefused` of `not_maintainer`, reads the project and its mark,
  and when the mark names the code repo as private, gone, or blocked, adds
  the sync's reason to the refusal. Any other refusal goes on up as before.

### The donor's tools

The rules are in [how-it-works.md](how-it-works.md#the-donors-tools).

| File | What it does |
|---|---|
| `src/mcp/donor.ts` | `start_session`, `set_interests`, `suggest_issues`, `claim_issue`, `post_update`, `release_claim`, `my_work`, `check_pr`, which asks `PrChecker` in `src/sync/pr-checker.ts` for a read and offers a PR that ended, once, `follow_pr`, `sort_follow_ups`, `set_follow_through`, and `request_repo`. `listOpenPrsOf` in `src/db/prs.ts` gives the `openPrs` `start_session` and `my_work` list, with the head of each claim's newest checks and conflict follow-up in any state, by a subquery each, and `followModesOf` adds each one's mode from `src/db/follow-through.ts`. `followThroughFor` joins them with `listFollowFacts` from `src/db/follow-prs.ts` and gives them to `followThroughOf` in `packages/core` for `followThrough` |
| `src/mcp/submit.ts` | `submit_work`, `open_pr`, and `record_pr`, and the review queue that `my_work` lists, with cleared work's compare page link from `prToOpen`, which leaves the body out past `MAX_COMPARE_URL`. `clearedToOpen` reads the branch's head and keeps the donor's own PR apart from the others on the issue. `openPrAs` and `readyToOpen` serve `/me` too, under [/me](#me) |
| `src/issue/find.ts` | `followedCopy`, which project's copy a claim goes to, for the issue page and `claim_issue` |
| `src/donor/rules.ts` | The donor's own rules: blocked, the open-PR cap, the CLA, and the vouch file, for `suggest_issues` and `claim_issue` alike, and whether a claim's project still takes work, for `submit_work` and `open_pr` |
| `src/donor/github.ts` | What the tools read from GitHub with the donor's token: the donor's reader, a project's code repo, and an issue with its linked PRs |
| `src/donor/branches.ts` | `BranchReader`, the reads that check a pushed branch and its PR with the donor's token: the branch's head, the branch's repo and its fork parent, a comparison with its commits, a PR's head, and a PR's facts for `record_pr`. It has no write |
| `src/donor/work.ts` | The submitted work's rules as pure functions: workflow paths, the review reason, the branch name, the commit trailer check, the words of the PR, and whether a PR is the one a clearance allows |
| `src/donor/vouch.ts` | The vouch file's format |
| `src/donor/pick.ts` | Ranking against interests, and the random order with weight toward the top |

- **One rule for which issues take claims,** the SQL in
  `src/db/waiting.ts`, under The projects list and the project pages.
  `listWaitingIssues` in `src/db/projects.ts` lists the issues
  `suggest_issues` starts from with its `takesClaims`, and
  `slotsTaken` gives their slots taken. `claim_issue` gets each project's
  copy of an issue from `findIssue`, judged by `CLOSED_BECAUSE` there, and
  picks the one the issue page follows with `followedCopy`, so a claim goes
  to the project the page follows. `checkIssueOnGitHub` judges the labels
  an issue carries on GitHub now with `judgeLabels` in `src/db/issues.ts`,
  which runs `CARRIES_A_TAG` over them in D1. The do-not-list and the
  sync's mark come into it only through `ASKING_FOR_HELP`, the homepage's
  check. Its first half, `checkIssueFacts`, reads the issue's own facts,
  and `submit_work`, `open_pr`, and the review queue in `my_work` run it
  again, with the donor let through as the issue's assignee.
- **One place for the donor's rules.** `src/donor/rules.ts` checks the
  rules spec section 6 sets for the donor. `suggest_issues` and
  `claim_issue` both call it, and each returns a refusal or nothing.
- **The donor's token for every read.** `donorReader` wraps the donor's
  token in `GitHubReader`, the interface `ServiceGitHub` has in
  `src/sync/github.ts`, so `closingReferences` and `crossReferences`, the
  sync's reads of linked PRs in `src/sync/issues.ts`, run with it
  unchanged, with the sync's rule for which PRs count. It has no budget of
  its own to keep: a donor's calls count against the donor's own rate
  limit on GitHub, and a refusal, a `401` included, goes back as
  GitHub's error. A GraphQL answer that says the rate limit ran out is a
  refusal too.
- **One query for a project's repo.** `readRepoFacts` reads the head of
  the default branch, the donor's `viewerPermission`, and both places the
  vouch file can be, each by an `object(expression:)` alias, in one
  GraphQL query. The head is where the claim's work starts. `ADMIN` or
  `MAINTAIN` makes it own-project work, and `WRITE` or more counts as
  vouched for, under the vouch file's format below.
- **An issue on GitHub** is one REST read, `GET /repos/{owner}/{repo}/issues/{n}`,
  which gives its state, labels, assignees, and text, and says whether the
  number is a pull request. Then one GraphQL query for its closing
  references and the REST timeline for its mentions, as the sync reads
  them.
- **The vouch file's format** follows the
  [vouch README](https://github.com/mitchellh/vouch/blob/main/README.md),
  its parser, [`vouch/file.nu`](https://github.com/mitchellh/vouch/blob/main/vouch/file.nu),
  and its check, `check-user` in
  [`vouch/lib.nu`](https://github.com/mitchellh/vouch/blob/main/vouch/lib.nu),
  read on 2026-09-27, and
  [Ghostty's own file](https://github.com/ghostty-org/ghostty/blob/main/.github/VOUCHED.td),
  which sets out the same syntax in its header. vouch's command line looks
  for the file at `VOUCHED.td`, then `.github/VOUCHED.td`. Its GitHub
  checks, the ones that gate issues and PRs, read `.github/VOUCHED.td`
  unless told another path, in
  [`vouch/github.nu`](https://github.com/mitchellh/vouch/blob/main/vouch/github.nu).
  We read `.github/VOUCHED.td` first, then the root. Those checks also let
  a collaborator with admin or write access through before they read the
  file, and we count GitHub's `WRITE`, `MAINTAIN`, and `ADMIN` as vouched
  for too. We read the file first all the same, so a line that denounces a
  collaborator refuses them. vouch reads a line
  trimmed, takes a leading `-` as a denouncement, splits the handle from
  the details at the first space, lowers the handle, and splits a platform
  off at the first `:`. Its check takes the first line that names the
  person, and a line with no platform matches any platform. The files it
  writes name each person once. We split the handle at any white space,
  and a denouncing line counts over a vouching one, so a file that names
  someone both ways refuses them.
- **The CLA** is kept in `cla_confirmations`, one row per donor and project
  with the link confirmed, which a confirmation of a new link replaces. The
  project's settings keep the link, so a changed link no longer matches the
  row, and the donor is asked again.
- **The queue lives in the session,** as `donor_sessions.queue`, a JSON
  list. `claim_issue` changes it only through `editSessionQueue`, which
  reads the list, applies the change, and writes it with an update that
  lands only on the list it read, trying again up to five times, as the
  budget does. After a walk, the change takes out the pick claimed and the
  ones passed over, and a pick it stopped at stays first. So two calls in
  one session at the same moment each apply their change to the list the
  other left.
- **The budget holds under claims at the same moment.** `takeSessionIssue`
  reads the session, checks core's `budgetLeft`, and counts the issue with
  an update that lands only on the count it read, trying again up to five
  times. The count comes before the room's claim, and goes back with
  `returnSessionIssue` when no new claim is made. A call that dies in
  between leaves the count one high.
- **The random order is drawn as the walk goes.** `weightedOrder` is a
  generator. It keeps a window of the first 12 issues not drawn yet, draws
  one when the walk asks for the next, and lets the next issue down into
  the window. So a walk that stops after a few issues makes a draw for
  each of them alone, however many issues wait, and it can still walk past
  any number of issues it passes over. The walk stops at 3 suggestions, 8
  checks of issues on GitHub, or the end. It reads each project once, up
  to 20, and a project that keeps the donor out takes no checks.
  `suggestIssues` takes the random source as an argument, `Math.random`
  from the server, and the tests stub `Math.random` in the Worker's
  isolate, which they share. Calls at the same moment draw as their walks
  go, in whatever order their reads finish, so the test of spreading asks
  one call at a time.
- **Finding a claim's room.** `post_update` and `release_claim` take a claim
  ID, and the room is named for the issue, so they read the claim from the
  claims table first. The room saves a claim to D1 before its answer to
  `claim_issue` goes out, unless D1 refuses the save, so a claim the agent
  knows of is in the table.
- **Unfinished claims** come from the claims table, advanced to now with
  `nextClaimState`, and each is read again from its room's `snapshot`,
  which is the source of truth when D1 lags behind.
- **What a call costs.** `suggest_issues` makes six D1 reads: the
  session, the donor with their interests, their block, their claims,
  their open PRs by project, and one list of every waiting issue, plus, in
  a session with a time budget, one list of the claims on those issues.
  Then one GitHub GraphQL query for each project it reads, up to 20, and
  for each issue it checks, one REST read, one D1 read for its labels, one
  GraphQL query, and one timeline page or more, for 0 to 8 issues. Then
  one D1 read for the claims on the issues suggested, one for the blocks among their claimants,
  and one for each claimant. `claim_issue` makes the reads `findIssue`
  makes, a room `snapshot`, a few D1 reads for the session, the donor, the
  budget, the open PRs, the issue's labels, and the CLA, one GraphQL query
  for the repo, the issue's three or more GitHub reads, and the room's
  `claim`. The list of waiting issues reads every
  approved project's cached issues, through `projects_by_status` and the
  key of `tagged_issues`. Nothing caches any of it yet.
- **Follow-ups, PRs read in part, and ended PRs read D1 alone,** and call
  GitHub for nothing. `listWaitingFollowUps` in `src/db/follow-ups.ts` is
  one query that joins the donor's claims to their follow-ups, PRs,
  submissions, and projects, by `SHOWS` there: `ASKING_FOR_HELP` from
  `src/db/waiting.ts` and the donor's block, so a follow-up shows exactly
  when `submit_work` would take a fix. It takes them in turn from each
  claim with `ROW_NUMBER() OVER (PARTITION BY claim_id)`, counts them all
  with `COUNT(*) OVER ()`, and gives the ones it took oldest first.
  `listReadInPart` reads the counts the PR job kept on `prs` by the same
  `SHOWS`. It lists only follow-ups whose `state` is `open` or
  `waiting_donor`, by `LISTED`, and takes and gives those that wait for
  the donor first, ahead of the turns. `markFollowUpsShown` marks
  what a tool listed in one statement, once the tool's answer is made.
  Once the room records a submit to a claim with its PR open,
  `submit_work` settles as fixed what was shown by then with
  `answerFollowUps`, or with `answers`, only those IDs with
  `answerFollowUpsById`. Before it reads GitHub, `unknownFollowUps` checks
  that each ID in `answers` is the claim's. `sort_follow_ups` checks its
  IDs the same way, then sets them all in one `UPDATE ... FROM json_each
  ... RETURNING` with `sortFollowUps`, which leaves a follow-up settled as
  `fixed` or `superseded` as it is and gives the IDs it changed.
  `my_work` with a wake's ID gives the wake what it lists with
  `giveToWake`, one `INSERT ... ON CONFLICT DO UPDATE ... WHERE ...
  RETURNING`, which keeps the run's ID on each row. A row given before
  comes back only when its `run_id` is the caller's, so a run that calls
  `my_work` again gets its own follow-ups again, and two runs of one wake
  at once never both get one. A call with no run ID matches no row, since
  `NULL` equals nothing. A call with no run ID gets a new one,
  `run-` and a random UUID, so two runs of a wake that start in the same
  minute never share an ID. The server can't refuse an ID another run of
  the wake made up, since nothing tells two runs with one ID apart, so
  the skill takes its ID from `my_work`. The server keeps the run's
  follow-ups, so a skill
  that calls `my_work` twice in a run needs nothing of its own to carry
  them. Once the answer is
  made, `markFollowUpsShown` marks only what the wake's level lets it:
  none for `notify`, and only follow-ups on PRs that follow `go_ahead` for
  `full` and `session`, and `recordWakeRun` records the run, keeping the
  later of two times. `set_follow_through` makes its checks, then
  `saveFollowThrough` makes the whole change in one batch: the new wake
  first, saved only while the donor keeps fewer than 10, and each other
  statement only once the new wake is there, so a wake past the limit
  changes nothing. With `goOn`, one more statement in the batch sets the
  claim's open PR's `rounds` and `rounds_on_day` to 0, only on the
  donor's own claim, and leaves `bot_rounds` and `rounds_day`. `follow_pr` takes a lease with `takeLease`, one
  `UPDATE ... RETURNING` whose `WHERE` takes it only when no run holds it,
  the run holds it, or its time passed, so two runs at once never both
  hold it. `countRound` counts a round in one `UPDATE`, whose every `SET`
  reads the row before it, only while the caller's run holds a live
  lease: its `WHERE` matches `lease_run` to the run's ID. `submit_work`
  calls it once a submit with a `runId` lands on an open PR, after
  `answersBot` says whether the submit settles a bot's follow-up, and
  `sort_follow_ups` with a `runId` once it records a reply's link that
  wasn't recorded before, whatever the state. A call with no `runId`, or
  another run's, counts none. `follow_pr` with `give_back` and `noted`
  sets `waiting_told_at` or `review_asked_at` with `noteFollowThrough`,
  whether or not the run still held the lease, and `listFollowFacts` reads
  them for `tellDonorWaiting`. `listFollowFacts` reads each open PR's facts in one
  query, with a subquery each over `follow_ups`, by the filter
  `listOpenPrsOf` uses, and counts follow-ups only while the project asks
  for help, by `ASKING_FOR_HELP`. `listEndedToOffer` in
  `src/db/prs.ts` reads the donor's merged and closed PRs no session
  offered, by `SHOWN`, the rule for the merged PRs the site shows, and
  once `start_session`'s answer is made, `markEndedOffered` marks them in
  one `UPDATE` with `RETURNING` that takes only those no session marked
  yet. A PR another session marked between the two is left out of the
  answer, which is made again without it. `shareOnXUrl` in `packages/core`
  builds the link for a merged one, with the submission's agent.
  `foldUntrusted`, below, folds a reviewer's text, and `cutGraphemes`
  cuts it after, the rule the name an agent's client gives itself is cut
  by too.
- **One fold for untrusted text.** `foldLine` in `packages/core/src/characters.ts`
  is the fold, by `UNSAFE_CHARACTER` and `HIDDEN_CHARACTER` there. It is
  one pattern whose choices are each one character, so it takes time in
  proportion to the text's length. A run of millions of hidden characters
  can still overflow the pattern engine's stack, so every caller caps the
  text first. `foldUntrusted` is the fold with a cut, for text GitHub
  gives, whose own limits cap it: a reviewer's text and an issue's title.
  `untrustedLine` is the fold as a schema, for text a tool is given: an
  `abort` check refuses text longer than four times the limit before the
  fold runs, and the limit counts what the fold leaves. A posted update,
  a job name, a release reason, and a removal's reason use it. A removal's
  reason used to keep a run of plain spaces and other widths of space as
  they were. It folds them to one space now, like every other text.
  `feedEventSchema` and the claim's `releaseReason` check a stored job
  and reason the way they were checked before the fold, so an event or a
  claim stored earlier still reads. `keptRemovalReason` folds a stored
  request's reason each time it is read, for the queue, and doesn't
  refuse one that folds to nothing, like a reason of only ideographic
  spaces the fold before kept. `askRemoval` checks a new reason with
  `removalReason` before it saves one. `foldIssueTitle` in `issues.ts` folds
  a title to its limit. `taggedIssueSchema` runs it
  with `overwrite`, so `saveIssues` stores a folded title and every read
  through the schema, `toIssue` and `listWaitingIssues`, folds a title
  stored before. No migration clears old titles: SQL can't run the fold,
  and a cleared title would show nothing until a pass read the issue
  again, which can take several runs. `readIssue` in
  `src/donor/github.ts` folds the title GitHub gives the donor's token.
  The donor tools' answers take a title only through `issueTitle`, which
  refuses one that isn't folded, the way `followUpText` does. `readIssue`
  folds the issue's body with `foldUntrustedLines`, which drops the same hidden
  characters and keeps the lines, and `claim_issue`'s answer takes a body
  only through `issueBody`, which refuses one that isn't folded.
  `cutGraphemes` gives back text no longer than its cap in UTF-16 units
  without counting graphemes, since a text has at least as many units as
  graphemes, so cutting a title that fits costs next to nothing.
  Three other folds stay, for text that isn't untrusted words shown to
  an agent. `foldLines` in `primitives.ts`, behind `oneLine`, folds only
  tabs and line breaks in a submit's title and a model name, the donor's
  own text, which goes to GitHub as they wrote it. The stream formatter
  in `src/feed/format.ts` folds the characters that could break a line in
  every event it writes, events stored before the fold among them, so
  each is one line whatever it holds. `clientNameOf` in
  `src/mcp/connections.ts` folds the name an agent's client gives itself,
  which only people read, on the consent page and on `/me`.
- **A submit checks before it reads.** `workOn` in `src/mcp/submit.ts`
  reads the claim from the claims table, checks `work_claim`, the block,
  and the project with `projectClosedRefusal`, whose do-not-list check is
  `doNotListedProjects`, the one `claim_issue` uses, and asks the claim's
  room whether the claim can take the event now. Then a submit with
  `files` is refused with `skill_outdated`, before a `BranchReader` exists.
  Only then is a `BranchReader` made with the donor's token, so a refusal
  makes no call to GitHub.
- **No write for a donor's work.** `src/mcp/submit.ts` and
  `src/donor/branches.ts` make reads alone: REST `GET`s and GraphQL
  queries. The fork, the branch, the commits, and the PR are the donor's
  own tools' (docs/specs/agent-submits.md). `test/mcp/no-writes.test.ts`
  runs every donor tool path, `/me`'s Open PR, and the job that records
  cleared PRs against the GitHub fake, and fails on any call but a `GET`
  or a GraphQL query other than the donor's own. `test/mcp/submit.test.ts`
  checks the same after every test.
- **Files from older skills.** The input schema takes `files` as
  `z.array(z.unknown())`, and zod drops `onto` as a key it doesn't know,
  so an older skill's call reaches the tool and gets `skill_outdated`, with
  the update to make, in place of an input error.
- **Push access** is the repo's `viewerPermission` from `readRepoFacts`,
  the query a claim makes, which also gives the default branch's name for
  the PR. `claim_issue` gives it as `canPush`. A linked PR is read with
  `linkedPrs` in `src/donor/github.ts`, which `checkIssueOnGitHub` uses
  too: the sync's `closingReferences` and `crossReferences`, with the
  donor's token.
- **The branch's head** is read with `GET .../git/ref/heads/{branch}`. A
  409, as for a fork GitHub is still making, reads as no branch.
- **The comparisons.** `GET .../compare/{base}...{head}` in the branch's
  repo, with the start commit for the ancestor check, and with the head of
  the code repo's default branch that `readRepoFacts` read, which a fork's
  network has, for the branch's own change. A three-dot comparison runs
  from the merge base, so it counts the PR's own change.
  `submissions.diff_from` keeps that head for the review queue's diff.
  The workflow rule reads each file's `filename` and a rename's
  `previous_filename` from it. A fix after the PR opens adds a comparison
  with the last submit's head, for the trailer check, which leaves out a
  commit whose GitHub author is anyone but the donor, or no one.
- **What a submit costs.** About eight reads: the code repo, the issue,
  the branch's repo when it is a fork, the branch, a comparison with the
  start commit, one with the default branch, the issue's closing
  references and timeline, and one read of each PR on the issue, for the
  branch it comes from. A fix still reads the issue for its title, but
  skips the eligibility check and the search for linked PRs. It calls
  `BranchReader.pullHead` once for the claim's PR. That follows a renamed
  fork even if another repo took its old name. A fix also adds the
  comparison with the last submit. GitHub's comparison lists at most
  250 commits and 300 files, so a longer one sends the work to review.
  The fake lists every commit.
- **Clearing and recording.** `open_pr` reads the branch's head, and
  `clear` saves the clearance with `setClearance`. `record_pr` reads the PR
  with `BranchReader.pull`, checks it with `pullMismatch`, and records it
  in the room with `openPr`, then in `prs` with `addPr`, in `recordPull`,
  which `src/sync/cleared.ts` uses too. None of them asks the submission's
  source, so older work submitted with files clears and records on the
  branch the server made for it.

### The admin's tools and pages

The rules are in [how-it-works.md](how-it-works.md#the-admin-queue).

| File | What it does |
|---|---|
| `src/admin/actions.ts` | The admin's actions: the queue, deciding, listing from a policy or a maintainer's post, blocking, pausing, removing, and the crawler's seed list |
| `packages/core/src/maintainer-post.ts` | The evidence for a listing made from a maintainer's post on X: its input and stored schemas, the check that the policy links to the post, and the check against the action's clock that stamps the admin |
| `src/mcp/admin.ts` | The admin's MCP tools, each an action's answer as a tool result |
| `src/admin/page.ts` | What `/admin` reads, and the answer to its forms |
| `src/admin/data.ts` | `getAdminPage`, the server function the route's loader calls |
| `src/admin/paths.ts` | The page's path, with no imports, so pages can use it |
| `src/routes/admin.tsx` | The page, built from the components in `src/components/`, and the route's `POST` handler |
| `src/styles/admin-page.css` | The page's layout and its form fields |

- **One set of actions.** The MCP tools and the page's forms call the same
  functions in `src/admin/actions.ts`, with a `Caller`: the agent's grant,
  or the web session through `siteCaller` in `src/auth/session.ts`. Each
  action calls `requirePermission` before it reads or writes anything, and
  answers with the tool's output from core or a refusal.
- **Listed for admins only.** `buildServer` is async and asks
  `requirePermission` for `review_projects` on every request, and registers
  the admin tools only when it passes. A tool that isn't registered is one
  the SDK refuses to call.
- **Queue IDs.** A crawler find's ID is its candidate ID, and a request to
  be removed has its request's ID, `rem_` and 20 characters, which
  `admin_decide` knows by its prefix and reads with `getRemoval`, to refuse
  a waiting one with `invalid_input` and anything else as `not_found`. A
  registration's
  is `reg_` and the ID of its latest row in `project_status_changes`, which
  `listPendingProjects` reads with each pending project, so the queue needs
  no table of its own, and `getPendingProject` finds the project only while
  that change is still its latest. A pause's is `pause_` and the ID of the
  status change that paused it, read the same way by
  `listSelfPausedProjects` and `getSelfPausedProject`, for every project
  paused with `status_changed_by` null. A policy change's is its row's ID
  in `policy_changes`, with the prefix `pchg_`.
- **The repo's facts** for a registration or a request to be removed come
  from two REST calls with the admin's token, `GET /repos/{owner}/{repo}`
  and `GET /users/{owner}`, in `readStanding` in `src/projects/repo.ts`.
  Every item's on the page are read at once, so a look at the queue costs
  two GitHub calls for each registration and each request on the page, and
  none for anything else. Only a
  `404` for the repo gives `factsMissing: 'not_public'`. Any other failure,
  the owner's `404` included, gives `no_answer`, logged with `console.warn`, in
  `factsFromGitHub`. A `401` goes on up, so an agent's connection ends,
  and the page reads the queue again with no token and says to sign in
  again.
- **One builder for a page of the queue.** `queuePage` in
  `src/admin/actions.ts` builds the queue for `admin_queue` and `/admin`
  alike, from the kinds each asks for: `admin_queue` one kind or all, and
  `/admin` the kinds it shows. It reads what waits of each kind from D1,
  with no GitHub call, sorts it by the time each item started to wait, then
  repo, then ID, and builds only the first `ADMIN_QUEUE_PAGE` of them, from
  `packages/core`, after the place `after` names. Building an item is where
  it reads GitHub, so a look reads GitHub for the page alone. It counts
  each kind in all and after the page from the same lists, for the words
  of each section of `/admin`.
- **A page's place is where the last one ended.** `next` and `after` carry
  the last item's time, repo, and ID, joined with `~`, which none of them
  holds, as `queuePlaceText` and `readQueuePlace` in core write and read
  them. A count to skip would move when an admin decides an item on the
  page before, and skip as many items on the next. A place moves with
  nothing: an item decided leaves the queue behind it, and an item added
  starts to wait now, after every place a page gave. The input schema
  refuses any other `after`, and `/admin` checks its `after` with the same
  schema. The lists are read whole, by the indexes each kind's list already
  uses, so no migration was needed.
- **Every status change is a compare-and-set,** through
  `setProjectStatusFrom`, retried up to five times, as for the maintainer's
  pause. So a maintainer's pause or resume that lands at the same moment as
  an admin's never undoes it.
- **A pause's answer reads the sync's mark** through `readDelisting` in
  `src/project/shown.ts`, the way `project_status` does, after the status
  change: one read of `issue_syncs` and one or two of the do-not-list, each
  by key, at once. So an admin who resumes a project the sync delisted
  hears it stays delisted.
- **Editing a listing** is `relistFromPolicy` in `src/db/projects.ts`,
  which applies the settings sent over the listing's, with
  `updateProjectSettings`, and checks the listing's source and settings
  version in the same statements as its writes, the way `takeOverListing`
  does.
- **The do-not-list is checked in SQL.** A listing from a policy reads the
  list before it asks GitHub, and again before each write, and the writes
  check it too: `createProject`'s insert and `relistFromPolicy`'s
  statements carry `NOT EXISTS (SELECT 1 FROM do_not_list WHERE repo = ?1)`,
  so the check and the write are one step. A removal adds the entry on its
  own, before anything else, and its rejection runs `doNotListWhenRejected`
  in the same batch, through `setProjectStatusFrom`'s `alongside`, which
  adds the entry again only when that rejection landed. So an approval that
  took the repo off the list between them can't leave a removed project off
  it. The removal closes the repo's waiting request to be removed with
  `closeRemoval` last, once the rejection landed, so one that throws
  partway leaves the request in the queue.
- **So is a waiting request to be removed.** The same statements carry
  `NOT EXISTS (SELECT 1 FROM removal_requests WHERE repo = ?1 AND status = 'waiting')`,
  and the listing reads for a waiting request where it reads the list. The
  approval of a registration reads for one before its compare-and-set, with
  no check in the write, so a request that lands at that moment still waits
  in the queue for an admin.
- **Blocked donors** come from `listBlocks`, one query that joins
  `donor_blocks` to `people` for each login.
- **Forms, with no script.** The page's forms post to `/admin`, which the
  route answers with a `server.handlers.POST`, and TanStack Start leaves
  `GET` to the page. The handler checks `Origin` first, then the session
  and `review_projects`, and sends the admin back to `/admin` with `303`.
  Rejecting needs a reason, which the textarea's `required` asks for, and
  the approve button skips with `formnovalidate`. The handler checks it
  too, through the tool's input schema from core.
- **Notices in the address.** The page says what a form did with a notice
  in the address it sends the admin back to, beside an HMAC-SHA256 of it
  keyed with `AUTH_SECRET`, from `src/auth/notice.ts`, which `/me` uses
  too. The server function shows the notice only when
  the signature matches, so a link made elsewhere can't put words on the
  page. The notice's dismiss link is a router link, so it reads the page's
  data again through the server function.
- **The server function** runs `loadAdminPage`, which reads the session
  and checks the permission before anything else, and answers
  `signed_out` or `not_found` with no data. The route turns those into a
  redirect to `/sign-in` and a `404`. So calling the server function on its
  own, under `/_serverFn/`, gives a non-admin nothing, which an end-to-end
  test checks by replaying the page's own call as someone else.
- **The nav's admin link** comes from `getViewer`, which checks
  `review_projects` with no token and reads nothing more.
- **A sample admin in development.** `adminGithubIds` adds the GitHub
  fake's `@sample-admin` when `isDevelopment()` holds, the check the dev
  sign-in and the secret stand-ins use. So `pnpm dev` and the end-to-end
  tests have an admin, and `wrangler.jsonc` names none.

### /me

The rules are in [how-it-works.md](how-it-works.md#your-queue-on-me).

| File | What it does |
|---|---|
| `src/me/page.ts` | What `/me` reads, and the answer to its forms: Open PR, which clears the work to open as a PR, Release, the follow-through forms, Withdraw, and the interests |
| `src/me/claim-words.ts` | Claim labels and notes shared with `/me.md` |
| `src/me/follow.ts` | `readFollowThrough`: the person's open PRs, each with its state, follow-ups, and next check, their mode, and their wakes, each marked when it stopped |
| `src/me/follow-words.ts` | The words for modes, states, harnesses, levels, steps, and next checks that the page, its notices, and `/me.md` share, with no server imports, so the page can use them |
| `src/me/request-words.ts` | The words for a person's requests that the page and `/me.md` share: each status's name, the blocked donor's line, and the day a request was asked, with no server imports |
| `src/me/projects.ts` | `ownProjects`: the projects the person registered, newest first, each with its status, reason, who paused it, and its project page when it has one, from the database alone |
| `src/me/project-words.ts` | The words for a person's projects that the page and `/me.md` share: each status's name and the line for a rejected project, with no server imports |
| `src/me/refusals.ts` | The page's words for each refusal `open_pr` and `set_follow_through` list, in one place |
| `src/me/data.ts` | `getMePage`, the server function the route's loader calls |
| `src/me/paths.ts` | The page's path, with no imports, so pages can use it |
| `src/routes/me.tsx` | The page, built from the components in `src/components/`, and the route's `POST` handler. `ClearedPr` links cleared work to GitHub's form from the queue item's `toOpen` |
| `src/styles/account-page.css` | The page's layout and its form fields, beside `/sign-in`'s |
| `src/auth/notice.ts` | Signs the notice a form sends a person back to a page with, and checks it, for each page whose forms send the person back with one |
| `src/auth/notice-params.ts` | The notice and its signature as they ride in the address, with no imports, so pages can use them |
| `src/routes/maintainers.tsx` | `/maintainers`, which reads nothing, with its layout in `src/styles/maintainers-page.css` |
| `src/routes/maintainers_.add.tsx` | `/maintainers/add`, the proposal and save. `src/maintainers/page.ts` calls `registerProjectAs` with the site sign-in. `src/maintainers/SettingsForm.tsx` shows the settings and any field errors |
| `src/routes/$owner.$repo.settings.tsx` | `/<owner>/<repo>/settings`, a project's status, its settings form, and asking to be removed. `src/maintainers/project-settings.ts` calls `projectStatusAs` and `updateProjectAs` with the site sign-in. `src/maintainers/status-form.ts` answers the forms that name an action: Pause, Resume, and read issues now, with `pauseProjectAs` and `projectStatusAs`, and Ask to be removed and Withdraw, with `requestRemovalAs` in `src/maintainers/removal-form.ts`. `settingsPatch` in `src/maintainers/settings.ts` finds what the person changed |
| `src/maintainers/github.ts` | What both forms say when GitHub can't answer, and their `Origin` check |

- **One set of rules.** The review queue is `readyToOpen` in
  `src/mcp/submit.ts`, the one `my_work` lists. Open PR is `openPrAs` there,
  which the `open_pr` tool wraps as its answer, so the page and the tool
  check the same things in the same order, from `workOn` on. The interests
  form checks `set_interests`' input schema from core with `validate`, and
  saves with `setInterests` in `src/db/people.ts`, as the tool does. The
  description goes through `open_pr`'s input schema. The follow-through
  forms check `set_follow_through`'s input schema, and change through
  `setFollowThroughAs` in `src/mcp/donor.ts`, which the tool wraps as its
  answer, so its checks and `saveFollowThrough`'s one batch are the same
  for both.
- **Claims in progress.** `workingClaims` in `src/mcp/donor.ts` reads the
  person's unfinished claims for `my_work`, `/me`, and `/me.md`. Release
  validates against the `release_claim` input schema and calls
  `releaseClaimAs`, which checks ownership and releases the claim through
  its issue room for both the tool and the form.
- **Requests from the database alone.** `readRequests` in `src/me/page.ts`
  calls `liveRequests` in `src/requests/request.ts`, which reads
  `listLiveRequests` in `src/db/requests.ts`, newest first through
  `repo_requests_by_person`, and gives each the status `statusOf` works out
  for `request_repo`, from the stored GitHub ID. It asks GitHub nothing.
  Withdraw is `withdrawOwnRequest`, one `UPDATE` that matches the request's
  ID, its owner, and that it is live, so another person's request, or one
  withdrawn already, changes nothing.
- **Follow-through as the tools read it.** `readFollowThrough` in
  `src/me/follow.ts` reads `listOpenPrsOf`, `listFollowFacts`, the modes,
  `listWakes`, and `listStoppedWakes`, and runs core's `followThroughOf`
  with no wake, as for a session the donor is in, so each PR's state and
  next check are `start_session`'s. `listPrFollowUps` in
  `src/db/follow-ups.ts` gives each PR's follow-ups that wait for the donor
  and the latest three of the rest in one query, by `ROW_NUMBER()` over
  each claim. The latest submit's summary, from `getSubmissions`, is the
  last pushed round's summary. Good First Token keeps none for a round that
  only replied, so the latest follow-ups and their outcomes stand in for
  it. The PRs keep `followThroughOf`'s order within each place: stalled,
  then those with a question for the donor, then the rest.
- **The trigger forms.** A wake in Claude Code's cloud scheduled tasks,
  Grok Bot, or Cursor Automations, at `full` or `notify`, has a form to
  paste its trigger's URL and key, posted as `save_trigger`, and
  `remove_trigger` and `trigger_on` beside it. They aren't
  `set_follow_through`'s, since no tool takes the key: `triggerForm` in
  `src/me/page.ts` reads the wake with `getWake`, checks the URL with
  core's `checkTrigger` and the key with `triggerKeyOf`, seals the key
  with `sealTriggerKey`, and saves with `saveTrigger`, whose `UPDATE` also
  checks the wake is the person's, in that harness, at that level. The
  page and `/me.md` show only that a trigger is on, its host, and when it
  last fired, by `triggerText` in `src/me/follow-words.ts`, and no notice
  says the URL or the key back. Each wake's item has the ID
  `wake-<id>`, which the tools' `trigger.setUpAt` links to.
- **The site's token.** Both run as a `Caller` from `siteCaller` in
  `src/auth/session.ts`, whose token is the one from the person's sign-in
  on the site, decrypted only when a call asks GitHub something. The MCP
  tools run the same code with the agent's grant.
- **Refusals in the page's words.** `openPrRefusalText` in
  `src/me/refusals.ts` maps each code `open_pr` lists to words for the
  person, and the notice uses them for a `Refusal` and a
  `PermissionRefused` alike. A code `open_pr` doesn't list falls back to
  the tool's message. A test fails when a code `open_pr` lists has none.
  The tool's messages don't change.
- **A claim that isn't theirs** throws `PermissionRefused` from `ownClaim`,
  as it does for the tool, before a `BranchReader` exists, so nothing reads
  GitHub. The form's answer turns it into the page's notice, and a
  `GitHubError` that escapes `openPrAs` too, so a rate limit or a GitHub
  that doesn't answer gives a notice and no `500`.
- **The server function** runs `loadMePage`, which reads the session first
  and answers `signed_out` with nothing read. It reads the agents, the
  queue, the person, the follow-through, and the notice at once.
  `readFollow` catches a failure of the follow-through alone, as
  `readQueue` does for the queue. `readQueue` catches a failure
  of the queue alone, so a GitHub that doesn't answer leaves the agents and
  Disconnect on the page. A `401` there means GitHub no longer takes the
  site's token, and the page says to sign in again. Opening `/me` still
  ends the person's lapsed connections first, as the old
  `src/mcp/agents.ts`, which this replaced, did.
- **Forms, with no script.** The forms post to `/me`, which the route
  answers with a `server.handlers.POST`, and TanStack Start leaves `GET` to
  the page. `answerMeForm` checks `Origin` first, then the session, the way
  `/auth/agents/disconnect` does, and sends the person back to `/me` with
  `303`. The description field is `required`, and the server treats one
  sent blank as none.
- **Notices in the address.** `src/auth/notice.ts` holds what `/admin` did
  alone before: an HMAC-SHA256 of the notice keyed with `AUTH_SECRET`,
  checked in constant time. Each page signs for a purpose of its own,
  `admin-notice` and `me-notice:<GitHub ID>`, so a notice shows only on the
  page, and for `/me` only to the person, it was made for. A project's
  settings page adds the repo, as `settings-notice:<GitHub ID>:<repo>`. The
  notice's dismiss link is a router link, so it reads the page's data again
  through the server function.
- **Numbers from core.** The review window on `/me`, and each default and
  range on `/maintainers`, render from core's exports, `REVIEW_WINDOW_MS`,
  `defaultDisclosure`, and the `DEFAULT_`, `MIN_`, and `MAX_` settings
  constants the settings schema uses, so the pages can't drift from the
  rules.
- **No migration.** The page reads and writes what the tools already do.

### The views for MCP Apps hosts

The rules are in [how-it-works.md](how-it-works.md#views-in-mcp-apps-hosts).

| File | What it does |
|---|---|
| `src/mcp/apps.ts` | Which tools have a view, each view's resource and `_meta.ui`, its page, and `registerViews`, which `buildServer` calls |
| `src/mcp/views/main.ts` | The views' one script: it picks the view from `<body data-view>`, waits for the answer, and draws it |
| `src/mcp/views/bridge.ts` | The view's side of the extension: JSON-RPC over `postMessage` with the host |
| `src/mcp/views/cards.ts`, `live.ts`, `review.ts` | The issue cards, the live feed, and the review queue, whose cleared work links GitHub's form for its PR |
| `src/mcp/views/parts.ts`, `dom.ts` | The pieces the three share, and the one function that makes elements |
| `src/mcp/views/view.css` | The card, and the dark colors |
| `scripts/mcp-views.ts` | The Vite plugin that builds the script and styles for the Worker |
| `scripts/apps-host-proxy.ts` | `pnpm apps:host`, which lets the reference host reach `pnpm dev`, under [Trying the views in basic-host](#trying-the-views-in-basic-host) |
| `src/feed/follow.ts` | Following a feed's socket from a browser, for pages and views alike |

- **Built against the extension's stable spec of 2026-01-26,**
  [`specification/2026-01-26/apps.mdx`](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx)
  in modelcontextprotocol/ext-apps, read with its SDK,
  `@modelcontextprotocol/ext-apps` 2.0.3, on 2026-09-29. A view speaks
  protocol version `2026-01-26`.
- **The SDK and the MCP SDK.** The extension's server helpers,
  `registerAppTool` and `registerAppResource`, take
  `@modelcontextprotocol/server` 2.x as a peer, which 2.4.0 is, and only add
  the MIME type and `_meta` through `McpServer`'s own `registerTool` and
  `registerResource`. `apps.ts` does the same with 2.4.0's API, so the Worker
  takes no new dependency. The SDK's `App`, the view's side, brings zod and
  the MCP SDK's protocol with it, 418 KB bundled. A view needs a handful of
  messages, `ui/initialize`, the tool's input and answer, `tools/call`,
  `ui/open-link`, `ui/message`, `ui/update-model-context`, and its size, so
  `bridge.ts` speaks them itself, in the shapes the SDK's schemas check, as
  the spec allows. The reference host from the same repo, `basic-host` at
  2.0.3, which uses the SDK's `AppBridge`, runs the views against
  `pnpm dev`: a Pick claims, the card follows the issue live, and Open PR
  opens a PR on the GitHub fake. The steps are under
  [Trying the views in basic-host](#trying-the-views-in-basic-host).
- **Every agent gets the views, by choice.** The spec says a server should
  register views only for a client that declares `io.modelcontextprotocol/ui`
  among its capabilities. The server could check. A request in the
  2026-07-28 protocol carries the client's capabilities. A 2025-era client,
  which the MCP client SDK is unless told otherwise, declares them only in
  `initialize`, a request of its own. `createMcpHandler` builds a new server
  for each request, so the server would keep them with the agent's
  connection, to read at each `tools/list`. It does neither, since the
  reference host, `basic-host` 2.0.3, declares no capability for the
  extension, and a check would hide the views from it. So what a host
  without MCP Apps sees is kept small: a
  `_meta` on three tools, which the spec makes safe to ignore, a `resources`
  capability, and a `resources/list` without the views, which is empty
  today. `registerViews` takes every `ui://` URI out of the SDK's own list,
  as the spec allows for resources only a view uses, so a resource another
  part of the server registers still lists. It wraps the SDK's handler
  through `_getRequestHandler`, the SDK's protected accessor. When a new SDK
  gives it no handler to wrap, it logs a line and leaves the list as the
  SDK answers it, views and all, so every other request still works. A
  host reads each view by the URI its tool names. Every answer is the same
  for every host.
- **One page per view, built with the Worker.** `import view from
  './views/main.ts?mcp-view'` gives the Worker a script and styles as
  strings. `scripts/mcp-views.ts` answers that import with a Vite build of
  its own: the entry and what it imports, as one minified script, and the
  styles it imports, which are the design system's `tokens.css`, `base.css`,
  and `components.css`, and `view.css`. Vite puts a file the styles name,
  like a font, into them as a `data:` URL, so the plugin checks what it
  built. The build fails when the styles name a file with `url()` or pull
  in a stylesheet with `@import`, since a view loads nothing, or when the
  script and styles pass `MAX_VIEW_BYTES`, 64 KB. `vite.config.ts` and
  `vitest.config.ts` both load the plugin, so `pnpm dev`, the build, and the
  tests serve the same pages. `viewHtml` puts the two in one HTML page per
  view, which differ only in `<body data-view>`. Each is about 36 KB, and
  the Worker builds none at request time.
- **The views reuse the site's code where it runs without zod:**
  `followFeed` for the socket, which `useLiveFeed` wraps for pages,
  `toWallLine` from the homepage, and the tools' text helpers from
  `@goodfirsttoken/core/text`, a subpath of the core package with no import
  that runs. Every other import from core is a type. So a view checks a
  socket's message by the fields it shows, where a page checks it with
  `feedEventSchema`. The room checked each event before it stored it.
- **The socket's origin comes from the request.** A view's socket runs to
  the live page the tool's answer names, and `viewMeta` declares the same
  origin, `siteOrigin(request)` as `ws:` or `wss:`: the primary domain from
  the deployment's settings, or the request's own origin in development.
  No config names it. The socket is public and reads no cookie, so a view's
  frame may open it from whatever origin the host gives it.
- **Text stays text.** `h` in `dom.ts` adds every string as a text node,
  refuses an attribute that starts with `on`, and no view sets
  `innerHTML`. A link is a button that asks the host to open the page with
  `ui/open-link`, since a sandboxed frame can't open one, so no URL from an
  answer lands in an attribute. `webLink` in `dom.ts` takes an `https` URL,
  or an `http` one on this machine, as in development, and a live page's
  socket follows the same rule. Any other address shows as text. When the
  host won't open a page, its address shows beside the link, to copy.
- **Only the host talks to a view.** `bridge.ts` takes a message only from
  `window.parent`, the window that framed the view. Another frame on the
  page can't answer a view's call or set its theme.
- **The agent hears of a view's action.** A Pick sends `ui/message`, which a
  host adds to the conversation as the donor's, so the agent takes the
  claim up, and asks the donor for special instructions first, as after a
  pick in the terminal. Open PR sends `ui/update-model-context`, which the
  agent reads at its next turn. Each update takes the place of the one
  before it, so each names every PR the queue opened so far. A host can
  refuse a request with an error, or with a result that says `isError`,
  and a view takes both as a refusal.
- **The first answer only.** A host sends the input and answer of the call
  it framed the view for, and may send those of the view's own tool calls
  after them. `main.ts` draws the first ones, and each button shows its own
  call's answer. A change of the host's context holds only what changed, so
  `main.ts` merges each into what it has, and the theme stays until a
  change names another. When the host takes the view down with
  `ui/resource-teardown`, or the view draws again, it closes its sockets.
  When the host won't start it, the view says so.
- **The host's policy.** A view's script and styles are inline, which the
  spec's default policy allows with `'unsafe-inline'`. It asks for no
  permission, no frame, and no resource domain.

#### Trying the views in basic-host

The reference host from the extension's repo shows the views against
`pnpm dev`, by hand. It isn't a dependency of this repo. It connects to an
MCP server with no sign-in, so `pnpm apps:host` signs a sample person's
agent in to the site, as a harness does, and serves the site's `/mcp` on
`http://localhost:3001/mcp`, the address `basic-host` connects to unless
told otherwise, with that agent's token and the CORS headers a browser
needs. Anything that reaches its port acts as that person, so it takes
only a site on this machine, listens on this machine alone, passes on only
`/mcp`, always to that site, and answers only pages on this machine. It
listens before the agent signs in, so a port that is taken stops it before
a new agent shows among the person's connected agents. A sign-in that takes
over 30 seconds stops it too, with a message, since a site that never
answers would leave it waiting with nothing said.
`apps-host-proxy.test.mjs` runs `proxyServer`, the proxy's server built
from the site, the token, and the address, between a stand-in for the site
and a sink that no request may reach, and runs the script itself on a port
that is taken and against a site that never answers.

1. Clone the extension's repo at 2.0.3, `git clone --branch v2.0.3 --depth 1
   https://github.com/modelcontextprotocol/ext-apps`, and copy
   `examples/basic-host` out of it, since inside the repo it builds against
   the repo's own packages.
2. In the copy, `npm install`, then build its two pages with
   `INPUT=index.html npx vite build` and `INPUT=sandbox.html npx vite build`.
   Its own `npm run build` needs tools from the repo's root.
3. Start it with `node serve.ts`. It serves the host on port 8080, and the
   sandbox its frames load on port 8081.
4. In this repo, run `pnpm dev`, then `pnpm seed`, then `pnpm apps:host`,
   which signs in as `@lena`. `--login` names another sample person,
   `--port` another port, `--site` another local site, and `--timeout` how
   many seconds the sign-in may take. For another port, start `basic-host`
   with `SERVERS='["http://localhost:<port>/mcp"]'`.
5. Open `http://localhost:8080`. Pick a tool, fill its input as JSON, and
   press Call Tool: `start_session`, `set_interests` with a sample project,
   `suggest_issues` with the session for the issue cards, and Pick one.
   `post_update` sends a line the card shows live. `claim_issue` shows the
   live feed, `submit_work` with a branch pushed to the GitHub fake and
   then `my_work` show the review queue, and Open PR clears the work and
   links GitHub's form for its PR. The sun and moon button at the
   bottom switches the host between light and dark.

### The design system

- **Components are React components in `src/components/`,** one file per
  component, which any route imports. `/design` (`src/routes/design.tsx`)
  shows every one of them with sample data from `src/design/samples.ts`,
  which the end-to-end tests read too. It replaced the prototype's
  design-system page.
- **Styles are plain CSS in `src/styles/`.** `tokens.css` holds the tokens
  from the YAML in `brand/design.md` as CSS variables. `app.css` bundles it
  with the fonts, the base styles, and every component's styles, and the
  root route links it on every page. CSS for one page, like
  `design-page.css`, is linked from that route's `head`.
- **The launch video links these stylesheets too.** How it draws the site's
  pages with them is in [video/README.md](../video/README.md).
- **So do the views MCP Apps hosts show,** inline, under
  [The views for MCP Apps hosts](#the-views-for-mcp-apps-hosts). They build
  their elements with the components' class names in plain script, since
  React would be most of each page. Their dark colors, in `view.css`, are the
  prompt box's code tokens, and mixes of them, so the design system keeps one
  palette in `tokens.css`.
- **Class names are BEM-style:** a block like `wall-line`, its parts like
  `wall-line__time`, and its variants like `chip--live`. State lives in
  attributes, like `aria-pressed`, `aria-current`, and the token field's
  `data-level`. The layout and text helpers in `base.css`, like `wrap`,
  `stack`, and `mono`, are single words.
- **The fonts are self-hosted.** `src/fonts/` holds the Geist and Geist Mono
  variable fonts from the `geist` npm package, version 1.7.2, under the SIL
  Open Font License in `src/fonts/OFL.txt`. Vite gives each file a content
  hash, [the static host](#the-static-host) serves it, and the root route
  preloads both.
- **Widths come from containers.** The nav is a container and folds on its
  own width, so the same component works at the top of a page and inside a
  narrower frame. `body` is a container too, and the gutter switches on its
  width. A media query would count the scrollbar, so with a classic
  scrollbar the nav could fold at a different width than the gutter
  switches.

### packages/core

- **Zod 4 for every schema,** with the TypeScript types inferred from them.
  The MCP TypeScript SDK's 1.x line takes zod 3.25 or 4, and its 2.x packages
  and Cloudflare's `agents` package need zod 4, so the MCP server can register
  these schemas as they are.
- **One module per concern.** `primitives.ts` holds the small shapes the
  rest are built from: GitHub logins and numeric IDs, repos, issues, labels,
  and PRs, and our IDs, times, and links. `projects.ts` holds projects, their
  settings, and each saved version of the settings, `claims.ts` the claim
  state machine and the stored claim, `prs.ts` a claim's PR and the link to
  share it, `issues.ts` a cached tagged issue, `people.ts` people, their
  interests, and blocks, `sessions.ts` donor sessions and budgets,
  `characters.ts` the characters that could break a line or change what a
  terminal shows, and the ones a reader can't see, `follow-ups.ts` what
  reviewers wrote on a donor's PR and how it is folded, `follow-through.ts`
  the donor's modes and wakes, and `followThroughOf` and `nextCheck`, which
  say when each PR is due, its next check, its round limits, and when it
  is stalled, from facts and a time the caller passes, so its tests run
  on a fake clock, `removals.ts`
  maintainers' requests to be removed, `crawl.ts` crawl candidates and
  the do-not-list, `feed.ts` feed events, `refusals.ts` the refusal codes,
  `secrets.ts` the check that replaces keys and tokens in posted text, and
  `validation.ts` the check that names the field in every problem.
- **Each MCP tool is a spec** in `src/tools/`, one file each for donors,
  maintainers, and admins: who sees it, a description for agents, input and
  output schemas, and a function that renders the output as text. Each
  maintainer's and admin's tool, and the donor's `submit_work` and
  `open_pr`, also lists, in `refusals`, every refusal code an agent can get
  from it. The skills are checked against those lists, under
  [Skills and plugins](#skills-and-plugins). The donor's other tools can
  add theirs when their skills name them.
  `src/tools/index.ts` lists them all, and its `toolResult` and
  `toolRefusal` build MCP results without depending on the MCP SDK.
- **`@goodfirsttoken/core/text` is the tools' text helpers alone,**
  `src/tools/text.ts`, which imports nothing that runs. The views MCP Apps
  hosts show use it, so their script carries no zod.
- **The claim state machine never reads the clock.** Its caller passes the
  time in, in the unit Durable Object alarms use, so an alarm can drive it
  and a test can set any time. The units are in
  [how-it-works.md](how-it-works.md#claims).
- **Limits live in one place.** [how-it-works.md](how-it-works.md#limits)
  lists every cap the schemas enforce, with who set it.

## Skills and plugins

`scripts/skills.mjs` builds every skill from its one source file.
`pnpm skills:build` writes a preview in `.skill-preview/`. Contributor CI
builds the pending sources. A release PR writes the installable copies.

| Source | Becomes |
|---|---|
| `skill-src/<name>.md` with `plugin: goodfirsttoken` | `skills/goodfirsttoken-<name>/SKILL.md`, and `plugins/goodfirsttoken/skills/<name>/SKILL.md` |
| `skill-src/<name>.md` with `plugin: goodfirsttoken-admin` | `plugins/goodfirsttoken-admin/skills/<name>/SKILL.md` only |
| `skill-src/shared/<part>.md` | Nothing of its own. Its text goes into each skill that includes it |
| `skill-src/plugins.json` | Each plugin's `.claude-plugin/plugin.json`, and `.claude-plugin/marketplace.json` |

- **A source file** starts with frontmatter that sets `description` and
  `plugin`, one top-level key per line. Other keys, like `argument-hint`,
  are copied into both copies as written. The build sets `name`, and
  `{{MCP_URL}}` in the body becomes the MCP server's URL.
- **A shared part** in `skill-src/shared/` holds text several skills
  carry, so it has one source: the steps to add the MCP server in Codex,
  OpenCode, Cursor, Grok Bot, and any other harness, which every skill
  shows, the Claude Code step that installs the `goodfirsttoken` plugin,
  which every skill but admin shows, and the donor's rules, steps, and
  refusals, which give, work, and review share, and follow takes the
  rules and the steps to check open PRs. A line of its own,
  `{{include <part>}}`, in a skill's body becomes the part's text, before
  `{{MCP_URL}}` is filled in. A part can't include another. A missing part,
  a name that isn't a part's, or an include inside other text fails the
  build, and the error says which. Each copy holds the whole text, so an
  agent reads one file. When a shared part changes, the release PR bumps
  each plugin that includes it.
- **The release PR commits the copies** because installers read them from
  GitHub. `skills/`, `.claude-plugin/`, and each plugin's `skills/` and
  `.claude-plugin/` folders hold only what the build writes, and the build
  removes anything else there.
- **The MCP server URL is set once,** as `PRODUCTION_MCP_URL` in
  `scripts/skills.mjs`. The plugin's server config is
  `${GOODFIRSTTOKEN_MCP_URL:-<that URL>}`, which Claude Code expands when it
  starts the server, so setting the variable points an installed plugin at
  another server. Building with the variable set writes copies for that
  server, such as `http://localhost:5173/mcp` for `pnpm dev`.
  Release validation always builds with the production URL.
- **Versions.** The release workflow compares a production build at the
  published versions with the files on main. For each plugin it also checks
  changes to its MCP tools since the commit that last published its
  manifest. The release PR updates `skill-src/plugins.json` and rebuilds
  every installer from those versions. The server reads the donor version
  from that same file. See [Releasing plugins](../CONTRIBUTING.md#releasing-plugins)
  for the maintainer steps.
- **In CI** contributor PRs build their sources and leave the published files
  intact. The release PR checks its outputs and version increases against
  the base of the proposed merge.
- **The admin plugin** lists `goodfirsttoken` as a dependency and has no MCP
  server of its own. Installing it installs the donor plugin too, so an admin
  connects to the server once.

### What the skills name

A skill tells an agent which tools to call and what to do with each
refusal, so a skill and the server can drift apart. Two checks hold them
together.

- **`apps/web/test/mcp/skills.test.ts`** reads each skill as the plugins
  carry it, built with its shared parts in place, which `vitest.config.ts`
  builds in memory from `skill-src/` and passes in as `TEST_SKILLS`.
  The test connects the agent of the person the skill is for, a sample
  donor for give, work, review, and follow, a maintainer with no admin role for
  maintain, and the sample admin for admin, and lists that
  agent's tools from the server with their schemas. The tools a skill calls
  are the ones of its own audience, from their specs in `packages/core`.
  - The skill's `## Connect` section tells an agent how to add the server in
    its own harness, in that harness's words. There only a snake_case name
    alone in backticks is checked, and it has to be a tool the reader is
    served.
  - In the rest, sentence by sentence, every snake_case name has to be a
    tool the reader is served, a value in the schemas of the tools the
    skill names, like `too_soon`, or a refusal on the `refusals` list of a
    tool the skill calls, or of a tool named in the same sentence, as when
    the admin skill says what a maintainer gets.
  - Every word in backticks on its own, and every key in a JSON object in
    backticks, has to be a field or value in those schemas, like `prMode`.
    JSON's literals and `goodfirsttoken`, our label and plugin, are the
    only other words allowed. In a sentence that names tools, as in
    "`admin_block_donor` with `login`", each has to be a field, value, or
    refusal of one of those tools. A value after a field, as in
    "`prMode` `reviewed`", has to be one that field takes, when the field
    takes a fixed set: an enum, or true or false. A value after a free
    field, like `id`, isn't checked.
  - The `## Refusals` section has one entry, a list item that starts with
    the code in backticks and a colon, for each refusal on the lists of the
    tools the skill calls, and no other.
  - Each line of a code block is a call, `tool {json}`, to a tool the skill
    calls, whose input schema from `packages/core` takes the JSON. The
    Refusals entries and the code blocks are the only places the audience
    limits what a skill calls. Prose that tells an agent to call another
    tool its reader is served, like `start_session`, passes.
  - Each sentence the skill quotes in backticks, one that starts with a
    capital and ends with a full stop, like `Listed from its AI policy.`,
    has to be one of the strings in the code that writes the MCP tools'
    answers, or part of one. `vitest.config.ts` reads every string, and
    each fixed part of every template, in `packages/core/src/tools/`,
    `packages/core/src/projects.ts`, `src/projects/`,
    `src/auth/permissions.ts`, `src/mcp/server.ts`, `maintainer.ts`,
    `admin.ts`, and `donor.ts`, and `src/admin/actions.ts`, and passes them
    in as `TEST_ANSWER_TEXT`. Comments and the admin pages' text aren't
    read. Those files also hold strings no answer shows, like internal
    errors and logs, so a quote of one of them passes too. Answer text
    from other files isn't read, like the sync's pause reasons that
    `project_status` repeats, so a skill can't quote it yet. Server text
    built from parts at run time, like `Tool admin_queue not found`, isn't
    checked. At least one sentence
    across the skills has to be checked, so the test can't pass on none.
  - The skill calls every tool of its audience, and each tool it calls has
    a `refusals` list. The follow skill calls the tools a run calls
    instead: `my_work`, `follow_pr`, `check_pr`, `post_update`,
    `submit_work`, `sort_follow_ups`, and `set_follow_through`. Its
    Refusals section answers for those alone, since the Rules it shares
    name others it never calls.
  - In the follow skill alone, a few names in GitHub's and the
    harnesses' own terms, which no schema has, may appear: the
    `public_repo` scope, the `requested_reviewers` endpoint, and the
    Claude Code desktop app's scheduled tasks tools.
  - give, work, review, and follow each carry the donor's contract in their
    `## Rules` section, each rule in its own words, so a skill that drops
    the shared rules, or a rule dropped from them, fails.
- **Every tool call in the MCP tests** goes through `mcpClient` in
  `test/mcp/helpers.ts`, which fails the test when a tool refuses with a
  code its `refusals` list leaves out. Every code on the lists has a test
  that gets it through `mcpClient`, so a list can't fall behind the server,
  but one. `not_found` from `set_interests` needs a caller with no record,
  and a signed-in agent always has one, so its test calls the tool's
  handler and checks the list. A refusal the server never gives an agent,
  like `not_admin` from an admin's tool, which it serves only to admins,
  stays off the lists.

### Following the skills' steps

`pnpm skills:run` runs `apps/web/scripts/skill-run.ts` against a site in
development, `pnpm dev` unless `--site` names another. It follows the steps
of the maintain, admin, and give skills with the MCP client SDK as each
person's agent. No model runs, so it spends no tokens.

- The GitHub fake's `sample-maintainer` registers
  `sample-owner/sample-parser`, a sample repo no sample work touches, and
  confirms the proposed settings as they are. `sample-admin` finds the registration with `admin_queue`,
  checks it carries those settings, and approves it with `admin_decide`.
  Then `project_status` has to say it is approved.
- Each person approves their agent over plain HTTP, the way a browser would:
  the site's page to approve the agent, then the GitHub fake's sign-in page.
  The run's requests carry a `cf-connecting-ip` of its own, so its sign-ins
  don't count toward anyone else's limit.
- A repo can be registered once. When an earlier run on the same database
  left the project, the admin's agent first removes it with
  `admin_remove_project`, and the run registers it again, as a rejected
  registration.
- Then `runDonorSkills` follows the give skill as the sample donor `ines`,
  on `sample-owner/sample-app#311`, the one sample issue no other
  end-to-end test claims. The sample work leaves one of its three slots
  open, and its project opens agent PRs by itself. The donor's agent starts
  a session with a budget of one issue, saves interests on the first run,
  asks `suggest_issues` until the issue comes up, with the ones shown in
  `exclude`, and claims it. It posts three lines: the second comes a moment
  after the first, so the server asks it to wait, and it waits the seconds
  the answer gives and folds that line into the third. It commits two
  files on the claim's branch with the project's trailer and pushes it to
  ines's fork. The GitHub fake takes no `git push`, so the push goes
  through the fake's API, `POST .../forks`, `POST .../git/refs` at the
  start commit, and `createCommitOnBranch`, with a token of ines's own
  from no OAuth app, which `POST /_fake/token` gives, as her own git
  holds. It submits the branch, and since the project opens agent PRs by
  itself, the answer has to clear the work and give `toOpen`. It opens the
  PR as `toOpen.command` would, with `POST /repos/{repo}/pulls` and the
  same token, and records it with `record_pr`. Then the claim has to be
  `pr_opened`, and `my_work` has to list no work to open. An
  unfinished claim on the issue from a run that stopped early is taken up
  again, and a branch it pushed is built on.
- The issue takes that claim until a PR opens on it, and only the PR job,
  which runs on a schedule, would hear of a PR closed on the fake. So the
  donor's steps run once on one local database, after `pnpm seed`. To run
  them again, stop `pnpm dev`, empty its local data with
  `pnpm --filter @goodfirsttoken/web exec node scripts/migrate-local.mjs --fresh`,
  start `pnpm dev`, and run `pnpm seed`. A run that finds the issue taken
  stops with these steps.
- `e2e/skills.spec.ts` runs the same steps, the donor's in a test of its
  own, against the end-to-end tests' preview, the Worker and the GitHub fake as servers of their own, as in
  `pnpm dev`. So CI runs them on every pull request, and a person can run
  them against `pnpm dev` and read each call and its answer. Outside CI,
  Playwright reuses a GitHub fake that is already running. When that fake
  still holds the PR an earlier run opened on the issue, the donor's test
  resets it to the sample data first. It resets it only then, since a
  reset also drops what tests running beside it made there.
- Runs of real harnesses stay by hand, since they spend real tokens. To
  run the give skill in Claude Code against `pnpm dev`, on fresh local
  data as above:
  1. Get an access token for the sample donor `ines` with `agentToken`
     from `skill-run.ts`, which signs an agent in the way the run does:
     `node --input-type=module -e "import { agentToken, runAddress } from './apps/web/scripts/skill-run.ts'; console.log(await agentToken('http://localhost:5173', runAddress(), 'ines', 'Claude Code'))"`.
  2. Write an MCP config outside the repo, with one server,
     `goodfirsttoken`, of `type` `http`, at `http://localhost:5173/mcp`,
     with the header `Authorization: Bearer <token>`.
  3. From an empty folder outside the repo, run `claude -p` with the
     prompt, `--plugin-dir plugins/goodfirsttoken` from the repo,
     `--mcp-config` and `--strict-mcp-config` with that file, `--tools`
     `Skill,Read,Write,Edit,Glob,Grep,Bash`, `--allowedTools` for the
     server's tools, those tools, and `git clone`, `--max-turns 40`, and
     `--output-format stream-json --verbose` to keep the transcript.
  4. The prompt gives the donor's answers up front, since a headless run
     can't ask: the budget, their interests, the pick,
     `sample-owner/sample-app#311`, yes to any CLA, and no special
     instructions. Then it says to follow `/goodfirsttoken:give` for one
     issue, through the claim, the updates, the submit, and the review
     queue. The GitHub fake serves no Git, so the clone fails, and the
     prompt says to write the change from the issue's text then.

### What the installers read

- **`npx skills add`** reads `skills/`. We checked version 1.7.0 of the
  `skills` package. It also reads `.claude-plugin/marketplace.json` and
  scans each listed plugin's `skills/` folder, so with nothing more it would
  also offer the plugin copies, the admin skill among them. The plugin
  copies carry `metadata.internal: true`, which it skips by default. So by
  default it installs only `skills/`. Run from a local checkout, it lists
  and installs exactly the four `goodfirsttoken-*` skills. This answers
  [open question 2](specs/v1.md#open-questions).
- **Two ways around that default** install a plugin copy: naming it with
  `--skill`, like `--skill admin` or `--skill give`, and setting
  `INSTALL_INTERNAL_SKILLS=1`. The admin skill holds nothing secret. The
  server lists the admin tools only to admins, and checks that the caller
  is an admin on every admin tool call.
- **Claude Code** reads `.claude-plugin/marketplace.json` and each plugin's
  `.claude-plugin/plugin.json`, and loads each plugin's `skills/` folder.
  It ignores `metadata` in a skill. A plugin from a marketplace added as a
  local folder loads from that folder at each session start. Everyone else
  gets a cached copy, which Claude Code replaces only when the version
  changed. That happens the next time the person updates the plugin or the
  marketplace, or automatically if they turned on auto-update for it.
  Auto-update is off by default for a marketplace added from GitHub, like
  this one.

### The token hook

`skill-src/assets/goodfirsttoken/hooks/` holds the source for the hook
published in `plugins/goodfirsttoken/hooks/`. The rules are under
[Skills and plugins](how-it-works.md#skills-and-plugins).

| File | What it does |
|---|---|
| `hooks.json` | Claude Code's plugin hook config, loaded from its standard place. A `PreToolUse` hook, matched to the plugin's `submit_work`, `mcp__plugin_goodfirsttoken_goodfirsttoken__submit_work`, and to the same tool from a server added alone as `goodfirsttoken`. It runs `node "${CLAUDE_PLUGIN_ROOT}/hooks/token-estimate.mjs"` with a 30-second timeout |
| `token-estimate.mjs` | Reads the call on stdin, streams the transcript at `transcript_path` line by line, and prints `hookSpecificOutput.updatedInput`: the call's input with `tokenEstimate` set. It prints no `permissionDecision`, so the donor's permission settings for the tool still apply |

- **Why a `PreToolUse` hook.** Claude Code gives a hook `transcript_path`,
  and no token counts, and a plugin can't read usage in any other way. Only
  `PreToolUse` can change a tool's input, with `updatedInput`, which
  replaces the whole input. So the hook sends the input back whole.
- **What the transcript holds.** Claude Code writes the session as JSON
  lines. An assistant message streamed in parts is written once per part,
  each line with the same `message.id` and the same `usage`, so the hook
  keeps one count per ID. A tool result carries `tool_use_id` and
  `is_error`, which a refusal from the server sets. Claude Code's docs say
  the transcript is written asynchronously and may lag. In a live run, the
  message that called `submit_work` wasn't in it yet when the hook ran, so
  its tokens weren't counted: 198,254 counted, against 232,715 with it.
- **Failing quietly.** Any error, a bad line of input, no count, or a sum
  too large to be a safe integer prints nothing and exits 0. The server
  would refuse a submit with such a sum. A hook that prints nothing
  changes nothing, so the submit goes on. Claude Code treats a hook that can't start at all, as
  with no `node`, as a non-blocking error, and the call goes on too.
- **The test** is `scripts/token-estimate.test.mjs`, which runs the hook
  as a process against `scripts/fixtures/sample-transcript.jsonl`, and
  against short transcripts it writes, all made up, with known sums.

### Open questions 1, 3, and 4: the harnesses

What building `/start.md` and the hook showed about
[open questions 1, 3, and 4](specs/v1.md#open-questions). Only question 3
was tried in a live harness from this repo.

- **1. A restart in Codex and OpenCode.** Codex's MCP docs add a server with
  `codex mcp add <name> --url <url>` and sign in with
  `codex mcp login <name>`. The same page says the ChatGPT desktop app,
  which shares Codex's MCP config, needs a restart before a new server
  works, and says nothing about a running CLI session. OpenCode's
  docs set a server in `opencode.json` under `mcp`, with `type` `remote`,
  and start OAuth on a `401`, with dynamic client registration, or with
  `opencode mcp auth <name>`. They don't say whether a running session reads
  a changed config. Cursor's docs read `~/.cursor/mcp.json` and a project's
  `.cursor/mcp.json`, and don't say either. So every skill and `/start.md`
  say to start a new session when the tools don't show, which costs one
  restart at most.
- **3. The hook filling the estimate.** Yes, by Claude Code's hook docs: a
  `PreToolUse` hook's `updatedInput` replaces a tool's input before it
  runs, and hook input carries `transcript_path` and `tool_use_id`. The
  transcript's assistant lines carry the API's `usage`. So the plugin fills
  `tokenEstimate`, as [The token hook](#the-token-hook) says. A live run in
  Claude Code 2.1.284 confirmed it: `updatedInput` with no
  `permissionDecision` changed the call's input, and the local database
  stored the number. That run matched the tool's name from a server added
  alone, `mcp__goodfirsttoken__submit_work`. The plugin's own name,
  `mcp__plugin_goodfirsttoken_goodfirsttoken__submit_work`, is checked
  against the docs only.
- **4. Grok Bot.** Grok's connector docs add a custom MCP server on
  grok.com, from Connectors, New Connector, Custom, with the server's URL,
  and "complete any required authentication." They don't cover Grok Bot,
  dynamic registration, or installing a skill from a repo's URL. The steps
  in `skill-src/shared/connect.md`, a card to add the server and a card to
  authorize, come from use, and say Grok's docs don't describe them. Good
  First Token's server needs no client ID, since it registers clients
  dynamically. Whether Grok Bot completes the flow stays open until someone
  tries it.

### The follow skill in each harness

`skill-src/follow.md` sets a wake up in each harness the spec's table
names, under Harnesses in
[Follow each PR to its end](specs/follow-through.md). The spec marks
what each product's docs don't say as "Check", and asks the builder to try
each one in the harness. None of them was tried in the product yet. The
skill tries each one when it sets a wake up, uses the lower level until
it works, and tells the donor.

| Harness | What wasn't tried | Until it is |
|---|---|---|
| Claude Code desktop app | How a scheduled task's run meets a permission prompt, and the push notification tool from a scheduled task | `notify` when a first run can't get its permissions. The run's session in the app carries the status |
| Claude Code in a terminal | Nothing the skill relies on. `/loop` is Claude Code's own | `session` |
| Claude Code cloud scheduled tasks | Good First Token's server as a claude.ai connector in a run, and a call of its API trigger | `notify`, its highest. With no trigger, its hourly schedule |
| Codex in the ChatGPT desktop app | Good First Token's server in a scheduled task, and how a run there meets a permission prompt | `notify` |
| Grok Bot | The GitHub CLI signed in as the donor on the Bot's computer, how a routine meets an approval card, which channel its notice comes on, and its webhook's URL | `notify`. With no trigger, its schedule |
| Cursor Automations | A donor token in Cursor's secrets as `GH_TOKEN`, how a run meets a permission prompt, and its webhook's URL | `notify`. With no trigger, its schedule |
| ChatGPT on the web and phone | Good First Token's server in a scheduled task | `session` |
| Grok's Automations | Good First Token's server in an automation | `session` |

- **The Claude Code desktop app's tools.** The skill names the app's
  scheduled tasks tools, `create_scheduled_task`, `list_scheduled_tasks`,
  and `delete_scheduled_task`, from their own descriptions in a desktop
  session. Those say a task runs while the app is open, runs on the next
  launch when the app was closed at its time, takes a cron expression in
  local time, and saves in the session's permission mode when that is
  Auto or Bypass. A run of one wasn't tried.
- **How a skill is started.** `/goodfirsttoken:follow` is the plugin's
  form in Claude Code, as for the other skills. `$goodfirsttoken-follow`
  in Codex and `/goodfirsttoken-follow` elsewhere are the standalone
  skill's name in each harness's form, from the spec, and weren't tried
  in a scheduled run.
- **GitHub.** Whether GitHub lets the author of a PR from a fork ask a
  maintainer to review again, and how a workflow run that waits for a
  maintainer's approval shows, weren't tried. The skill asks, and says
  the changes are in when GitHub refuses. It takes a run that ran no step
  and says it waits for approval as one that needs no fix. A `checks`
  follow-up it sorts that way is known by its head, so a failure on the
  same head after the approval brings no new follow-up.
- **Cost.** The spec asks for the tokens a run that ends at step 1 and a
  typical round spend. Neither was measured, so the skill says what a run
  calls and gives no number.
- **Trying a "Check".** The skill saves the wake at the harness's level,
  then starts one run where the harness lets the donor, and reads what it
  said. When a step failed, it removes the wake, saves it again at the
  lower level, and puts the new ID in the harness's wake. When no run can
  start then, the donor's next session does this after the first run.
  Each run also checks itself: one with no tools ends and says so, and
  one whose GitHub CLI isn't the donor only reports.
- **Run IDs.** A run makes its ID from its wake's ID and the time, so two
  wakes that start in the same minute never share a lease.
- **The trigger.** Step 5 of Setting the wake up. The patterns are
  `TRIGGER_HARNESSES` in `packages/core/src/triggers.ts`, HTTPS only, one
  host and one path each, and none was tried in the product.
  - Claude Code's cloud scheduled tasks:
    `https://api.anthropic.com/v1/claude_code/routines/trig_<id>/fire`,
    from the API reference for firing a routine. The key is the routine's
    token, sent as `Authorization: Bearer`, with
    `anthropic-version: 2023-06-01`, which the endpoint takes like any
    later version. The body is `{"text": "Wake ID: <id>"}`, free text the
    run gets beside its saved prompt. Its docs give `401` for a key that
    doesn't match, `403` for an account with no access, `404` for a
    routine that is gone, `400` for one paused, which counts as a failed
    call, and `429` past 30 fires an hour for a routine or 100 for an
    account. A `401` and a `403` both turn the trigger off as `key`, and
    `/me` says to check the trigger and make a new key, which covers
    either.
  - Grok Bot and Cursor Automations:
    `https://api2.cursor.sh/automations/webhook/<id>`. Their docs say to
    copy the URL the app shows, with a key sent as
    `Authorization: Bearer`, and give no pattern. This one comes from
    people's reports of using Cursor Automations. Grok Bot's pattern is
    the same host and path, and that is plausible but unconfirmed: its
    routines docs are on cursor.com, at cursor.com/help/grok-bot/routines,
    and refer to the Cursor account that owns the Bot, but no one has seen
    a Grok Bot routine's webhook URL. When it is wrong, `/me` refuses the
    URL, as below.
    The body is `{"wakeId": "<id>"}`. Grok Bot's docs say a run gets the
    JSON body with its instruction, and Cursor's say nothing. Neither
    lists the answers for a wrong key or a trigger that is gone, so the
    call takes `401`, `403`, `404`, and `410` as those, as for Claude
    Code. Grok Bot's routines run at most 200 times an hour each.
  - When a pattern is wrong, `/me` refuses the URL the donor pastes, and
    the wake runs on its schedule alone. The skill tells the donor so.

## Bindings

`apps/web/wrangler.jsonc` is the config for local development. It declares
every binding and variable the Worker reads, under local names. Staging and
production are not in the repo. The deploy writes their config from the
GitHub environment, as [Deploys](#deploys) describes.
`GH_API_URL` and `GH_WEB_URL` hold the GitHub fake's URLs locally. A deploy
that leaves their settings empty gives them empty strings, and
`src/github.ts` then calls GitHub itself. `ANTHROPIC_API_URL` holds the
Anthropic fake's URL locally the same way, and `src/anthropic.ts` calls the
Anthropic API itself when it is empty.

| Binding | Kind | Used from |
|---|---|---|
| `ENVIRONMENT` | Variable: `development`, `staging`, or `production` | Now, by `/healthz` |
| `PRIMARY_DOMAIN`, `REDIRECT_DOMAINS` | Variables: the site's domain, and domains that redirect to it | Now, by `src/redirect.ts` |
| `OAUTH_CLIENT_ID` | Variable: the GitHub OAuth app's client ID. The GitHub fake's app locally | Now, by `src/auth/` |
| `ADMIN_GITHUB_IDS` | Variable: admins' numeric GitHub IDs, separated by commas | Now, by `src/auth/permissions.ts` |
| `GH_API_URL` | Variable: GitHub's REST and GraphQL API. The GitHub fake locally. Empty means `https://api.github.com` | Now, by `src/github.ts` |
| `GH_WEB_URL` | Variable: github.com itself, for OAuth sign-in. The GitHub fake locally. Empty means `https://github.com` | Now, by `src/auth/` |
| `ANTHROPIC_API_URL` | Variable: the Anthropic API. The Anthropic fake locally. Empty means `https://api.anthropic.com` | The policy reader, through `src/anthropic.ts`: `src/crawl/model.ts` and `src/crawl/batches.ts` |
| `MODEL_DAILY_BUDGET_USD` | Variable: the most the model may spend in a UTC day, in US dollars. Empty means 0 | The policy reader, through `src/anthropic.ts`: `src/crawl/model.ts` and `src/crawl/batches.ts` |
| `ANTHROPIC_API_KEY` | Optional secret, which a deploy puts when the environment has it. With it, the model reads every policy, and without it, nothing does. Declared in `src/optional-secrets.d.ts`, since `wrangler types` knows only `secrets.required`. Locally, the fake's stand-in | The policy reader, through `src/anthropic.ts`: `src/crawl/model.ts` and `src/crawl/batches.ts` |
| `DB` | D1 | Now, by `src/db/`, Better Auth, `src/mcp/connections.ts`, the issue room, the feeds, the text streams, the scheduled jobs, and the crawler |
| `SIGN_IN_LIMITER` | Rate limiter: 20 requests a minute for each client address. Its namespace ID is a placeholder locally, which a deploy replaces | Now, by `src/auth/rate-limit.ts` |
| `MCP_LIMITER` | Rate limiter: 120 requests to `/mcp` a minute for each person. Its namespace ID is a placeholder locally, which a deploy replaces | Now, by `src/mcp/server.ts` |
| `TOKEN_LIMITER` | Rate limiter: 600 requests to `/oauth/token` a minute for each client address. Its namespace ID is a placeholder locally, which a deploy replaces | Now, by `src/auth/rate-limit.ts` |
| `STREAM_LIMITER` | Rate limiter: 300 opens of a live text stream or a page's live socket a minute for each client address. Its namespace ID is a placeholder locally, which a deploy replaces | Now, by `src/feed/streams.ts`, through `src/auth/rate-limit.ts` |
| `ISSUE_ROOM` | Durable Object namespace of `IssueRoom`, one per issue | Now, by the issue's text stream and page, the scheduled jobs, and the donor's tools |
| `FEED` | Durable Object namespace of `Feed`: the homepage's, one per project, and one per person | Now, by the feed queue's consumer and the text streams |
| `PR_CHECKER` | Durable Object namespace of `PrChecker`, one for the whole site, which holds the global limits on the reads `check_pr` asks for | Now, by `check_pr` in `src/mcp/donor.ts` |
| `OAUTH_KV` | KV: the OAuth library's clients, grants, token hashes, and sign-ins in progress | Now, by `@cloudflare/workers-oauth-provider`, through `src/mcp/` |
| `FEED_QUEUE` | Queue producer. The Worker also consumes the queue, with `feed-dlq` as its dead-letter queue | Now, by the issue room and `src/feed/queue.ts` |
| `CRAWL_QUEUE` | Queue producer. The Worker also consumes the queue, one batch at a time, with `crawl-dlq` as its dead-letter queue | Now, by the crawler's cron job in `src/crawl/producer.ts` and `src/crawl/queue.ts` |

The cron triggers are in `wrangler.jsonc` too, under `triggers`, and
[The sync](#the-sync) lists them, the crawler's included. The static host's R2 bucket is not a
binding, since the Worker never reads it.
[The static host](#the-static-host) covers it.

A Durable Object class gets its storage from an entry under `migrations` in
`wrangler.jsonc`. `IssueRoom`, at tag `v1`, `Feed`, at `v2`, and
`PrChecker`, at `v3`, are under `new_sqlite_classes`, so their storage is
SQLite. A migration that has run
on a deploy never changes, and a new class is a new entry with the next
tag. Class and binding names are code, so
they are in the file. Cloudflare keeps each class's objects under the
Worker's name, so no setting names them.

## Database

D1, bound as `DB`, holds the structured records that search and the
leaderboard read: people, projects with their settings and status changes,
the tagged-issue cache, claims, their submitted work, PRs, donor sessions,
blocks, the do-not-list, requests to be removed, crawl candidates, the
crawler's seed list, and its weekly reads of listed projects
with the policy changes they found. GitHub is the source of truth for
issues and PRs, and the issue room is for claims, so those tables are
caches and mirrors. None of these tables holds a GitHub token. The rules
these records follow are in [how-it-works.md](how-it-works.md#people),
under People through Crawl candidates.

It also holds Better Auth's four tables for signing in, described under
[Better Auth's tables](#better-auths-tables). The one GitHub token they store,
in `account`, is encrypted. And it holds `connected_agents`, the agents each
person connected to the MCP server, described under
[The MCP server](#the-mcp-server). Each row keeps its agent's GitHub token,
encrypted the same way.

| Table | One row per | Key |
|---|---|---|
| `connected_agents` | Agent a person connected: the client it registered as and the name it gave itself, its GitHub token, encrypted, when it connected, when it last called a tool, and its grant with when it last got tokens from it | `id` |

Migration `0003_connected_agents.sql` makes it. `src/mcp/connections.ts`
reads and writes it, with no core schema, like Better Auth's tables. A row
goes when its agent is disconnected, or its grant ends. Its person must be
in `people`.

| Table | One row per | Key |
|---|---|---|
| `people` | Person who has signed in: login, interests, when they joined, and when GitHub last showed their login | `github_id` |
| `projects` | Project: its current status, reason, and who set it and when, how it got in, with the policy quote, link, and tier for a policy listing, who added it and when, where its issues live, GitHub's IDs for its code repo and issue repo, and its current settings version | `repo` |
| `project_settings` | Save of a project's settings: the whole settings, who saved them, and when | `repo`, `version` |
| `project_status_changes` | Change of a project's status: the status, the reason, who made it, and when | `id` |
| `tagged_issues` | Project's copy of an open tagged issue, as the last sync read it: title, labels, linked open PR with the ways the sync found it, and sync time | `project`, `issue_repo`, `number` |
| `issue_syncs` | Project the sync has started on: when its pass in progress started, when its last whole pass finished, when a maintainer last refreshed it, until when a run holds it, its code repo's main language and description, why GitHub delists it, if it does, and since when, and when the sync last read its repos | `project` |
| `claims` | Claim, mirrored from its issue room: issue, project, claimant, login when they claimed, agent, own-project flag, start commit, token estimate, state, times, release reason, PR, and the room's revision | `id` |
| `prs` | PR opened for a claim: repo, number, link, state, when it opened, merged, and closed, when a session told its donor it ended, what the reads of its reviews and its conversation covered and when the last one saved was made, whether its issue waits to be read again, and when that read last failed, and for follow-through, when a run last checked it, the run that holds its lease and until when, what that run's round did, and its rounds in all, on the UTC day of the last one, and that answered bots, when the newest read of its head was made, and when a run told the donor it waited 14 days and asked a maintainer to review again | `claim_id` |
| `follow_ups` | What the PR job read on a claim's open PR that a donor's agent answers: a maintainer's or a review bot's review, comment on a line, or comment in the conversation, or the PR's failed checks or conflict. Its kind, GitHub's ID for it, or the SHAs for checks and a conflict, the author and whether a maintainer or a bot, the text folded and cut, the file, the link, when it was written and read, when a tool showed it and when it settled, its state and outcome, the agent's question for the donor, and the link of the agent's reply | `claim_id`, `comment_id` |
| `repo_pushers` | Login whose review on a PR in a repo showed push access when the PR job read it, and when it last did. A comment in the conversation counts as a maintainer's by it, for 90 days | `repo`, `login` |
| `follow_modes` | The follow-through mode a donor chose for all their PRs, `go_ahead` or `ask_first`, and when. A donor with no row follows `go_ahead` | `github_id` |
| `pr_follow_modes` | The mode a donor chose for one claim's PR, `go_ahead`, `ask_first`, or `off`, and when | `claim_id` |
| `wakes` | What starts a donor's follow-through runs: its harness, its level, how often it runs, when it was saved, and when a run last called `my_work` with its ID. Its trigger, when it has one: the URL, the key sealed with `AUTH_SECRET`, whether it is on and why it turned off, when it was saved, last called, and last fired, its failed calls in a row, until when a `429` holds it, and its calls on its last call's UTC day | `id` |
| `wake_follow_ups` | The follow-ups `my_work` gave each wake as `newForWake`, when, and to which run | `wake_id`, `claim_id`, `comment_id` |
| `trigger_follow_ups` | The follow-ups each wake's trigger was called for, and when, so each brings one call | `wake_id`, `claim_id`, `comment_id` |
| `submissions` | Claim's submitted work: how it reached the branch, `files` or `branch`, `open_pr`'s clearance of pushed work, the repo and branch it is on, the latest submit's commit, paths, title, summary, notes on what was checked, agent, model, lines added and removed, why it waits for the donor, and when | `claim_id` |
| `donor_sessions` | Donor session: harness, budget, start time, last active time, issues claimed, and the queue of picks | `id` |
| `donor_blocks` | Blocked donor: reason, admin, and time | `github_id` |
| `cla_confirmations` | Donor's confirmation that they signed a project's CLA: the link, and when | `github_id`, `project` |
| `do_not_list` | Repo whose maintainers asked to be removed: note, admin, and time | `repo` |
| `crawl_candidates` | Crawler find: repo facts, policy, suggested settings and tags, the line behind each suggestion, the sentences in its docs that name AI, the docs hash, who made it, the model reader or, before it, the crawler's rules, with the rules' tier for a find the model made while the rules still read, status, when and why it is held out of the queue, and the admin's decision | `id` |
| `crawl_seeds` | Repo an admin added, its handling history, and optional validated discovery evidence with its verifier | `repo` |
| `requested_reads` | Repo donors requested that the crawler read: the name it queued it under, when, and whether it queued it or left it out, and why | `repo_id` |
| `removal_requests` | Maintainer's request to have a repo removed: the reason, who asked and when, whether it waits, and the admin who removed the repo and when | `id` |
| `repo_requests` | Donor's request for a repo they want to work on: GitHub's ID for the repo, the name GitHub gave when they asked, who asked and when, and when they withdrew it. It stores no status, which is worked out from `projects` when read | `id` |
| `policy_reads` | Listed project the crawler reads each week: when its cron job last queued it, the crawler's rules' last fingerprint of its docs and whether they read a ban, from before the model read policies, why the crawler last paused it, and for the model reader, the docs hash, reader version, and fingerprint of its last reading that counted, whether it read a ban, how many weekly reads in a row gave no verdict, and whether it was read in shadow or while the model decided | `project` |
| `policy_changes` | Listing whose policy the crawler reads differently now: the facts it read, the policy the docs give now or none, the lines behind their settings, the sentences that name AI, the docs hash, who sent it and why, with the rules' tier for a change the model sent while the rules still read, the link the listing had when its welcome moved to another file, status, when and why it is held out of the queue, and the admin's decision | `id` |
| `model_readings` | Repo the model policy reader read: the docs hash and reader version of its last reading, the reading as the admin queue shows it, with the label check's tags and suggested tags once back, the model's output as JSON, which a later label check reads its statements from, its outcome fingerprint, and when | `repo` |
| `model_pending` | Reading waiting to be sent or collected: the repo, a seed or a weekly read, its share of the budget, the docs hash, an empty `rules_tier` that nothing reads, the commit, branch, facts, vouch file, and labels with their descriptions, and while in a batch, the batch and what it reserved on which day. After a seed's reading that would make a find, it waits on the label check, with the model's policy reading. After a weekly read's move into a ban, it waits on the second reading, with the first | `id` |
| `model_staged_files` | File a pending reading reads, in the crawler's order | `reading_id`, `position` |
| `model_batches` | Batch the reader sent and hasn't collected | `id` |
| `model_spend` | What the model spent and reserved, on a UTC day, for a share of the budget | `day`, `share` |
| `model_reader_state` | Fact the reader keeps between runs, like when it may call the API again | `key` |
| `register_label_checks` | The tags `register_project`'s label check gave, by a hash of the reader version, the repo, and its label names and descriptions | `key` |
| `register_label_uses` | Each label check `register_project` made, by UTC day, caller, and repo, for its limits | `id` |

Each module in `apps/web/src/db/` owns one table, and `projects.ts` owns the
three project tables. Its functions take the database first, so the Worker
passes `env.DB` and a test passes its own. Every function checks what it
writes with the core schema before the write, and checks every row it reads
with the same schema, so a bad value never reaches the database and a bad
row never reaches the caller. Either throws a `TypeError` that names the
field. `changeSettings` is the one exception. A maintainer can fix settings
that break the rules, so it returns the problems for the caller to show.

### Storage choices

- **Times are INTEGER milliseconds since the epoch.** The claim state
  machine and Durable Object alarms use that unit, so the issue room can
  mirror a claim without converting it. Integers compare and sort as they
  are, which a week's range on the leaderboard needs, and SQLite has no time
  type. ISO 8601 stays the form on the wire, in tool results and feed events.
- **Lists and small objects are JSON text:** settings, interests, labels,
  budgets, suggested settings, suggested tags, and a find's source lines. A PR is three columns,
  repo, number, and link, so it can be found by number. So is a policy.
- **Every repo and login column uses `COLLATE NOCASE`,** which gives the
  case rules in how-it-works.md. An index on such a column compares the same
  way.
- **Tables are STRICT,** so SQLite refuses a value of the wrong type.
- **No CHECK constraints.** The rules live in the core schemas, which every
  read and write goes through. SQLite can only change a CHECK by rebuilding
  the table, so a rule kept there would turn each rule change into a rebuild.
- **Foreign keys** tie every row that names a person to `people`, settings,
  status changes, and cached issues to their project, and a PR to its claim.
  D1 enforces them. A claim's project has none, so a claim's history can
  outlive a listing.
- **IDs** for sessions, candidates, and requests to be removed are made in
  `src/db/`: a prefix and 20 URL-safe characters, the base64url form of 15 random bytes, like
  `s_2x8Qm0vT4kLp9aZr1yWc`. The issue room makes claim IDs.
- **`claims.login` is the login when the claim was made.** The current login
  is in `people`, found by GitHub ID. A page should show that one, because a
  renamed login can later belong to someone else.
- **`tagged_issues` has no assignee.** An issue with an assignee isn't
  eligible, and the sync leaves it out, so no cached issue has one. The
  server checks GitHub again before it suggests or claims an issue, which
  catches an assignee added since the last sync.
- **`tagged_issues.linked_pr_found_by`** came with migration
  `0004_issue_sync.sql`, which also makes `issue_syncs`. It is a JSON list,
  null with no linked PR.
- **Migration `0005_donor_tools.sql`** adds `donor_sessions.queue`, a JSON
  list that starts empty, `issue_syncs.language`, and `cla_confirmations`.
  A confirmation's project has no foreign key, like a claim's, so it
  outlives a listing.
- **Migration `0006_delisting.sql`** adds `issue_syncs.delisted`, the
  reason GitHub delists the project or null, and
  `issue_syncs.repos_read_at`. Before it, a pause that named no one was the
  sync's delisting and hid the page, so the migration marks each project
  paused that way with its pause's reason. The sync's next read of its
  repos keeps the mark or takes it off.
- **Migration `0007_submissions.sql`** makes `submissions`, one row per
  claim, which each submit writes over, with a foreign key to the claim.
  `base` was the commit the files were read against, the start commit or a
  head named with `onto`, and is the start commit for a pushed branch.
  `diff_from` is the default branch's head at the
  latest submit, which the lines and the diff run from. `paths` is a JSON
  list. The lines added and
  removed are null when GitHub didn't say. The review reason is null for
  work whose PR was to open by itself. `my_work` reads the rows of a
  donor's claims awaiting review by key.
- **The crawler's tables** came with migration `0008_crawl.sql`: the seed
  list in `crawl_seeds`, owned by `src/db/seeds.ts`, the index
  `crawl_candidates_by_repo`, and `crawl_candidates.sources`, JSON text
  that a find stored before it reads as an empty list, and
  `crawl_candidates.ai_sentences` and `more_ai_sentences`, the sentences
  that name AI with their paragraphs, which a find stored before has none
  of. A kept paragraph stored without `cutBefore` or `cutAfter` reads as
  uncut. A seed's `handled_at` and `outcome` are null until the cron
  job handles it, and set together. Seeding a repo again sets both back to
  null. `crawlerSkips` in `src/db/candidates.ts` asks the do-not-list, the
  projects, and the crawl candidates about any number of repos in one
  query.
- **Migration `0009_removal_requests.sql`** makes `removal_requests`. A
  closed request stays, so the table keeps who asked for each removal. A
  request's repo has no foreign key, since a repo that isn't a project can
  be asked for.
- **Migration `0010_follow_ups.sql`** makes `follow_ups`, with a foreign
  key to the claim, and adds to `prs` `offered_at`, `reviews`,
  `reviews_read`, `comments_left_out`, `reread_due`, and
  `reread_failed_at`, with the index `prs_reread_due`.
  `src/db/follow-ups.ts` owns the table, and `src/db/prs.ts` the columns.
  A follow-up's key is its claim and GitHub's node ID for the review or
  comment, so the PR job inserts what it read on a PR in one statement,
  from a JSON array, with `ON CONFLICT DO NOTHING`, and a follow-up read
  again keeps its first text and its times. A PR with nothing to keep
  costs no query. `setReviewsRead` adds what a read covered to what the
  reads before it covered, for a batch of 50 PRs in one `UPDATE ... FROM
  json_each`, whose `SET` reads each row as it was, so the last read's
  count of reviews says which are new. `setPrState` sets `reread_due` in
  the same statement that records a PR closed, so no close can lose its
  read, and clears `offered_at` in the one that records it open again, so
  how it ends next is offered. The rows of a donor's follow-ups are read
  through `claims_by_person` and the table's key. Old outcomes aren't
  offered: the migration marks each PR offered that merged or closed
  before its donor's latest session started. The test of what it marks
  runs the migration's own `UPDATE` again, from `TEST_MIGRATIONS`.
- **Migration `20261108191958_follow_up_kinds.sql`** makes `follow_ups`
  again, with `kind`, `author_kind`, and a `reviewer` that takes null,
  since SQLite can't drop a `NOT NULL`. It copies every row in its order
  as a maintainer's `review`, or a `line` when it has a path, then drops
  the old table and renames the new one. `CHECK`s keep checks and a
  conflict, and only them, with no author, and a path on a `line` alone.
  It makes `repo_pushers`, owned by `src/db/pushers.ts`, and adds
  `conversation` and `conversation_read` to `prs`. Its test makes the old
  table from `0010`'s own statement, stores rows the old way, and runs the
  new migration's statements on `follow_ups` from `TEST_MIGRATIONS`. The
  copy names the kind with `iif()`, since the statement splitter Wrangler
  and the test pool share reads `CASE ... END` as a block and takes the
  rest of the file into one statement.
- **Migration `20261108195209_follow_up_states.sql`** makes `follow_ups`
  again, with `state`, `outcome`, `question`, and `reply_url`, since
  `ALTER TABLE` can't add a `CHECK` across columns. It copies every row in
  its order, settled as `fixed` when `answered_at` is set and `open`
  otherwise. `CHECK`s keep an outcome and `answered_at` on a settled
  follow-up alone, a question on one that waits for the donor alone, a
  link on each `replied`, and `superseded` on checks and a conflict alone.
  Its test makes the table as the migration before made it, stores rows
  that way, and runs the new migration from `TEST_MIGRATIONS`.
- **Migration `20261108202229_follow_through.sql`** makes `follow_modes`,
  `pr_follow_modes`, `wakes`, and `wake_follow_ups`, owned by
  `src/db/follow-through.ts`. `CHECK`s keep each mode, harness, and level
  to the names `packages/core/src/follow-through.ts` gives, and a wake's
  interval from 1 to 1,440 minutes. `wake_follow_ups` names a follow-up by
  its claim and ID with no foreign key to `follow_ups`, which migrations
  make again.
- **Migration `20261108205250_pr_leases.sql`** adds to `prs`
  `checked_at`, `lease_run`, `lease_until`, `lease_round`, `lease_pushed`,
  `lease_bot`, `rounds`, `rounds_day`, `rounds_on_day`, and `bot_rounds`,
  owned by `src/db/follow-prs.ts`. `rounds_day` is the UTC day as whole
  days since the epoch. The agent's last push and the last reviewer
  activity get no column: `listFollowFacts` reads them from
  `submissions.submitted_at`, which each landed submit sets, and from the
  newest `follow_ups.written_at` with an author.
- **Migration `20261108223440_wake_triggers.sql`** adds to `wakes`
  `trigger_url`, `trigger_key`, `trigger_on`, `trigger_off`,
  `trigger_saved_at`, `trigger_called_at`, `trigger_fired_at`,
  `trigger_failures`, `trigger_held_until`, `trigger_day`, and
  `trigger_calls_on_day`, and makes `trigger_follow_ups`, owned by
  `src/db/triggers.ts`. A wake from before has no trigger, with
  `trigger_on` 0. `trigger_off` is `key`, `gone`, or `failures`.
  `trigger_day` is the UTC day as whole days since the epoch, as
  `rounds_day` is. `ALTER TABLE` can't add a `CHECK` across columns, so
  `saveTrigger`, `takeTriggerCall`, and `recordTriggerCall` keep a URL and
  key on every trigger that is on. A wrong key or a trigger that is gone
  drops the key, and three failures in a row keep it, for Turn on again.
- **Migration `20261108232556_follow_through_fixes.sql`** adds
  `wake_follow_ups.run_id`, the run each follow-up was given to, null for
  a run that named no ID, and to `prs` `head_read_at`, the time of the
  newest read of the PR's head and merge, and `waiting_told_at` and
  `review_asked_at`, when a run told the donor the PR waited 14 days and
  when one asked a maintainer to review it again. Each is null on a row
  from before, which reads as nothing given to a run, no read of the head
  yet, and nothing told or asked.
- **Migration `20261208180452_session_active_at.sql`** adds
  `donor_sessions.active_at`, which `suggest_issues` and `claim_issue` move
  forward. It is null for sessions made before it, which read as their
  `started_at`. Sessions with an `issues` or `until_limit` budget use this
  timestamp to stop hiding their picks after 24 hours idle. A `time` budget
  does not use this timestamp.
- **Migration `0011_policy_rereads.sql`** makes `policy_reads` and
  `policy_changes`, owned by `src/db/rereads.ts`, and adds
  `crawl_candidates.fingerprint`, null for a find stored before.
  `policy_reads.banned` is 1 or 0, and null with no whole read yet.
  `policy_reads.pause` and a change's `facts`, `policy`, `sources`, and
  `ai_sentences` are JSON text. A change's `policy` is null when the docs
  give none. A partial unique index keeps one change waiting for each
  project, as `crawl_candidates_waiting` does for finds.
- **Migration `0012_delisted_at.sql`** adds `issue_syncs.delisted_at`, when
  the sync delisted the project, under
  [The maintainer's tools](#the-maintainers-tools). A mark from before it
  gets none, since that time wasn't kept.
- **Migration `0013_repo_ids.sql`** adds `projects.repo_id` and
  `projects.issue_repo_id`, GitHub's numeric IDs for the repos in `repo`
  and `issue_repo`, under [Repo IDs](#repo-ids). A project from before it
  gets none, and the first read of each repo fills it in, since the
  migration can't ask GitHub.
- **Migration `20261106032539_drop_crawl_search.sql`** drops
  `crawl_passes`, made in `0008_crawl.sql`, and `popular_crawl_passes` and
  `crawl_queued_repos`, made in `0014_popular_crawls.sql`, once the crawler
  stopped searching. `crawl_queued_repos` goes first, since it names
  `crawl_passes`.
- **Migration `20261107211944_repo_requests.sql`** makes `repo_requests`,
  under [Requesting a repo](how-it-works.md#requesting-a-repo). Each
  person must be in `people`.
- **Migration `20261107214222_requested_reads.sql`** makes
  `requested_reads`, under Requested repos in
  [The policy crawler](how-it-works.md#the-policy-crawler). It keeps
  requested repos apart from `crawl_seeds`, whose `added_by` names an
  admin.
- **Migration `20261108160838_held_items.sql`** adds `held_at` and
  `held_why` to `crawl_candidates` and `policy_changes`, null for an item
  that isn't held, under Checking on its own in
  [The policy crawler](how-it-works.md#the-policy-crawler). A held item
  keeps its status, `waiting`, so the partial unique indexes still keep
  one waiting for each repo.
- **Migration `20261223023657_candidate_repo_id.sql`** adds
  `crawl_candidates.repo_id`. Older finds keep null. Another repo can
  take the name, so the queue matches no requests for those finds.
- **Migration `20261230095509_repo_description.sql`** adds
  `issue_syncs.description`, the code repo's description, for the projects
  list. It is null until the sync next reads the repo.

### Who sees what

The spec says everything the site shows is public GitHub data or the public
live feed. It says crawl results stay in the deployment's database, and only
listed projects and their policy quotes are public, so `crawl_candidates`
and `crawl_seeds` stay private, a rejection's reason
included. The crawler keeps no verdict on a repo it doesn't propose. Its log
names the repos it proposed, a repo it couldn't read whole or GitHub failed
on, with no verdict on it, and a find it couldn't write. The reason an admin gives for
rejecting a registration reaches the maintainer's agent, and so does the
reason a removed project is rejected with. The note an admin keeps with a
do-not-list entry reaches no one else. A maintainer's reason for asking to
be removed reaches the admins alone, in `admin_queue` and on `/admin`.
Only admins see who asked for a repo, in `admin_queue` and on `/admin`.
`repoRequesters` in `src/db/requests.ts` reads the count and up to 5
logins. A registration proposal uses `countRepoRequests` to read the
count alone. Both read live requests by repo ID and skip blocked donors.

These columns are not public GitHub data, and the spec says nothing more
about who sees them: `people.interests`, `donor_sessions.budget`,
`donor_sessions.queue`, `cla_confirmations`, `donor_blocks.reason`,
`do_not_list.reason`, and `removal_requests.reason`.

A submission's branch and commit are public on GitHub once they land. Its
title, summary, and notes on what was checked go into the PR when it opens,
with keys and tokens replaced before they are stored. Until then only the
donor's `my_work` shows them.

A follow-up's text is public on GitHub, where the reviewer wrote it, and
only its donor's `start_session` and `my_work` show it. `prs.offered_at`,
`follow_ups.shown_at`, `follow_ups.answered_at`, `follow_ups.state`, and
`follow_ups.outcome` say what the donor's agent was shown and did. Only
the donor's own tools show a follow-up's state, its `question`, which
their agent wrote for them, and its `reply_url`, a link to a reply on
GitHub. Only the donor's own tools show their follow-through modes and
their wakes, with when each last ran, and their PRs' leases, with the run
IDs their agents made up, and rounds. A wake's trigger shows only to its
donor, on `/me` and in their tools, as whether it is on, its host, and
when it last fired. No page or tool shows its URL past the host, or its
key, which only the PR job's call opens.

Better Auth's tables are for signing in, and no page shows them. The
`session.user_agent` column keeps the browser's user agent string, as Better
Auth does by default.

### Better Auth's tables

Migration `0002_sign_in.sql` makes them, with the tables and columns Better
Auth 1.7.6's CLI generates for SQLite, renamed to snake_case in
`src/auth/auth.ts`. Better Auth reads and writes them, and no module in
`src/db/` does.

| Table | One row per | Key |
|---|---|---|
| `user` | Person who has signed in on the site: their login as the name, their avatar, and a placeholder email | `id` |
| `session` | Signed-in browser: its token, the user, and when it ends | `id` |
| `account` | User's GitHub account: the numeric GitHub ID in `account_id`, the token from their last sign-in, encrypted, and its scope | `id` |
| `verification` | Sign-in in progress: its state, PKCE verifier, and where to go after | `id` |

They differ from the tables above where Better Auth needs it. Times are ISO
8601 text and true or false is 1 or 0, the way Better Auth writes them to
SQLite. The core schemas don't check the rows. Better Auth checks at start
that the tables have every column it expects. The tables are STRICT, like
the others. A session and a GitHub account go when their user goes.

### Settings history

A project's row points at its current row in `project_settings` with
`settings_version`. Every save adds a row holding the whole settings, who
saved them by GitHub ID, and when, and no row is ever overwritten. What a
save changed is worked out by comparing it with the save before, using
`changedSettings` from core, so the history can't disagree with the
settings.

A save reads the current version, applies the change with core's
`updateProjectSettings`, and writes the next version in one batch. Both
statements in the batch check that the version is still the one read, and
D1 runs a batch as one transaction. When another save landed first, neither
statement applies, and the save reads again and reapplies its change, up to
five times. That is how two changes at once both land, as
[Project settings](how-it-works.md#project-settings) says.

### Status changes

A project's row holds its current status and reason, who set them, and
when, so the lists by status read one table. `project_status_changes` keeps
every change, and adding the project writes the first. `setProjectStatus`
writes both in one batch, and each statement applies only when the status or
reason differs from the stored one.

### The claims mirror

`saveClaim` takes the claim and the room's revision of it. The fields fixed
when a claim is made, listed under
[the claims table](how-it-works.md#claims), are compared in the same
statement as the write, and so are the revision and the claim's PR.

The issue room numbers each version of a claim it saves, and gives every
change a higher number than the last, with a counter kept beside the claim
in its own storage. It saves each change with its number, and saves again
with the same number when a save may not have landed. What a stale save does
is under [the claims table](how-it-works.md#claims). The room never calls
`addPr`. The code that records the PR, `recordPull` in `src/mcp/submit.ts`,
adds it.

`claims` keeps the claim's PR as the room records it, and `prs` keeps what
GitHub says about that PR afterwards. Either can name the PR first, so for a
while one names it and the other names none. `saveClaim` refuses a claim
that names a PR other than the one in `prs`, and `addPr` refuses a PR other
than the one the claim names. So the two never name two different PRs for
one claim. Each checks the other table in the same statement as its write,
so neither can land between the other's check and write.

### Indexes

Each index serves a query that a page, a tool, a job, or the leaderboard
needs. The leaderboard's queries are one, `tally`, under
[The leaderboard and the person pages](#the-leaderboard-and-the-person-pages).
The plans below were checked with `EXPLAIN QUERY PLAN`. The key of
`tagged_issues` leads with the project, so it serves a project's issues,
suggestions across approved projects through `projects_by_status`, and
pruning after a sync, with no index of its own.

| Index | Serves |
|---|---|
| `people_by_login` | A person by login, for `/@<login>` pages and admin blocks |
| `projects_by_status` | The list of approved projects and the admin queue of pending ones, oldest first, and the paused and approved projects the sync checks |
| `projects_by_issue_repo` | The projects whose issues live in a repo, for a claim or a sync, and the copies of an issue the sync checks before a room forgets its PR |
| `project_status_changes_by_repo` | A project's status changes, newest first, and its latest, which names a registration in the admin queue |
| `claims_by_issue` | An issue's lanes, its slots, how many times it was claimed, and the tough badge |
| `claims_by_person` | One person's claims, newest first: `my_work`, the claims `start_session` offers to resume, a donor's open PRs by project, their follow-ups and merged PRs to share, their page's working now, history, totals, projects helped, and activity graph, and the claims the leaderboard's all-time and weekly views scan for issues worked |
| `claims_by_project` | One project's claims: its page's claims working now, merged PRs, and top helpers, and its claims working now for `project_status` |
| `prs_by_number` | A PR's claim, and one claim per PR, and the claims whose closed PR a read finds open again |
| `prs_open` | The open PRs the PR job follows, oldest first, and whether a PR the sync saw is a claim's still open |
| `prs_by_opened` | PRs opened in a time range, like this week |
| `prs_by_closed` | PRs merged or closed in a time range, like this week, and the PRs closed in the last 14 days the PR job reads |
| `prs_reread_due` | The issues of PRs closed without merging that wait for the PR job to read them again: those whose read never failed, oldest close first, then the rest, oldest failure first |
| `wakes_by_person` | A donor's wakes, oldest first, for `set_follow_through` and `/me`, and those that stopped, for `start_session`, `my_work`, and `/me` |
| `donor_sessions_by_person` | A donor's last session, and in migration `0010_follow_ups.sql`, whether a merged PR's donor started a session since it merged |
| `crawl_candidates_waiting` | One waiting candidate per repo |
| `crawl_candidates_by_status` | The admin queue's crawler finds, oldest first |
| `crawl_candidates_by_repo` | Whether the crawler proposed a repo before, and how the admin decided, which it asks for every repo it reads, and a repo's last rejected find, for its hash |
| `policy_changes_waiting` | One waiting policy change per project |
| `policy_changes_by_status` | The admin queue's policy changes, oldest first |
| `removal_requests_waiting` | One waiting request to be removed per repo, and a repo's waiting request, for `request_removal`, a removal, and the check before a listing or an approval |
| `removal_requests_queue` | The admin queue's requests to be removed, oldest first |
| `removal_requests_by_repo` | A repo's requests to be removed that someone other than their asker withdrew, for a registration or crawler find in the queue, and one person's last request for a repo, for `request_removal` to say who withdrew it |
| `repo_requests_live` | One live request per person per repo ID, and a person's live request for a repo, for `request_repo` |
| `repo_requests_by_person` | A person's requests by when they asked, for the day's limit and their list |
| `repo_requests_by_repo` | A repo's live requests, oldest first, for the crawler and the admin queue |
| `requested_reads_by_read` | The requested repos due again, longest since read first |
| `session_by_user` | A person's sessions, which signing out ends |
| `account_by_user` | A user's GitHub account, which every signed-in page view reads to find who they are |
| `account_by_provider` | The user for a GitHub account at sign-in, and one user per GitHub account |
| `verification_by_identifier` | A sign-in in progress, by the state GitHub sends back |
| `connected_agents_by_person` | A person's agents on `/me`, the earlier connections a new sign-in from the same client replaces, and a person's connections whose grants ended |

A merged PR always has a close time, as on GitHub, and only `closed_at` is
indexed. So merged PRs this week filter on `closed_at` with
`state = 'merged'`, which reads `prs_by_closed`. Filtering on `merged_at`
uses no index, so it reads every PR or every claim, depending on the query.
Merge rate reads the same index.

Some views have no index of their own. The leaderboard's this week reads
its PRs through `prs_by_opened` and `prs_by_closed` at once, but counts
issues worked by scanning every claim, since no index leads with the claim
time. The all-time views, the leaderboard by agent, by model, and by
project scan `claims` and look up each PR by key. By model also looks up
each claim's submission by key, to fold its model's name. A person's registered
projects read `projects_by_status`, since no index leads with who added a
project. Hiding blocked donors looks up `donor_blocks` by key.
Hiding what the sync delisted looks up `issue_syncs` by key. Hiding what
the do-not-list covers looks up `do_not_list` by key, and the
projects whose issues live in each repo through `projects_by_issue_repo`.

### Migrations

Migrations live in `apps/web/migrations/`, Wrangler's default folder. The
first fifteen are numbered, `0001` to `0015`. A new one is named for the UTC
time it was made, `YYYYMMDDHHMMSS_name.sql`, so two branches that each add one
never pick the same number. `pnpm --filter @goodfirsttoken/web db:migration:new name`
makes the file, and `pnpm lint` fails a new numbered one. Wrangler applies them
in filename order, and a timestamp sorts after every number. `pnpm dev` runs
`apps/web/scripts/migrate-local.mjs`
before it starts Vite. The script runs `wrangler d1 migrations apply DB
--local` with no input attached. Wrangler asks before it applies a migration
only when both its input and output are a terminal, so it applies new ones
without asking, whether `pnpm dev` runs from the root, where pnpm runs the
GitHub fake beside it, or in `apps/web`. It needs no network and no account.
Playwright's web server runs it too, before it builds the app, with
`--fresh` and `LOCAL_STATE_DIR`, which [Tests](#tests) describes. The database
tests apply the migrations in their setup, and a deploy applies
them to the environment's database before the Worker goes up, as
[Deploys](#deploys) describes. A schema change is a new migration. A
migration that has run on a deployed database never changes and is never
renamed, since Wrangler tracks them by filename.

## The issue room

`IssueRoom` in `apps/web/src/rooms/issue-room.ts` is a Durable Object, one
per issue, that holds the issue's claims. Its rules are in
[how-it-works.md](how-it-works.md#the-issue-room).
`issueRoom(namespace, issue)` gets the room with `getByName`, named for the
issue in lower case. A claim's issue is checked by comparing the room's own
ID with `idFromName` of that issue in lower case. Cloudflare's
[DurableObjectId docs](https://developers.cloudflare.com/durable-objects/api/id/)
say `ctx.id.name` is set for an object reached with `getByName`, but it is
undefined when the ID came through `idFromString`, and for an alarm set
before 2026-03-15. The ID comparison holds either way.

**Its interface** is RPC methods on the stub, for the MCP tools to call:
`claim`, `postUpdate`, `submit`, `openPr`, `release`, `prOpened`, `prClosed`,
`claimPrEnded`, `claimPrReopened`,
`snapshot`, and `history`, and `glance` for the
[issue page](#the-issue-page). `fetch` takes a WebSocket upgrade for a watcher,
with `?since=<event ID>`. Who is asking comes in as a numeric GitHub ID. A
refusal comes back as `{ ok: false, refusal }` with a code from core, a
malformed argument included. The runtime reports an error thrown in a
Durable Object as uncaught, even when the caller catches it, and Vitest
fails a run that has one, so the methods throw only for a bug.

**How it is the lock.** A Durable Object runs one call at a time until the
call awaits something outside its own storage. SQLite calls in a Durable
Object are synchronous. So each method reads the clock, applies the timers
that are due, checks, and writes, with no await in between. Only then does
it save to D1 and set the alarm, which do await. A claim that arrives while
another awaits D1 sees the first one's writes. A test sends four claims at
once to a 3-slot issue. With an await put between the count and the insert,
it fails.

**What it stores,** in its own SQLite:

| Table | One row per |
|---|---|
| `facts` | Fact about the room: `issue`, the issue it holds, as the first claim spelled it, and `watchers_retry_at`, when to try again a send to the watchers that D1 kept from going out |
| `claims` | Claim, as JSON, with its revision, its last post time for the 10-second rule, and where its save to D1 stands: the highest revision D1 is known to hold, the failed tries since the last save that landed, when the first of them was, when the last try started, the time before which no try is made, until when a call's try is out, and the revision the room gave up at |
| `issue_prs` | Open PR linked to the issue |
| `pr_outcomes` | Claim whose own PR merged or closed, as the PR job told the room, with which |
| `events` | Feed event, as JSON, in the order made. A watcher resumes by an event's ID. Once the room has held more than `ROOM_RESUME` events, each post, submit, PR opened, and release deletes the events older than its newest `ROOM_RESUME`, blocked donors' included, that a lane can do without (`prune`): the lines not among their claim's newest `LANE_LINES`, and the submits that are neither their claim's first nor its newest, which the timeline then leaves out. The other changes of state all stay, and each claim's state folds as it did. The `outbox` keeps its own copy of each message, so a line deleted while the queue is down still reaches the feeds. A watcher kept behind by D1 for over 1,000 events can miss lines and repeat submits. |
| `outbox` | Event not yet sent to the feed queue, by its place in `events`: the message to send, the failed tries, and the time before which no try is made |

The tables are made with `CREATE TABLE IF NOT EXISTS` when the object starts.
A later change to them needs a step that moves the rows it has. So does a
change to `claimRecordSchema` or `feedEventSchema`: the room checks every
stored claim and event against them when it reads one, so a new required
field would make every room that holds an older row throw, its alarm
included. Such a change needs a step that rewrites the stored rows first.

**Timers.** One alarm per room, set again at the end of every call, when a
send to the feed queue ends, and when D1 keeps a send to the watchers from
going out. The alarm runs the same steps as a call: apply the due timers,
then send and save what is due. When it is set for, and what the timers do,
is under
[the issue room's timers](how-it-works.md#the-issue-room).

**Saving to D1.** After its writes, each call lists the claims whose save
is due, and tries each with `saveClaim`, one at a time. It marks the
revision saved when the save lands or D1 calls it stale. Before the first
try, it moves the alarm to a minute ahead, unless the alarm is sooner, so a
call that dies mid-save leaves the room an alarm. Before each await, it
records the try's time and marks the try out for a minute, so a second call
leaves the claim alone while the first call's try is out, and a try whose
call died is due again a minute later. A failed try sets the next-try time
from the count of failed tries. A given-up save's next-try time is
`Number.MAX_SAFE_INTEGER`. A change to a claim, and a save that lands, move
waiting next-try times to at most a minute after the last try, in one
statement each. Claims a landing save made due are left for the alarm that
`schedule` sets at the end of the call. The retry and give-up rules are
under [Saving to the database](how-it-works.md#the-issue-room).

A test can't make two calls through the stub overlap at the D1 await on
purpose, because a failed save answers too fast. The test for the guard
calls `snapshot` twice at once inside the room with `runInDurableObject`,
which overlaps them at the first await, as the runtime does when D1 is
slow. `issue-room-crash.test.ts` swaps the D1 binding on the running room
for one whose queries never answer, then aborts the room with
`abortAllDurableObjects`, to check that a call that dies mid-save leaves an
alarm behind.

**Sending to the feed queue.** `emit` stores each event with a row in
`outbox` holding its `FeedMessage`, in the same step as the change. At the
end of the call, `sendDue` takes the rows at the front of `outbox` whose
send is due, up to the first that isn't, and marks them as out for a
minute, before any await, so another call leaves them alone. It sends them
with `sendBatch`, 50 to a batch, without the call's answer waiting. A batch
that lands is deleted from `outbox`. When one is refused, it and every row
after it get the same next try, from the failed tries of its first row, and
the send stops, so no event reaches the queue ahead of an earlier one. Rows
that came due during a send go out in the same loop. The `schedule` at the
end of the call counts the first row's next try, which is a minute ahead
for a row that is out, so a send whose call dies, or that never answers, is
tried again by the alarm. When the send ends, it calls `schedule` again. The
queue may then get an event twice, which the feeds ignore.

**Watchers** use the hibernation API, through `src/rooms/watchers.ts`, as
[The live feeds](#the-live-feeds) describes. What that means for a watcher
is under [Watchers](how-it-works.md#the-issue-room). The claimant of each
event, which the block check needs, comes from joining `events` to
`claims` on the event's claim ID. When D1 can't say who is blocked, the
room writes `watchers_retry_at`, a minute ahead, which `schedule` counts.
Only a send that leaves every watcher at the last event stored deletes it,
so a slow send that read its events before a newer one was stored leaves
the retry for the newer one in place. Each send moves a waiting
`watchers_retry_at` a minute ahead before it asks D1, so while D1 is slow
the alarm doesn't fire again and again.

**IDs.** Claim IDs are `c_` and event IDs `e_`, each followed by 20
URL-safe characters, made the same way as session IDs.

**A claim's PR that ends.** `claimPrEnded` takes the claim, its PR, and
whether it merged. In one step, with no await, it forgets the PR in
`issue_prs`, inserts a row in `pr_outcomes`, and makes the event, so the
event is made once, whoever tells the room and however often. The claim's
record doesn't change: `claimRecordSchema` has no field for the outcome,
since every stored claim would need a step that rewrites it, and the
outcome is a fact about the PR, which `prs` keeps too. `postUpdate`, and
`submit` through `change`, read `pr_outcomes` before the state machine,
and refuse with `pr_closed`. The event's time is the room's clock when it
heard, so the times in the history never go back. `claimPrReopened` undoes
a close for a claim whose PR a read found open again: in one step it
deletes the claim's row in `pr_outcomes`, unless it says merged, and puts
the PR back in `issue_prs`. It makes no event, since no event kind says a
PR opened again, and the feed's next event about the PR is how it ends.

## The live feeds

The rules are in [how-it-works.md](how-it-works.md#live-feeds), and the
streams' in [Text streams](how-it-works.md#text-streams).

| File | What it does |
|---|---|
| `src/rooms/feed.ts` | `Feed`, the Durable Object for every feed, and `homeFeed`, `repoFeed`, and `personFeed`, which name them |
| `src/rooms/watchers.ts` | Opening a watcher's socket and sending new events to watchers, with the block check, for rooms and feeds alike |
| `src/feed/queue.ts` | The feed queue's consumer |
| `src/feed/streams.ts` | The text streams, and the live sockets pages open on them |
| `src/feed/format.ts` | The two line formats |
| `src/feed/follow.ts` | Following a live socket from a browser, with its reconnects, for pages and the views MCP Apps hosts show |
| `src/feed/useLiveFeed.ts` | The page's side of a live socket, as a React hook around `followFeed` |

- **One class, three kinds of feed.** `getByName` names each: `home`,
  `repo:` and the project's code repo in lower case, and `person:` and the
  numeric GitHub ID. A login can change hands, so no feed is named by one.
- **What a feed stores,** in its own SQLite: `events`, each event as JSON
  with its claimant's GitHub ID, in the order it arrived, and `seen`, the
  ID of each event it got, with the time. `deliver` inserts into `seen`
  first, and an insert that changes nothing marks a copy. It then drops the
  events past the newest 1,000, and the `seen` rows older than a week whose
  event it no longer keeps. A feed reads its rows back with the core schema,
  so the rule under [The issue room](#the-issue-room) about changing
  `feedEventSchema` covers feeds too.
- **Day counts.** A feed also keeps `day_counts`: for each UTC day and
  claimant, how many events it stored. `deliver` writes it in the same step
  as the event, and prunes it with the events. What it counts, and for how
  long, is under [Live feeds](how-it-works.md#live-feeds). The events
  themselves are capped at 1,000, so a count over them would stop at 1,000
  on a busy day. Keeping the claimant lets the block check leave a blocked
  donor's events out of a count, and lifting the block brings them back.
- **A glance for a page.** `glance({ count, day })` gives a page the newest
  events a watcher may see and the day's count, with the same block check a
  new watcher gets. When D1 can't say who is blocked, it answers null. The
  runtime reports an error thrown in a Durable Object as uncaught, even when
  the caller catches it, so it throws only for a bug.
- **The queue message** is core's `feedMessageSchema`: the event, the
  claimant's GitHub ID, and the project's code repo. The event carries
  neither of those, and adding them to `feedEventSchema` would need every
  room's stored events rewritten. The consumer checks each message with the
  schema, groups the batch by feed, and calls each feed's `deliver` once,
  all at the same time. It acknowledges each message whose three feeds took
  it, and asks for the rest again with `retry({ delaySeconds })`, the wait
  worked out from the message's `attempts`. A malformed message is asked for
  again at once, so its tries take it to the dead-letter queue, where it can
  be read.
- **The queue's settings** are in `wrangler.jsonc`, and the wait for each
  message the consumer asks for again is in `src/feed/queue.ts`. What they
  add up to is under [Live feeds](how-it-works.md#live-feeds). Two waits
  apply. `retry({ delaySeconds })` sets the wait for a message the consumer
  asks for again. The consumer's `retry_delay` in `wrangler.jsonc` is the
  wait when the batch fails as a whole, as when the consumer throws or runs
  out of time, and no message was asked for again. Cloudflare allows at most
  100 retries, and a wait of at most 24 hours. The deploy makes the queue
  with no retention setting, so it keeps messages for Cloudflare's default
  time, which is 4 days on paid plans and can be set up to 14. `max_retries`
  is set so the retries end well inside that time, since a message the
  queue deletes never reaches the dead-letter queue.
- **Order.** Queues promises no order, and with no `max_concurrency` set,
  batches can run at the same time. A feed stores events in the order they
  arrive, and a watcher resumes by the feed's own order, so a reader who
  reconnects misses nothing, even when the lines came out of order.
- **Watchers and the block check.** Each watcher's socket carries, as its
  attachment, the place of the last event it was sent, which survives
  hibernation. Events go out after the call that stored them, with an await
  for D1's `donor_blocks` and `do_not_list` in between, so calls can finish
  out of order. Each send reads the events after the lowest place among the
  sockets, asks D1 which of their claimants are blocked and which of their
  issues' repos and claims' projects the do-not-list covers, and sends each
  socket what it hasn't had, up to the last event it read before the await.
  An event stored during the await goes out with the send of the call that
  stored it. So each watcher gets each event once, in order. A send returns
  the lowest place a watcher is at once it is done, so a room can tell
  whether it reached the last event stored.
- **A new watcher's history.** The feed or room is told which donors are
  known to be blocked and which repos and projects the do-not-list is known
  to cover, and reads only the events it will send: a feed or room with no
  `since` reads its newest 100 of the others, in one query. A room with one
  reads the newest 1,000 after it (`ROOM_RESUME`). D1 is asked about any
  claimant, repo, or project in them not yet asked about, and the read
  repeats until none is new. Then the socket is accepted, sent its
  history, and given its place, with no await in between, so no event
  falls between its history and the live ones.
- **When D1 can't say who is blocked,** a feed sets its alarm a minute
  ahead, and the alarm sends what is waiting. A feed has no other alarm.
  `deliver` also sends when every event it got was a copy, since the queue
  may be trying again after an earlier call stored the events and failed.
- **The block check runs as events go out.** So a block covers the history
  a feed already stores, and lifting it shows that history again.
  `blockedAmong` passes the IDs as one JSON array, since D1 binds at most
  100 values in a statement.
- **The do-not-list check runs beside it,** in `src/rooms/watchers.ts`,
  by the event's issue repo and by its claim's project, each a JSON array
  in one query the same way.
  - By issue repo, with `doNotListedAmong` in `src/db/do-not-list.ts`. An
    event names its issue, and a feed reads the issue's repo from the
    event's JSON in SQL. A repo on the list is covered whole, the issues of
    other projects that keep them there included, as the homepage's query
    and the issue page leave those projects out. The do-not-list names code
    repos, so the query also covers the issue repo of a project on the
    list, unless an approved or paused project off the list keeps its
    issues there too, since only those have claims.
  - By project, with `doNotListedProjectsAmong`, which reads a project as
    named when its code repo or the repo it keeps its issues in now has an
    entry, as `CLAIM_SHOWN` in `src/db/shown.ts` does. The issue repo
    alone missed a project that moved its issues before it was removed:
    the events on its old issues matched no project on the list. A room
    reads each event's project from the claim it holds. A feed keeps it in
    a `project` column, from the feed queue's message. That keeps an
    approved or paused project's events on a shared issue repo shown, and
    hides the removed project's own events there.
  - A feed made before the column gains it in its constructor. Its events
    stored before then have a null project, and are judged by their claim.
    `doNotListedClaimsAmong` reads each claim's project from D1's `claims`,
    which keeps every claim, in the same query as the rest. So no backfill
    has to run in each feed, and when D1 can't say, the event waits like
    any other. A claim D1 doesn't hold yet is judged by its repo alone.
    These events leave as a feed drops its oldest past 1,000.
  - A feed with no `since` skips hidden repos, projects, and claims in SQL,
    so its newest 100 are ones it sends. A room skips hidden donors and
    projects in SQL the same way, in its newest 100 and in the newest 1,000
    after a `since`.

  The `history()` RPC of a room and of a feed leaves blocked donors out
  too, and throws when D1 can't say who they are.
  Tests read what is stored straight from the object's SQLite.
- **The Worker holds each stream.** It connects to the feed or room over the
  WebSocket a page uses, accepts it, and keeps each message it gets as a
  line, after checking it with `feedEventSchema`. The response body is a
  `ReadableStream` that gives the reader the oldest waiting line each time
  it asks. So the Durable Object can hibernate while the stream is open, and
  the Worker spends CPU only on the lines. A Worker that answers HTTP has no
  time limit while its client is connected, but Cloudflare gives it 30
  seconds to finish when the runtime is updated, which a reader sees as the
  stream ending early.
- **Ending a stream.** A timer ends it an hour after it opened, and a line
  that comes after the hour ends it too, which a test can reach with a fake
  `Date`. The Worker ends it when the feed closes the socket, when the body
  is cancelled, and when a new line finds the oldest waiting over a minute.
  Ending a stream closes the socket to the feed, which answers the close.
  The stream closes once the reader has taken every line. A stalled reader
  is cut off with an error, and so is one that stalls before it takes the
  rest, a minute later.
- **When the reader goes away.** The runtime is meant to cancel the body,
  which ends the stream. workerd since 1.20260619.1 doesn't, as
  [workerd issue 6832](https://github.com/cloudflare/workerd/issues/6832)
  reports, and the runtime the unit tests use shows the same through
  `exports.default.fetch`. Until that is fixed, the Worker learns a reader
  left from the minute rule, once a line has waited that long and another
  comes, or at the hour. The
  `enable_request_signal` compatibility flag would tell it at once. It is
  not on. It applies to every route of the Worker, and workerd calls it
  still experimental with no date to turn it on by default, though
  `compatibility-date.capnp` doesn't mark it `$experimental`, so a deploy
  would take it.
- **What a stream costs,** for the security review in
  [#34](https://github.com/meanwhileso/goodfirsttoken/issues/34), which takes
  stream rate limits.
  Each open stream holds a Worker request and a hibernating WebSocket on a
  feed or room, for up to an hour. Opening one reads D1 to find its feed or
  room: once for a person or a project, and for an issue, the reads
  `findIssue` makes, under [The issue page](#the-issue-page). Then twice for
  each round of the block check, once for blocked donors and once for the
  do-not-list, at the same time. It
  sends at most 100 events from a feed or an issue room with no `since`,
  and at most 1,000 with one (`FEED_TAIL` and `FEED_KEEPS` in
  `src/rooms/feed.ts`, `ROOM_TAIL` and `ROOM_RESUME` in
  `src/rooms/issue-room.ts`). Each read is one query that stops at that
  many, by the table's key. Each line costs the feed or room
  two D1 reads per batch it sends, shared by its watchers, and each stream a
  schema check. A stalled reader holds up to a minute of lines in memory,
  and a reader that went away holds its socket until the minute rule or the
  hour ends it. `STREAM_LIMITER` lets each client address open 300 streams
  and live sockets a minute, the two together. `handleStream` counts after
  it knows the path is a stream and the method is right, and before it
  asks D1 or a feed, so a request over the limit costs neither.
- **What one address can hold.** A feed sends each event to every socket it
  holds, so a client with thousands of sockets on the homepage's feed would
  slow it for everyone. `handleStream` names the client's address, as
  `limiterKey` keys it, in the `x-gft-watcher-address` header of the
  upgrade it hands a feed or room, text streams and live sockets alike.
  `openWatcher` tags each socket it accepts with that address, and answers
  `429` when the address already holds `WATCHERS_PER_ADDRESS`, 100, there,
  before it accepts one. `ctx.getWebSockets(tag)` counts them, so the count
  survives hibernation.
  A live socket costs the same to open, then holds only a hibernating socket
  on the feed or room, for as long as the page is open, with no hour limit.
  Every homepage view opens one on the homepage's feed, so that one object
  sends every event to every open homepage. It also takes one `glance` per
  homepage view. Every project page view opens one on its project's feed,
  and takes one `glance`, and every issue page view opens one on its
  issue's room. A message on a socket would wake the feed or room from
  hibernation, which Cloudflare bills. So `webSocketMessage` closes the
  socket that sent it, with `1008`, in the feed and in the issue room
  (`closeSender` in `src/rooms/watchers.ts`). The site's pages never send.
- **Why 300 a minute, and 100 held.** The cap on sockets held bounds what
  one address costs a feed, so the rate only has to stop a loop that opens
  and drops them fast. Each page view that shows a live feed opens one
  socket, and a page that loses it opens it again after a second at the
  earliest, then twice as long each time. So one person reading the site
  opens a few a minute. An office, a campus, conference Wi-Fi, or every page
  on one address reconnecting after a deploy opens many more, and 300 leaves
  room for them. The browser tests, which all come from one address, opened
  at most 35 in one minute of a whole run. A page over either limit shows
  what it loaded and tries again, as after a drop.
- **Live sockets.** A page opens a WebSocket on a stream's `.ndjson` URL.
  `handleStream` sees the upgrade, finds the feed or room and checks `since`
  the same way as for a stream, and forwards the upgrade to it. The Worker
  answers with the `101` and the socket the feed or room accepted, so the
  browser holds the feed's own hibernating socket, and no Worker request
  stays open for it. That is why the socket has no hour limit, and why the
  block check is the one every watcher gets. The socket lives on the
  stream's own URL, so each feed has one address, one resolver, and one set
  of `404`s, for people, programs, and pages alike. The homepage, a
  project's page, and the issue page open theirs with `useLiveFeed`, and
  person pages and `/live` (#26) can too.
- **`useLiveFeed(path, since, onEvent)`** opens the socket from the page,
  hands each new event to the page once, and reconnects after a drop with
  the last event's ID, backing off as
  [Live sockets](how-it-works.md#live-sockets) says. It closes the socket
  when the component unmounts. It checks each message with core's
  `feedEventSchema`, as the streams do, and skips one that isn't a feed
  event. The socket, the reconnects, and the check for an event seen twice
  are `followFeed` in `src/feed/follow.ts`, which imports nothing that runs,
  so the views MCP Apps hosts show follow an issue's socket with it too.
- **Which streams exist.** A person's stream needs the person in `people`
  and not in `donor_blocks`, a repo's the project in `projects`, and an
  issue's a claim in `claims` or the issue in `tagged_issues`, which
  `findIssue` in `src/issue/find.ts` checks for the stream and the issue
  page alike. Connecting to a feed or room that has never been used makes
  it, with storage, so a stream for anything else would let anyone make
  Durable Objects without end.
- **Compression.** Cloudflare compresses `text/plain` for a browser that
  accepts it, which would hold lines back until a chunk fills.
  `Cache-Control: no-transform` turns that off.
- **The local server holds a stream's headers** until its first line, in
  `vite preview` and `pnpm dev`. A `HEAD` answers at once. The Workers
  runtime itself hands back the answer before any line, as the unit tests
  show.

## The homepage

The rules are in [how-it-works.md](how-it-works.md#the-homepage).

| File | What it does |
|---|---|
| `src/routes/index.tsx` | The page, built from the components in `src/components/`, and the live state of its wall and token field |
| `src/home/data.ts` | `getHome`, the server function the route's loader calls |
| `src/home/load.ts` | `loadHome`, which reads what the page shows, on the server only |
| `src/home/live.ts` | The wall's lines and the token field's squares, for the server and the page alike |
| `src/project/ProjectRow.tsx` | A project asking for help as a row, which the projects list shows too |
| `src/styles/home-page.css` | The page's layout |
| `src/styles/project-rows.css` | The rows' layout, which the projects list links too |

- **What the page reads.** `loadHome` reads its three parts at the same
  time: a `glance` at the homepage's feed, `topMergers` in `src/db/prs.ts`,
  and `listProjectsAskingForHelp` in `src/db/projects.ts`. A part that
  throws is null, and the page says it can't be read, so the prompt always
  shows. Each view costs one call to the homepage's feed, which reads D1 for
  its block check when it has events, and two D1 queries. Nothing caches
  them yet.
- **Merged this week** is `topMergers`, the leaderboard's person `tally`
  over this week with `onlyMerged`, as under
  [The leaderboard and the person pages](#the-leaderboard-and-the-person-pages).
  It reads the week's PRs through `prs_by_opened` and `prs_by_closed` at
  once, a MULTI-INDEX OR, and each one's claim by key. Its `worked` step
  scans the claims through `claims_by_person`, as under [Indexes](#indexes).
  The agent of each person's latest merge comes from `ROW_NUMBER()`.
  `startOfWeek` in `src/db/prs.ts` gives the Monday.
- **Projects asking for help** counts each approved project's waiting issues in the
  same query, with `json_each` over the issue's labels and the project's
  current settings. The rule for an issue waiting is SQL in
  `src/db/waiting.ts`, which every part of the site that asks follows.
  SQLite's `lower()` folds only ASCII letters, so two labels that differ in
  the case of other letters don't match there. The
  claims that hold a slot come from the claims mirror, through
  `claims_by_issue`. The query applies the 24 hours and the 7 days from
  core's `CLAIM_LIFETIME_MS` and `REVIEW_WINDOW_MS` itself, as `holdsSlot`
  does, so a claim past its deadline frees its slot before the room's timer
  saves it. `COUNT(*) OVER ()` gives the total before the limit.
- **The live parts.** The loader gives the wall's newest events and the
  field's squares as the server lit them. The page then opens `/live.ndjson`
  with `useLiveFeed`, starting after the newest event it shows, and lights
  squares with the same function the server used. The squares come from a
  hash of each event's ID, so the page and the server agree on them with
  nothing stored.
- **The prompt's site** comes from `siteOrigin` in `src/auth/settings.ts`,
  the primary domain or the request's origin, so no deployment domain is in
  the code.
- **The launch video and its poster** are imported with `?url`, so they come
  from [the static host](#the-static-host). How the page loads them is under
  [The homepage](how-it-works.md#the-homepage).
- **The setup's commands** are listed in
  [how-it-works.md](how-it-works.md#the-homepage). The Claude Code install
  command names the plugin with its marketplace, Claude Code's form for a
  plugin from a given marketplace, and both names come from
  `.claude-plugin/marketplace.json`. The setup gives no command for the MCP
  server. `/start.md` does, under [Setup for agents](#setup-for-agents).

## Setup for agents

The rules are in [how-it-works.md](how-it-works.md#setup-for-agents).

| File | What it does |
|---|---|
| `src/start/start.md` | The page's text, with a line `{{include <part>}}` for each shared part and `{{MCP_URL}}` for the server |
| `src/start/start.ts` | Puts in `skill-src/shared/connect-claude-code.md` and `connect.md`, and the site's `/mcp`, and answers `/start.md` |

- **One source for the steps.** The page imports the skills' shared parts
  with Vite's `?raw`, so the build puts their text into the Worker. The
  page and the skills can't differ, with no check needed.
  `scripts/readme-install.test.mjs` holds the README's install table to
  the same parts, since the README is plain markdown on GitHub with no
  build.
- **The server's URL** comes from `siteOrigin`, as the homepage's prompt
  does, so no deployment domain is in the code.

## The issue page

The rules are in [how-it-works.md](how-it-works.md#the-issue-page).

| File | What it does |
|---|---|
| `src/routes/$owner.$repo.issues.$number.tsx` | The page, built from the components in `src/components/`, with its lanes, slot panes, and timeline |
| `src/issue/data.ts` | `getIssuePage`, the server function the route's loader calls |
| `src/issue/load.ts` | `loadIssue`, which reads what the page shows, on the server only |
| `src/issue/find.ts` | `findIssue`, which says whether an issue is on the site, for the page and the issue's stream, with each project's copy judged, and `followedCopy`, the copy the page follows, for the page and `claim_issue` |
| `src/issue/path.ts` | `issueFromPath`, the issue a page's path names, for the server and the 404 page |
| `src/issue/view.ts` | The lanes, slots, timeline, and open PRs, folded from the room's events, for the server and the page alike |
| `src/styles/issue-page.css` | The page's layout |

- **The room is the source.** `loadIssue` reads the claims, their lines,
  the timeline, and the open PRs from the issue's room, in one call,
  `glance`. The room applies any pause or expiry that is due, reads the
  claims, the open PRs, and the events with no await between them, then
  leaves out blocked donors' events, and answers null when D1 can't say who
  they are. So a PR that opens while the page loads is in its open PRs
  exactly when its event is in the history, and the socket, which starts
  after the last event, brings it otherwise. A test holds the block check
  while a PR opens, to show it. The claims table in D1 would do for the
  claims, but it can lag behind a save that waits for a retry, it holds no
  lines, and it has no PR someone opened outside Good First Token. And the
  page's socket resumes from the room's own event IDs, so the history the
  page loads with and the events after it come from one place.
- **One fold for the server and the page.** `foldEvents` in
  `src/issue/view.ts` turns the room's events into the lanes and the
  timeline. The server folds the history, and the page folds in each event
  from the socket with `applyEvent`, so a page that follows the room and one
  that loads later agree. A lane's state follows the events, the same moves
  `nextClaimState` makes. The glance adds what the events can't say: the
  open PRs, as repos and numbers, and the claims that have no event the page
  may see.
- **Blocked donors.** Their events are left out of the history, so they have
  no lane. The glance still holds their claims, so the page counts the ones
  holding a slot, and each claim, without naming them. When the room's D1
  can't say who is blocked, the glance is null and the page answers `503`.
  Tests make the room's block check throw, and hold it while a PR opens,
  through `loadIssue`.
- **Which issues have a page** is the rule for which issues have a stream,
  in one place: `findIssue` in `src/issue/find.ts`, which `sourceFor` in
  `src/feed/streams.ts` calls too. It reads the claims table and the
  projects that keep their issues in the repo, at the same time, then each
  one's cached copy. The page uses the claims and copies it found, for the
  project, the title, and the linked PR. Tests check that an issue with
  neither gets a `404` from the page and from the stream, and that no room
  is made. The one difference is the path, under The site's own paths.
- **Whether it takes claims** follows the homepage's rule for an issue
  waiting for an agent, the SQL in `src/db/waiting.ts`. `findIssue` reads
  each project's copy with `listJudgedCopies` in `src/db/issues.ts`, which
  judges it with `CLOSED_BECAUSE` there, less the open PRs and the free
  slot, which the page follows live: a project asking for help, so
  approved and off the do-not-list, and then a cached copy with one of its
  tags and none of its excluded ones. The project comes first, so the page
  says the project isn't taking claims whatever the copy's labels are.
  With no copy, `isAskingForHelp` in `src/db/projects.ts` says the same of
  the project the latest claim went to. `followedCopy` in
  `src/issue/find.ts` then picks the copy the page follows, as how-it-works
  says, checking the slots taken against each copy's own claims per issue.
  That copy's linked PR joins the room's open PRs. `claim_issue` makes the
  same pick.
- **The site's own paths.** A project's page is at `/<owner>/<repo>`, with
  its issues' pages and its streams under it, so a path the site keeps for
  itself could name a repo. `src/issue/path.ts` holds one rule for the
  project page and the issue page: an owner whose paths belong to the site
  has neither, and both answer `404` for it, through `repoFromPath` and
  `issueFromPath`. Each of the site's paths, and whether it can meet a
  project's:
  - `/auth/...` and `/mcp/...` go to sign-in and the MCP server in
    `src/server.ts` before any page or stream, whatever follows. The OAuth
    library matches `/mcp` as a prefix, so `/mcp/<repo>` gets its `401`.
    `auth` and `mcp` are reserved.
  - `/oauth/token` and `/oauth/register` go to the OAuth library, and
    `/oauth/authorize` is the page where a person approves an agent. Only
    those three repo names meet, but `oauth` is reserved whole, like the
    others, so one rule covers every owner.
  - `/admin` is the admin pages, where their forms post too. It has one
    part, so no project page can be it, and nothing under it is the
    site's. `admin` is reserved all the same, like every owner named for a
    page of the site's own.
  - `/maintainers/add` opens the registration form. TanStack Router
    matches it ahead of the project page for a repo named
    `maintainers/add`. Other repo names under `maintainers` still reach
    the project page.
  - `/dev/seed` and `/dev/work` are routes of their own, which TanStack
    Router matches ahead of `/$owner/$repo/`. They exist in every
    environment, and answer `404` outside development, so `dev` is
    reserved too. Sending `/mcp/<anything>` to the site ahead of the OAuth
    library would still leave `auth`, `oauth`, and `dev` to reserve, so the
    rule reserves owners.
  - `/_serverFn/...`, where TanStack Start answers server functions, and
    `/.well-known/...`, where the OAuth library answers its metadata, can't
    name a repo: no GitHub login starts with `_` or `.`. Nor can
    `/@<user>/...`, since no login has `@`.
  - `/`, `/projects`, `/design`, `/me`, `/sign-in`, `/healthz`,
    `/live.txt`, and `/live.ndjson` have one part, like `/admin`, and a project's page
    two. A path under one of them, like `/projects/<name>`, is a project's
    page, since the site has no route there.
  - `src/server.ts` sends every path shaped like a stream to
    `src/feed/streams.ts` first: `/<owner>/<repo>/live.txt` and its issue's
    have more parts than a page. A repo named `live.txt` has its page at
    `/<owner>/live.txt`, which no stream's pattern matches.
  - `/assets/<file>`, when a deployment serves its own built files, is
    answered by Cloudflare before the Worker when the file exists. Only a
    repo named exactly like a built file, whose name carries a hash of its
    content, would lose its page, so `assets` isn't reserved.

  A stream doesn't follow the rule. One on an `/oauth/...` or `/dev/...`
  path answers as any other, and one on `/mcp/...` gets the MCP server's
  `401`.
- **Logins now.** Events carry the login a claimant had when they claimed.
  Each lane, and the timeline, shows the login in `people` for the claim's
  GitHub ID, since a renamed login can later belong to someone else.
- **PR links.** A PR reaches the page as its repo and number only, and
  `prUrl` in `src/issue/view.ts` builds its link to GitHub, whether it came
  from the room, the cache's linked PR, or a `pr_opened` event, whose text
  carries only `opened PR owner/name#57`. The link stored with a PR can be
  on any host, so it never reaches the page. The sync tells the room of the
  PR it saw linked, so while the project the page follows has no page, the
  room's PRs the page shows are its claims' own, by the PR each claim
  holds.
- **The status.** The loader throws TanStack Router's `notFound()` for an
  issue with no page, which renders the route's not-found component with
  `404`. When D1 or the room throws, the server function names `503` in
  `x-gft-page-status`, the header the page on `/oauth/authorize` uses, and
  `src/server.ts` sets it.
- **The lanes are the page's own markup,** like the homepage's project rows.
  `/design` shows every component in `src/components/`, and a new sample
  there changes its screenshots, which have to come from CI's Playwright
  build. The page builds the lanes from `Chip`, `Slots`, `SlotRing`,
  `Prompt`, `Marker`, and `Rail`. In its prompts, `PromptPath` holds the
  claim command's `owner/repo#n` and the stream's URL: an inline block with
  a `<wbr>` after each slash between two names, so the path starts a new
  line whole when it fits there, and wraps after a slash when it doesn't.
  It is a part of the prompt, like `PromptAccent`, and `/design` doesn't
  show it.
- **What a view costs.** The reads `findIssue` makes. One for the project
  when the issue isn't cached, one for each person who claimed it, since the
  timeline names every claimant, and two or three for each project with a
  cached copy that is approved or paused, or for the project of the latest
  claim when none has a copy, as `hasPage` looks up the sync's mark in
  `issue_syncs` and the do-not-list for its repo and its issue repo, all at
  once. That one answer decides the breadcrumb, the cached copy, and
  whether the project takes claims.
  Then the room's glance, which reads every change of state and each
  claim's newest 20 lines, `LANE_LINES`, all a lane shows, and asks D1
  which donors are blocked and whether the do-not-list covers the issue's
  repo, two queries at once, and a socket on the room for as long as the
  page is open. The page folds those to the view the whole history would
  give. The room deletes older lines, and a claim's older repeat submits,
  as new events come, so the glance reads at most the changes of state
  that stay, 20 lines a claim, and 1,000 events besides. Nothing caches
  any of it yet.

## The project pages

The rules are in [how-it-works.md](how-it-works.md#the-projects-list),
under The projects list and The project page.

| File | What it does |
|---|---|
| `src/routes/projects.tsx` | The projects list, with its filter and search |
| `src/routes/$owner.$repo.index.tsx` | A project's page, built from the components in `src/components/`, with its issue rows, merged PRs, rules, and live wall |
| `src/project/data.ts` | `getProjectsList`, `getProjectPage`, and `getOwnOpenPrs`, the server functions the routes' loaders call |
| `src/project/load.ts` | `loadProjectsList` and `loadProject`, which read what the pages show, on the server only |
| `src/project/list.ts` | The list's filter and search |
| `src/project/mine.ts` | `loadOwnOpenPrs`, the signed-in person's open PRs in a project against its open-PR cap, with their links, for that person's view of the page alone |
| `src/project/rules.ts` | A project's settings as split badges |
| `src/project/shown.ts` | `hasPage`, which projects have a page by their status, the sync's mark, and the do-not-list entries of their repo and issue repo, for a project's page, and on its issues' pages for the breadcrumb, the cached copy, and whether the project takes claims. `readDelisting`, why the sync delisted a project that could have a page, from its mark and the do-not-list, for `project_status` and `admin_pause_project`, through `delistingOf`, which `hasPage` reads the mark through too |
| `src/project/ProjectRow.tsx` | A project as a row, which the homepage shows too |
| `src/project/source.ts` | How a project got in, in words, for its row and its markdown |
| `src/db/waiting.ts` | The rule for an issue waiting for an agent, as SQL |
| `src/styles/projects-page.css`, `src/styles/project-page.css` | The pages' layout |

- **The list is the homepage's.** `loadProjectsList` calls
  `listProjectsAskingForHelp` with a limit of 1,000, so the list has the
  homepage's projects, order, and waiting counts, and adds how each got in
  from the project's record, and the repo's description from
  `issue_syncs.description`. A page load asks GitHub for nothing. The
  filter and the search run in the page over what it loaded, with
  `filterProjects` in `src/project/list.ts`. Their controls sit in a
  `fieldset` that is disabled in the server's render and enabled from the
  page's first render after hydration, so they look off until they work,
  and a test can wait for them.
- **One waiting rule.** `src/db/waiting.ts` holds the SQL for a project
  asking for help, `ASKING_FOR_HELP`, which reads the sync's mark with
  `DELISTED`, a cached copy that carries a tag, the slots its claims hold
  at a time, a claim's PR that is still open, the whole rule for an issue
  waiting for an agent, and why a copy takes no claims whatever its slots
  and PRs. Every query that asks uses it:
  - `listProjectsAskingForHelp` counts each project's copies that wait, for
    the homepage and the projects list.
  - `listProjectIssues` in `src/db/issues.ts` says for each copy of one
    project how many slots are taken, which claim's PR is open, and
    whether it takes claims, for its page.
  - `listWaitingIssues` in `src/db/projects.ts` lists the copies that take
    claims, for `suggest_issues`.
  - `listJudgedCopies` in `src/db/issues.ts` judges the copies of one issue,
    for its page and `claim_issue`, and `judgeLabels` there the labels an
    issue carries on GitHub now, for `suggest_issues` and `claim_issue`.
  - `doNotListedProjects` in `src/db/projects.ts` says which of a donor's
    claims are on a project on the do-not-list, with `ON_THE_DO_NOT_LIST`,
    the part of `ASKING_FOR_HELP` that reads the list, for `start_session`,
    `my_work`, and resuming with `claim_issue`. `delistedProjects` beside
    it says which the sync delisted, with the reason, through `DELISTED`,
    the part that reads the mark, for the same tools and for the refusal
    of a new claim.

  A test checks that the page's issues that take claims are the ones the
  homepage counts waiting and the ones `suggest_issues` starts from.
- **What the page reads.** `loadProject` reads the project, then asks
  `hasPage` in `src/project/shown.ts` whether it has a page, by its status,
  whether the sync delisted it, and whether its repo or its issue repo has
  an entry of its own on the do-not-list, as the homepage's query checks.
  For a project that could have a page, that agrees with
  `doNotListedAmong`, the rule the rooms and feeds hide events by issue
  repo, on its issue repo, since the project keeps its issues there and is
  off the list. `doNotListedAmong` reads every repo as an issue repo, so
  `hasPage` doesn't ask it about the code repo, where a project on the
  list that kept its issues there would take the page away.
  `doNotListedProjectsAmong`, which they hide events by project with,
  reads the same two entries. A repo's text stream and live socket open
  only when `hasPage` is true, so a removed project has no stream. Who
  paused it doesn't count. The mark in `issue_syncs.delisted` hides what the
  site cached from the repos, whatever the status, and `DELISTED` in
  `src/db/waiting.ts` reads the same column for the lists and the claims, so
  the rule lives in that column alone. Then, at the same time, its
  tagged issues with `listProjectIssues`, the claims working now with
  `countWorkingClaims`, the merged PRs with `listMergedPrs`, the top
  helpers with `topHelpers`, the save of its current settings with
  `getSettingsSave`, and a `glance` at the project's feed. Then each
  person it names, by their login now. A failed read of the feed leaves
  the wall empty with a note, and any other failed read makes the page
  answer `503`, through `PAGE_STATUS_HEADER`, as the issue page does.
- **Merged work and top helpers** come from `claims` and `prs` in
  `src/db/prs.ts`. `topHelpers` and the homepage's `topMergers` are both
  the leaderboard's person `tally`, with `onlyMerged`, as under
  [The leaderboard and the person pages](#the-leaderboard-and-the-person-pages),
  so they share one query and one filter for what shows, which leaves out
  blocked donors and PRs the do-not-list names. Only the scope differs. A
  project's reads its claims through `claims_by_project` and each one's PR
  by key. The week's reads its PRs through `prs_by_opened` and
  `prs_by_closed`, as under Merged this week in
  [The homepage](#the-homepage). `listMergedPrs` counts them all with
  `COUNT(*) OVER ()` as it takes the first 10. Only PRs from claims are in
  `prs`. The sync keeps a linked PR from anyone only while it is open, and
  the PR job reads only the PRs in `prs`, so a PR from outside Good First
  Token is never recorded as merged.
- **The live wall** is the homepage's `Wall`, fed by the project's feed:
  the page loads with a `glance` of 6 events, then opens
  `/<owner>/<repo>/live.ndjson` with `useLiveFeed`, starting after the
  newest line it shows, and puts each event on top with `toWallLine` from
  `src/home/live.ts`. The feed's `glance` leaves blocked donors' events
  out.
- **The route's file** is `$owner.$repo.index.tsx`, an index route. A file
  named `$owner.$repo.tsx` would make every issue page a child of it, with
  its loader run first.
- **The takeover link** goes to `/maintainers`, the page
  [brand/brief-website.md](../brand/brief-website.md) gives the job of
  saying how to take over a listing from an agent. A maintainer takes a
  listing over with `register_project`, under
  [Registering a project](how-it-works.md#registering-a-project).
- **What a view costs.** The list is one D1 query, the homepage's, which
  counts the waiting issues of every approved project. A project's page
  reads the project, then its row in `issue_syncs` and the do-not-list once
  or twice, by key, all at once. Then it makes six reads at once. Its
  tagged issues are one query, through the
  table's key, with each issue's claims through `claims_by_issue`. The
  claims working now, the merged PRs, and the top helpers are one query
  each, through
  `claims_by_project`, with each PR, person, block, and do-not-list entry
  by key. The save of its settings is one read by key. The `glance` at the
  project's feed asks D1 which of the donors in the events it reads are
  blocked and which of their repos the do-not-list covers, two queries at
  once, and reads again for as long as a round names donors or repos it
  hasn't asked about, so once when nothing is hidden, and never when the
  feed has no events. Then it reads `people` once or twice. So a view
  costs about twelve D1 queries, one call to a feed, and a socket on the
  feed for as long as the page is open.
  The three queries through `claims_by_project` read every claim the
  project ever had, since the index keys claims by project and claim time,
  and none of them is limited in time. The working claims are filtered by
  state after the index, and the merged PRs and top helpers look up each
  claim's PR. So the rows a view reads grow with the project's claim
  history, three times over. Nothing caches any of it yet.

## The leaderboard and the person pages

The rules are in [how-it-works.md](how-it-works.md#the-leaderboard), under
The leaderboard, A person's page, and The live page.

| File | What it does |
|---|---|
| `src/routes/leaderboard.tsx` | `/leaderboard`, its four views as `Tabs` |
| `src/routes/@{$user}.tsx` | `/@<login>`, a person's page. TanStack Router's `{$user}` takes the segment after the `@` |
| `src/routes/live.tsx` | `/live`, the homepage's feed on a wall of 20 lines |
| `src/db/leaderboard.ts` | `tally`, the one query every ranking and count uses, `mergeRate`, and `dailyActivity`, a person's work by UTC day |
| `src/db/shown.ts` | `SHOWN` and `CLAIM_SHOWN`, the SQL for what the public pages show of a claim and its PR: no blocked donor's, and none the do-not-list names |
| `src/db/waiting.ts` | Adds `HAS_PAGE`, the SQL for a project with a page, and `holdingSlot`, a claim holding its slot, beside the rule for an issue waiting |
| `src/leaderboard/load.ts`, `src/leaderboard/data.ts` | `loadLeaderboard` and `getLeaderboard`, the four views |
| `src/leaderboard/format.ts` | How a merge rate and a token count are written |
| `src/person/load.ts`, `src/person/data.ts` | `loadPerson` and `getPersonPage` |
| `src/person/activity.ts` | The activity graph's squares, for the server and the page |
| `src/live/load.ts`, `src/live/data.ts` | `loadLive` and `getLive` |
| `src/feed/useWallFeed.ts` | A wall's lines: what a page loaded with, then each event from its feed's socket on top. A project's page, a person's page, and `/live` use it |
| `src/styles/leaderboard-page.css`, `src/styles/person-page.css`, `src/styles/live-page.css` | The pages' layout |

- **One tally.** `tally(db, group, scope, { limit, onlyMerged })` groups by
  person, agent, or project, over a scope: a time range, a project, a
  person, or none. It is one SQL statement. `scoped` takes the PRs from
  claims in the scope, opened or ended in the range, with `SHOWN`, and marks
  each as merged, closed, or opened in the range by its own time.
  `ranked` numbers each group's PRs, latest merge from someone else's
  project first, for the agent a row names. `counts` adds them up, with
  own-project work in `own_merged` only. `worked` counts the distinct
  issues and sums the token estimates of the claims made in the range on
  someone else's project, with `CLAIM_SHOWN`. The rows are every key in
  either, joined to `people` for a login now, or to `projects` with
  `HAS_PAGE` for a project's name as saved, and `COUNT(*) OVER ()` gives
  the total before the limit. Merge rate is worked out after, by
  `mergeRate`.
- **Who uses it.** The homepage's `topMergers` is the person tally over a
  week with `onlyMerged`, and a project's `topHelpers` the person tally over
  the project, in `src/db/prs.ts`. The leaderboard's views are the person
  tally over this week and of all time, and the agent and project tallies
  of all time. A person's totals are the person tally over them alone, and
  the projects they helped the project tally over them, with `onlyMerged`.
  So the homepage, a project's page, the leaderboard, and a person's page
  can't count one PR two ways.
- **The week** is `startOfWeek` in `src/db/prs.ts`, Monday at 00:00 UTC.
  The range takes a time from that moment up to the next Monday's, which
  it leaves out.
- **What a person's page reads.** `loadPerson` finds the person with
  `findPersonByLogin`, through `people_by_login`, and their block by key.
  Then it reads the rest at once. `listPersonWork` in `src/db/claims.ts`
  gives working now and history. It reads their claims through
  `claims_by_person` with `holdingSlot` and `SHOWN`, each PR by key, and a
  title from the cached copy only under `HAS_PAGE`. `tally` gives their
  totals and the projects they helped, `listRegisteredBy` in
  `src/db/projects.ts` their registered projects, and `dailyActivity` the
  activity graph. A `glance` at their feed gives the wall. A claim's state
  as of now comes from core's `nextClaimState` with a tick, so an expired
  claim the room hasn't saved yet reads as expired. So a view costs eight
  D1 queries and one call to a feed, which asks D1 which donors and repos
  to hide. Each list is bounded: 20 claims working, 50 in history, 10
  projects helped, 20 maintained, and 364 days of activity.
- **What the leaderboard reads.** `loadLeaderboard` makes the four tallies
  at once, each limited to 50 rows, and adds the named agents with no work
  yet with `withNamedAgents`. Any failed read makes the page answer `503`.
  The weekly view reads its PRs through `prs_by_opened` and
  `prs_by_closed`, and the others scan `claims`, as under
  [Indexes](#indexes). Nothing caches it yet.
- **No migration.** Every query uses the indexes migration
  `0001_records.sql` made for them.
- **Text stays text.** Every login, repo, title, and line is rendered by
  React as text. A login comes from the path only after the `githubLogin`
  pattern checks it, and the page names the person by the login stored.
- **Tests.** `test/db/leaderboard.test.ts` checks the rules of `tally` and
  `dailyActivity` against D1: the merge rate, the week's edge on each side
  of Monday 00:00 UTC, the own-project column, blocked donors, the
  do-not-list, ties, and the project view's pages. `test/person/person.test.ts`
  loads a person's page and renders the three pages through the Worker:
  404s, a rename, a delisted project's title, the 503s, and escaping.
  `e2e/leaderboard.spec.ts`, `e2e/person.spec.ts`, and `e2e/live.spec.ts`
  check each view and page in the browser, with screenshots at 390 and
  1280px, under [Tests](#tests).

## Readable by agents

The rules are in [how-it-works.md](how-it-works.md#readable-by-agents).

| File | What it does |
|---|---|
| `src/readable/routes.ts` | `readableRoute`, which `src/server.ts` asks first for every `GET` or `HEAD` it would hand to TanStack Start. `MARKDOWN_ROUTES` holds each page's markdown version, by its TanStack route ID, and `NO_MARKDOWN` each page that has none, with why. It also answers `/llms.txt`, `/robots.txt`, `/sitemap.xml`, `/projects.json`, and `/<owner>/<repo>.json` |
| `src/readable/pages.ts` | Each page's markdown, from the data its loader gives the HTML page |
| `src/readable/markdown.ts` | `text`, which folds untrusted text to one line and escapes it, and `code`, `link`, and the lists, which build the markdown around it |
| `src/readable/data.ts` | `loadProjectsFile` and `loadProjectFile`, the JSON data, checked against its schema before it goes out |
| `src/readable/discovery.ts` | `robotsTxt`, `sitemapXml`, and `llmsTxt` |
| `src/readable/head.ts` | `routeHead`, each page's title, description, canonical URL, Open Graph tags, its markdown version's link, and the route's own tags, like its share card's |
| `src/readable/origin.ts` | `getSiteOrigin`, the server function the root route loads the site's origin with |
| `src/db/projects.ts` | Adds `listProjectsWithPage`, the projects with a page by repo, a page at a time after a repo, with `HAS_PAGE` |
| `packages/core/src/open-data.ts` | The JSON data's schema, its licence, and its page size |

- **One loader per page.** A markdown version calls the loader its page's
  server function calls, like `loadProject` or `loadPerson`, with the same
  request, and writes markdown from what it returns. So the two show the
  same things, and a page the loader says isn't there, or can't be read,
  is `404` or `503` in both. `/me` and `/admin` use `loadMePage` and
  `loadAdminPage`, which check who is signed in first.
- **Before TanStack Start.** The markdown versions, the JSON, and the text
  files are answered in `src/server.ts`, before any page renders, so they
  carry no page's HTML, scripts, or cookies. A `.md` path that names no
  page, like `/start.md`, and a path whose owner belongs to the site, asked
  for with `Accept: text/markdown`, go on to the rest of the site. So does a
  project's `.md` or `.json` path that is the HTML page of a repo named with
  that ending, since a repo's name can end in either. `ownPage` checks that
  repo with the project page's rule, only when the repo without the ending
  has no page, and an answer of null hands the request to TanStack Start.
  TanStack answers `406` to a request that doesn't accept HTML, so a path
  that is no page answers its markdown or JSON `404` itself.
- **The route list.** A test walks `routeTree`, from
  `src/routeTree.gen.ts`, and fails when a route with a component is in
  neither `MARKDOWN_ROUTES` nor `NO_MARKDOWN`. It then asks for each
  markdown version, by path and by `Accept`, and checks its status against
  the HTML page's.
- **Every word stays.** `text` keeps every word of untrusted text and
  escapes the characters that would start a construct, so a reader sees
  what GitHub or the agent wrote. It leaves plain punctuation alone, like
  `.` and `,`, where it can't start anything, so the text reads as it was
  written. A test renders each markdown version with micromark and its GFM
  extension, raw HTML let through, and checks that text written to add a
  heading, a list, a quote, a table, emphasis, a link, an autolink, an
  image, or HTML adds none.
- **The origin.** Every absolute URL, in the markdown, the JSON, the
  sitemap, `/llms.txt`, and each page's head, comes from `siteOrigin`, which
  reads `PRIMARY_DOMAIN` from the environment, or takes the request's
  origin when it is empty. No domain is in a file.
- **The head.** The root route loads the origin once with `getSiteOrigin`,
  and each route's `head` reads it from the root match through
  `routeHead`. A page's share card tags come from `cardMeta`, which the
  route passes to `routeHead`, as under Share cards below.
- **Caching.** Pages set no `Cache-Control`, so neither do their markdown
  versions, the sitemap, or the JSON. `/llms.txt` and `/robots.txt` change
  only with a deploy, and take `/start.md`'s five minutes. A signed-in
  page's markdown is `no-store`.
- **Tests.** `test/readable/readable.test.ts` walks the route tree, asks for
  every markdown version through the Worker, and checks the hidden pages,
  the escaping, the metadata, `/robots.txt` with a small matcher of its
  rules, the sitemap, every site link in `/llms.txt`, and the JSON against
  its schema, with its pages. `packages/core/test/open-data.test.ts` checks
  the schema itself. `e2e/readable.spec.ts` reads each form from the
  production build.

**The SEO and AI-agent discoverability list.** Each item, and where the
code does it.

| Item | Where | State |
|---|---|---|
| Each public page has its own title and description | each route's `head`, through `routeHead` | Done |
| Each public page names an absolute canonical URL on the primary domain | `pageHead`, with the origin from `getSiteOrigin` | Done |
| A project's and a person's canonical URL use the name as saved, and the login now | the routes' `head` | Done |
| `og:title`, `og:description`, `og:url`, `og:type`, and `og:site_name` | `pageHead` | Done |
| `og:image`, a 1200 by 630 card, with its size and alt text | `cardMeta` in `src/cards/meta.ts`, through `routeHead` | Done |
| A page that isn't there is `404`, and a route's not-found page also says `noindex`, with no canonical URL | the routes' `head`, and the loaders' `not_found` | Done |
| `/me`, `/admin`, and `/oauth/authorize` say `noindex` | their routes' `head` | Done |
| `/robots.txt` keeps crawlers off the signed-in pages, sign-in's `/auth/` and `/oauth/` paths, `/mcp`, the dev routes, the server functions, and the hour-long streams, names the sitemap, and covers no project's page | `robotsTxt` | Done |
| `/sitemap.xml` lists the public pages and each project with a page, at most 1,000 | `sitemapXml` | Done |
| Issue and person pages in the sitemap, and a sitemap index past 1,000 projects | | Not yet |
| The HTML is rendered on the server, so a crawler reads it with no script | TanStack Start | Done |
| `<html lang="en">` and a viewport meta tag | `src/routes/__root.tsx` | Done |
| A redirect domain answers `301` to the primary domain | `src/redirect.ts` | Done |
| `/llms.txt` explains the site, the MCP server, the skills, the JSON data, and the streams, and links `/start.md` | `llmsTxt` | Done |
| `/start.md` tells any agent how to set itself up | `src/start/` | Done |
| Every page has a markdown version at its path plus `.md` and under `Accept: text/markdown`, linked from its head with `rel="alternate"` | `MARKDOWN_ROUTES`, `pageHead` | Done |
| A markdown version names its HTML page as canonical in a `Link` header, and the HTML says `Vary: Accept` | `markdown` in `routes.ts`, `varyByAccept` in `src/server.ts` | Done |
| Untrusted text can't add to a markdown page | `text` | Done |
| The projects' settings are JSON under CC0, with a schema and paging | `src/readable/data.ts`, `packages/core/src/open-data.ts` | Done |
| Every feed is a plain-text stream | `src/feed/streams.ts` | Done |
| The public machine-readable answers allow any origin | `routes.ts`, `src/start/start.ts`, `src/feed/streams.ts` | Done |
| Structured data, like JSON-LD | | Not yet |

## Share cards

Each public page's Open Graph image. The rules are in
[how-it-works.md](how-it-works.md#share-cards), under Share cards, and the
40px rule in [brand/design.md](../brand/design.md#share-cards).

| File | What it does |
|---|---|
| `src/cards/cards.ts` | The four cards as trees of boxes and text: `defaultCard`, `personCard`, `projectCard`, and `mergedCard`. Each folds the names it shows with core's `foldUntrusted` |
| `src/cards/load.ts` | What each card reads, and when there is no card: `loadPersonCard`, `loadProjectCard`, and `loadIssueCard`, and `monthOf`, a UTC month |
| `src/cards/render.ts` | `renderCard`, a card as a PNG, and `measureCard`, where the renderer puts each box and line |
| `src/cards/route.ts` | The paths, and the answer to each: the PNG, `404`, `405`, or `503` |
| `src/cards/meta.ts` | `cardMeta`, the `og:image` tags a page's `head` adds |
| `src/cards/takumi.d.ts` | The renderer's types, for the parts the cards use |
| `src/db/prs.ts` | Adds `latestMergedOnIssue`, the issue's latest merged PR the site shows |

- **The renderer is Takumi,** `@takumi-rs/wasm`, a layout and drawing
  engine in Rust built to WebAssembly, under MIT or Apache-2.0, with one
  dependency of its own, `@takumi-rs/helpers`. It reads the site's own
  font files, WOFF2 with variable weights, as they are. Satori with
  resvg, the usual choice, doesn't read WOFF2, as its README says, so it
  would need a second copy of each font in another format. Takumi's
  `measure` gives back where it puts each box and line, which the 40px
  test reads. `pnpm audit` finds nothing in either package.
- **What it costs.** The WebAssembly file is 3.8 MB, 1.6 MB gzipped, and the
  fonts add about 190 kB, base64 in the Worker's code. As
  `wrangler deploy --dry-run` counts the build the deploy uses, the Worker
  grows from about 980 KiB gzipped to about 2,730 KiB. Workers Paid allows
  10 MB and Workers Free 3 MB, so it still fits a free account, with little
  room left. CPU is what needs Workers Paid. In Node, a card took 20 to 50 ms
  to draw, and the first one in a new isolate 150 to 370 ms, as it starts
  the renderer and registers the fonts. Workers Free allows 10 ms of CPU a
  request, so every card would fail there, and the sync's runs already need
  more too. [self-hosting.md](self-hosting.md) names the plan.
- **Only the Worker loads it.** `render.ts` imports the WebAssembly module
  through the package's `workerd` export, which `@cloudflare/vite-plugin`
  and the unit tests' runtime load as a compiled module. The fonts come in
  with Vite's `?inline`, as data URLs, so a card fetches nothing at render
  time. The first card an isolate draws starts the renderer and registers
  both fonts, and the rest reuse it. The pages' own code never imports
  `render.ts`, so no browser downloads any of it.
- **Its own types.** The package's types add CSS custom properties to
  React's `CSSProperties`, for every file in the app, as a module
  augmentation. `tsconfig.json` points the package's name at
  `src/cards/takumi.d.ts` instead, so the app keeps React's own types and
  the lint rules that read them. Vite bundles the package itself all the
  same.
- **The route.** `src/server.ts` hands a path shaped like a card's to
  `src/cards/route.ts`, before TanStack Start, as it does the text streams.
  Each card sits beside its page: `/card.png`, `/@<login>/card.png`,
  `/<owner>/<repo>/card.png`, and `/<owner>/<repo>/issues/<n>/card.png`.
  Each check of a path, and each 404, is the page's own: `githubLogin`,
  `repoFromPath`, and `issueFromPath`, `findPersonByLogin` and the block,
  and `hasPage`.
- **The counts.** A person's month is the person tally over the month, and
  a project's totals the project tally of all time, with `ownMerged` added
  to `merged` so the card says what the page says. `latestMergedOnIssue`
  reads the issue's claims through `claims_by_issue`, each PR, person, and
  project by key, with `SHOWN` and `HAS_PAGE`.
- **The tags.** The root route's `head` names the default card, and a
  person's page, a project's page, and an issue's page each name their own
  when they have a page to show. TanStack Router keeps the deepest route's
  tag of each `property`, so the page's card takes the default's place.
  `cardMeta` gives the full URL on `siteOrigin` on the server, and on the
  page's own origin in the browser, through `createIsomorphicFn`.
- **Caching.** A card is made on each request, as a page is, and sends no
  `Cache-Control`, as a page doesn't. Nothing caches it yet.
- **How they look.** [docs/cards/](cards/) holds each card at 300px wide,
  the width of a chat preview, drawn with made-up names.
- **Tests.** `test/cards/cards.test.ts` draws each card through the Worker
  and checks it is a 1200 by 630 PNG. It lays out each card with
  `measureCard`, with the longest login and repo name GitHub allows and
  big numbers, and fails on a line shorter than a 40px line of either
  font, a mark under 40px, or anything past the card's edge. A test of the
  check itself shows it finds text at 39px, a 30px mark, and a line past
  the edge. The rest check the words each card lays out against D1: the
  month's edges and the leaderboard's rules, the project's counts against
  its page, that a merged PR's card names only the repo, issue, donor, and
  agent, the fold, each hidden case, `404` and the default card, and the
  `og:image` tag of each kind of page.

## The sync

The tagged-issue sync and the PR job read GitHub on a schedule, with the
read-only service token. A donor's `check_pr` reads their PR with the same
token, outside the schedule, through `PrChecker`, which keeps those reads
under one global limit. Why one object: a Cloudflare rate limiter counts
per location and per key, and can't hold checks back to share a read. One
object sees every check, so it can make one query of the checks that wait,
and count the hour's reads in one place. The rules are in
[how-it-works.md](how-it-works.md#tagged-issues), under Tagged issues and
[PRs](how-it-works.md#prs).

| File | What it does |
|---|---|
| `src/sync/github.ts` | `ServiceGitHub`, which makes a job's calls with the service token, asks GitHub what is left of the budget first, counts the calls, reads the rate limit after each, and stops the run. A search counts against the search budget, though no job searches now. A stop for the budget carries when the budget starts over, which the crawler's consumer waits for |
| `src/sync/issues.ts` | The tagged-issue sync: one project's pass, the checks of the repos of the projects it reads no issues for, and the scheduled run over them all |
| `src/sync/prs.ts` | The PR job: each open PR's outcome and its follow-ups, from maintainers, review bots, and GitHub's checks and mergeable state, and whether a PR closed in the last 14 days opened again or merged. `checkClaimPrs` reads the PRs of the claims a check names the same way, a batch at a time |
| `src/sync/pr-checker.ts` | `PrChecker`, the one Durable Object for the whole site that reads the PRs `check_pr` asks for. It holds the global limits: one read at a time, at most one every 2 seconds and 300 an hour, 30 checks an hour from one donor, with both counts in its own SQLite tables, up to 50 PRs a read, 200 waiting, a PR at most once in 30 seconds, a check of a PR being read joining that read, and `CHECK_ALLOWANCE`, which leaves a tenth more of the budget than the scheduled job in `ALLOWANCES` that leaves the most. `prs.reviews_read_at` keeps when the last saved read of a PR's reviews was made, so the PR job's read and a check's that land out of order never count the same reviews twice |
| `src/sync/cleared.ts` | The job that records cleared PRs nobody recorded: each cleared claim's PRs, listed by its branch, checked as `record_pr` checks them |
| `src/sync/reopen.ts` | `reopenClaimPr`, the one way the PR job and the sync record a claim's closed PR open again |
| `src/db/follow-ups.ts` | The `follow_ups` table: what the PR job read, what the donor's tools showed, and where each follow-up stands, as a submit, `sort_follow_ups`, or a read that superseded it left it |
| `src/db/follow-prs.ts` | Follow-through's columns on `prs`: `takeLease`, `giveBackLease`, and `renewLease` for a run's lease, `countRound` for its rounds, and `listFollowFacts`, what `followThroughOf` reads of each open PR |
| `src/db/follow-through.ts` | The `follow_modes`, `pr_follow_modes`, `wakes`, and `wake_follow_ups` tables: the donor's mode for all their PRs and for one, their wakes and when each last ran, what `my_work` gave each wake, and `listStoppedWakes`, the wakes with no run for 24 hours past their interval while a PR of the donor's is open, which `start_session` and `my_work` list and `/me` can |
| `src/db/triggers.ts` | Each wake's trigger, in `wakes`, and `trigger_follow_ups`: `saveTrigger`, `removeTrigger`, and `turnTriggerOn` for `/me`, and for the PR job, `listTriggersDue`, the wakes to call and the follow-ups each is for, `takeTriggerCall`, which takes a call in one statement, and `recordTriggerCall`, its outcome |
| `src/sync/triggers.ts` | The calls to the donors' triggers after each pass of the PR job, with `sealTriggerKey` and `openTriggerKey`, which seal a key with `AUTH_SECRET` |
| `src/db/pushers.ts` | The `repo_pushers` table: who showed push access to each repo in a review, for the PR job's reads of conversation comments |
| `src/sync/scheduled.ts` | The crons, and the job each cron runs |
| `src/sync/allowances.ts` | What each job that reads GitHub with the service token may spend, in `ALLOWANCES`, and the token itself |
| `src/sync/read-now.ts` | The reads of one project outside the schedule: a maintainer's refresh, and the read an admin's approval starts |
| `src/db/syncs.ts` | The `issue_syncs` table, where each project's pass stands, when a maintainer last refreshed it, which run holds it, and whether the sync delisted it, with the projects a run checks |

- **Cron triggers.** `wrangler.jsonc` lists `*/15 * * * *` for the sync,
  `7,37 * * * *` for the PR job, `52 * * * *` for the policy crawler's
  cron job, under [The policy crawler](#the-policy-crawler), and `23 4 * * *`
  for ending the agents' connections whose grants ran out, so no two start
  in the same minute. The Worker's `scheduled` handler in `src/server.ts` hands the cron
  to `runScheduled`, which runs its job, and logs an error for a cron no job
  answers. The deploy copies the triggers as they are.
- **Ending lapsed connections, once a day.** The daily job calls
  `endEveryLapsedConnection` (`src/mcp/connections.ts`), which ends each
  connection whose grant ran out the way Disconnect does, for everyone, as
  [how-it-works.md](how-it-works.md#connecting-an-agent) says under
  Connections. It needs no service token: it revokes each token as the
  OAuth app, with `DELETE /applications/{client_id}/token`, which spends no
  budget of the service token's. `LAPSED_PER_RUN` in `src/sync/scheduled.ts`
  caps a run at 200 connections: at most 200 calls to GitHub, and about ten
  calls to D1 and KV for each, 2,000 subrequests in all, well inside the
  10,000 a cron invocation gets. When more lapse in a day, the next run
  takes the rest, and `/me` ends a person's own at once. The job revokes
  each token before it ends the connection, and leaves the row for the next
  run when GitHub fails, so an outage at 04:23 loses no token. With a
  sign-in setting missing, it tries none.
- **The service token** is the `GH_SERVICE_TOKEN` secret, a token that reads
  public data only, like a fine-grained personal access token for public
  repos with no permissions, as
  [self-hosting.md](self-hosting.md#the-token-for-reading-github) says. With
  none, no job reads anything, and the log names the secret. No person's
  token is ever used for these reads.
- **What a pass costs.** One REST call for the repo, one more for an issue
  repo apart from it, one for each 100 open issues under each tag, one
  GraphQL query for each 25 issues, and one REST call for each 100 events on
  each issue's timeline. The timelines are most of it: about one call for
  each tagged issue.
- **What a check costs.** A check of a project the sync reads no issues
  for, a paused one or an approved one it delisted, costs one REST call for
  its code repo, and one more for an issue repo apart from it. The first
  repo GitHub doesn't show ends the check, so a gone code repo costs one.
- **One list for each tag.** GitHub's issue list filter takes labels as a
  list separated by commas, and an issue has to carry every one. So each tag
  is a list of its own, with `assignee=none`, and the lists meet in code,
  which also leaves out pull requests and excluded tags. A tag with a comma in
  its name can't be listed this way.
- **One call at a time.** GitHub asks a client not to make concurrent
  requests for one user, or it may apply a secondary rate limit.
- **The budget.** GitHub counts a token's calls against its account, the
  budget [how-it-works.md](how-it-works.md#tagged-issues) gives under The
  budget, and says in the `x-ratelimit` headers of every answer how much is
  left and when it starts over. A run first reads `GET /rate_limit`, which
  GitHub counts against no budget, so it knows what is left before its
  first read. `ServiceGitHub` keeps the latest for each resource, `core` and
  `graphql`, and stops before a call when less is left than the job leaves:
  `ALLOWANCES` in `src/sync/allowances.ts`. A budget whose hour is over counts
  as full again.
- **What stops a run.** A `429`. A `403` with nothing left, a `retry-after`,
  or a message that says it is a rate limit, since GitHub's docs say a
  secondary rate limit can come with neither header. A GraphQL error of type
  `RATE_LIMITED`, or whose message says it is a rate limit, which GitHub can
  send with status 200. A `401`, a `5xx`, a failed fetch, and an answer
  that isn't JSON. Any other refusal goes back to the code that made the
  call, which knows what a `404` means there. The PR job stops on any
  refusal of its query, and ends without an error.
- **Only GitHub's answers delist a project.** `GitHubError` keeps the
  `message` of GitHub's JSON error body apart, as `bodyMessage`, which is
  null when the body was anything else. A repo read delists a project only on
  a `404` whose body says `Not Found`, a `451` with a JSON body, or a repo
  with the fields GitHub sends that says it is private or archived, or
  whose `id` isn't the one the project keeps, under
  [Repo IDs](#repo-ids). A repo read without a numeric `id`, a
  `/rate_limit` answer without GitHub's budgets, or any other `404` or
  `451`, stops the run. So a proxy, or a `GH_API_URL` that isn't GitHub's
  API, never delists or pauses a project.
- **Calls in one run.** The caps in
  [how-it-works.md](how-it-works.md#tagged-issues), under The budget, count
  the `/rate_limit` read too. Four sync runs an hour at the sync's cap come
  to four fifths of the budget, all it spends before it stops. The checks
  come out of the sync's own cap, so a run still costs at most 1,000 calls:
  the `/rate_limit` read, then one or two for each project it checks, then
  its passes. `checkCalls` in the sync's `ALLOWANCES`, in
  `src/sync/allowances.ts` with the other budget figures, starts no new
  check once the checks have made 100 calls, a tenth of the run, so the
  passes always get about nine tenths, and checks spend about 400 calls an
  hour at most.
  Each project is checked every run while they fit in 100 calls: 50 that
  keep their issues in a repo apart, or 100 that don't. Past that, each is
  checked every few runs, the one read longest ago first. The caps keep a
  run inside Cloudflare's limits, which
  [developers.cloudflare.com/workers/platform/limits](https://developers.cloudflare.com/workers/platform/limits/)
  gave on 2026-09-27: 10,000 subrequests for one invocation on the Workers
  Paid plan, calls to D1, KV, and R2 included, and 30 seconds of CPU for a
  cron that runs more often than hourly, with 15 minutes of wall time. The
  Workers Free plan allows 50 subrequests and 10 ms of CPU, so a run there
  reads little. The sync hasn't been tried there.
- **Passes.** `issue_syncs` keeps each project's pass in progress, and when
  the last whole pass finished. A resumed
  run lists the tags again, which is cheap, and skips the issues whose copy
  was saved after the pass started. A new pass starts a millisecond after
  the last one finished at the earliest, so no issue from the last pass
  counts as read in the new one. Copies are dropped by key at the end of a
  pass, when the listing is whole.
- **One run holds a project.** Before a run reads a project, it sets
  `reading_until` in `issue_syncs` to 15 minutes ahead, the longest a
  scheduled run lasts, in a statement that sets it only when no other hold is
  left, and clears its own hold when it is done. A scheduled run leaves a
  project another run holds, and a refresh answers `busy`. A run that dies
  keeps its hold until the time runs out.
- **The rooms.** The sync calls an issue room's `prOpened` and `prClosed`
  only when the linked PR it keeps for the issue changes, so a room is made
  only for an issue that gets a linked PR. The new PR goes in before the old
  one comes out. The cache keeps the PR the room was last told, so a call
  that fails is made again on the next pass. The sync leaves `prClosed` to
  the PR job only for a claim's PR in the claim's own issue's room, found by
  joining `prs` to `claims`, since the PR job closes it there and nowhere
  else. The PR job calls the room's `claimPrEnded` before it writes the
  table, for the same reason, and the room announces the outcome.
- **A claim's PR open again.** `readCopy`, which a pass and a re-read both
  use, gives the open PRs it found linked to `reopenClaimPrs` before it
  tells the room of a change. `listReopenedClaimPrs` in `src/db/prs.ts`
  finds, in one query, the claims on the issue whose own PR is among them
  and recorded closed, by the name `asRecorded` gave each, below. Each goes
  to `reopenClaimPr` in `src/sync/reopen.ts`, which the PR job uses too,
  under The PR job below. An issue with no linked PR costs no query.
- **A claim's PR after a rename.** GitHub gives a PR under its repo's name
  now, and `prs` keeps the name it was recorded with. So `readCopy` first
  passes the links to `asRecorded`, which gives each claim's own PR on the
  issue back as `prs` has it. `listRecordedClaimPrs` finds those by the
  claim's project and the PR's number. `RepoNames` leads from either name
  of a repo to the one the project keeps. The number alone isn't enough,
  since a separate issue repo can have a PR with the same one.
- **Which PRs count** is under Linked PRs in
  [how-it-works.md](how-it-works.md#tagged-issues), and why is in
  [spec §6](specs/v1.md#6-issues-and-claims). GitHub gives a PR's base
  repo, where it is open, so a PR from a fork counts when it is aimed at the
  project. The read of each repo before a pass gives its `full_name` as
  GitHub has it now, which the pass adds to the names a PR's repo can match,
  so a rename doesn't drop the project's PRs.
- **The code repo's language.** The read of the code repo before a pass
  gives its `language`, which `setProjectLanguage` keeps in
  `issue_syncs.language` for ranking suggestions. It costs no call of its
  own.
- **The code repo's description** comes from the same read.
  `setProjectDescription` keeps it in `issue_syncs.description`, folded by
  `foldRepoDescription` in core, for the projects list.
- **Delisting** writes the mark first, `issue_syncs.delisted` with the
  reason `delistedReason` in core gives for what GitHub showed, through
  `setDelisted` in `src/db/syncs.ts`, so the page is hidden
  even when the pause doesn't land. Then it pauses an approved project with
  `setProjectStatusFrom`, the compare-and-set #55 added, with `changed_by`
  null, which the maintainer's `pause_project` reads as a pause only an
  admin can lift. It tries three times, and stops as soon as the project
  isn't approved. A read that finds both repos public and open clears the
  mark, in the same statement that keeps `repos_read_at`. GitHub answers a
  REST call to a renamed or moved repo's old name with a redirect, which
  `fetch` follows.
- **The mark sits beside the status** of a paused project. Taking over a
  maintainer's pause would make it the admins' to lift, by `resumableBy`,
  add a status change the maintainer didn't make, and need an admin to
  bring the page back once the repo is public again. The mark changes
  nothing a person set, adds nothing to the status history, and comes off
  by itself. The approved case moved onto it too: `hasPage` no longer reads
  a pause with no person as hidden, so one column says whether what was
  cached shows. The pause of an approved project stays, since it keeps the
  status history and the admin's say over the claims. Neither writes a feed
  event, since only issue rooms make those.
- **Resuming** leaves the mark, so the gap between a resume and the next
  run shows nothing cached. Two paths resume a project, the maintainer's
  `pause_project` and the admin's `admin_pause_project`, and no site form
  pauses or resumes a project. Neither reads the repo for the mark: the maintainer's
  asks GitHub only for their role, with their own token, and the admin's
  asks nothing. The first check after a resume pauses the project again
  when the repo is still gone, or takes the mark off when it isn't. Only
  the service token sets or clears the mark, so no person's token is
  used on anyone else's behalf.
- **The checks** come first in a run, before the passes, from
  `listProjectsToCheck` in `src/db/syncs.ts`: every paused project and every
  approved one delisted, off the do-not-list, ordered by `repos_read_at`,
  never read first. A pass reads the repos of an approved project anyway,
  so an approved project that isn't delisted isn't checked. A refusal about
  one project skips its check, and the next run tries it again. A check
  holds no project, since it only reads the repos, sets the mark, and
  pauses through the compare-and-set.
- **The PR job** reads 50 PRs in one GraphQL query, each by its repo and
  number, with one fragment for what it reads of each: the state and its
  times, the author, the 10 newest reviews that aren't pending or
  dismissed, by `reviews(last:, states:)`, and the first 10 comments on
  lines of each, by `comments(first:)`, the 30 newest comments in the
  conversation, by `comments(last:)`, and the head's checks, by
  `commits(last: 1)` and its commit's `statusCheckRollup`, with the first
  100 of its `contexts`. It reads each connection's `totalCount`, each
  review's `authorCanPushToRepository`, and the PR's `headRefOid`,
  `baseRefOid`, `baseRefName`, and `mergeable`, which are fields and cost
  nothing. GitHub counts a query's points from the connections it asks
  for, each times the `first` or `last` of the ones it sits in, divided by
  100: 50 for the reviews, 500 for their comments, 50 for the
  conversation, 50 for the commits, and 50 for the checks, so 700, or 7
  points for 50 PRs, where the reviews alone cost 6 and the state alone
  cost one. A connection's own `first` or `last` adds nothing, so reading
  100 checks costs what reading 10 would. The nodes come to at most
  12,050, inside GitHub's 500,000. Reading it all in the same query makes
  no call of its own, so the job's cap on calls and its share of the
  budget stay as they were.
- **Who counts.** The author's `__typename` says whether a reviewer is a
  bot: `Bot` is a GitHub App's account, and an app writes on a repo's PRs
  only where it is installed, so it counts as the repo's review bot, with
  no push access asked. GraphQL gives its login with no `[bot]`, as the
  GitHub fake does, and the follow-up keeps it so, with `author_kind`
  `bot`, and the tools add `[bot]`. A user account whose login ends in
  `[bot]` counts for nothing, by `personOf`. The query asks for no
  `authorAssociation`, since GitHub gives it for the reader, and a comment
  on a line needs no author of its own, since a review's comments are its
  author's. Each run's log line counts the reviews it left out for no push
  access, by `withoutPushOf`, since whether GitHub gives the field for a
  private member to the service token isn't checked.
- **Conversation comments** show no push access. Once a batch's query
  answers, and before it handles each PR, the job saves every person whose
  review in the batch showed push access to the PR's repo to
  `repo_pushers` with `savePushers`, which also drops what no read saw in
  90 days, then reads the repos' logins with `listPushers`: two calls to
  D1 a batch. A comment counts as a maintainer's when its author is there,
  or owns the repo by the owner in its name. The log line counts the
  comments it left out from people who aren't the PR's author or a bot, by
  `conversationLeftOutOf`, as it counts reviews, each time a read takes
  one.
- **One conflict at a time.** The base's SHA is in a conflict's ID, and
  the fake's `baseRefOid` follows the base branch, which GitHub's docs
  don't settle. So `saveFollowUps` writes no conflict while another on the
  claim isn't settled, and a base that moves on under the same head adds
  none for the same conflict, and keeps the one there, with its state.
- **Checks and a conflict that come back.** The ID of checks is the head,
  so a branch that goes back to an earlier head reads the same ID again.
  `saveFollowUps` is an `INSERT ... ON CONFLICT DO UPDATE` whose `WHERE`
  takes only checks or a conflict settled as `superseded`: they open again
  with the new read's text and times, shown to no one. In the same batch it
  deletes their rows in `wake_follow_ups` and `trigger_follow_ups` given or
  called before the read, so each wake reports them, and each trigger is
  called for them, as new. One a run sorted, or a submit settled, stays as
  it is.
- **Reads out of order.** `supersedeFollowUps` also sets `prs.head_read_at`
  to the newest read's time it was given, in the same batch. `saveFollowUps`
  takes the time the read was made, and writes no checks or conflict when
  `head_read_at` is later, so an older read that lands after a newer one
  can't add checks or a conflict as open that the newer read found gone.
  Checks and a conflict store that time as `read_at`, where reviews store
  the save's, so a read that saves after a newer read started, and before
  the newer one supersedes, is still taken by it: both compare when their
  reads were made. A
  review or a comment it read is still saved, by its ID.
- **Superseding.** Once a batch's query answers, and before it saves any
  follow-up, `supersedeFollowUps` settles as `superseded` what the batch's
  reads replaced, in one `UPDATE ... FROM json_each` for the whole batch:
  one call to D1 a batch. For each open PR the read gave a head, by
  `headReadOf`, it takes the checks for any other head, every conflict
  when `mergeable` is `MERGEABLE`, and a conflict for another head when it
  is `CONFLICTING`. `UNKNOWN` takes no conflict. It takes only follow-ups
  that aren't settled and whose `read_at` is at or before the read, so a
  check and the PR job that read the same PR at once, landing out of
  order, never supersede what the newer read stored. The log line counts
  them as `superseded`. The batch's second statement records each read's
  time in `prs.head_read_at`, keeping the later one.
- **Checks and conflicts.** The head's checks come from the last of
  `commits(last: 1)`, as GitHub's CLI reads them for `gh pr checks`, and
  count only when that commit is `headRefOid`. A head whose `statusCheckRollup.state` is
  `FAILURE` or `ERROR` is one `checks` follow-up, known by `headRefOid`.
  Its text is the state and the names of up to 10 failing contexts, in
  GitHub's order: a check run that ended `FAILURE`, `TIMED_OUT`,
  `CANCELLED`, `STARTUP_FAILURE`, or `ACTION_REQUIRED`, and a status of
  `FAILURE` or `ERROR`. Its link is the PR's checks for that head. A PR
  `mergeable` gives as `CONFLICTING` is one `conflict` follow-up, known by
  `headRefOid:baseRefOid`. Both take the read's time as when they were
  written. `ON CONFLICT DO NOTHING` keeps a head's checks, and a head and
  base's conflict, to one follow-up however often the read finds them. A
  follow-up for an older head's checks, or for a conflict GitHub no longer
  shows, settles as superseded, under Superseding above. How GitHub shows a workflow run that
  waits for a maintainer's approval isn't checked yet, and
  `ACTION_REQUIRED` counts as failed until it is.
- **PRs closed in the last 14 days.** `listClosedPrsSince` reads, through
  `prs_by_closed`, each PR recorded closed without merging in the last 14
  days, `REOPEN_WINDOW_MS`, and the job reads them in the same queries,
  after the open PRs, each with the fragment `State`, its state and times
  alone. That asks for no connection, so it adds no points, and a query
  holds only the fragments its PRs use, since GitHub refuses one that goes
  unused. A PR open again goes to `reopenClaimPr` in `src/sync/reopen.ts`,
  the one way the job and `readCopy` both record it: the room's
  `claimPrReopened`, then, only when that says `reopened`, `setPrState`
  records it open. One merged since is then recorded merged by
  `recordEnd`, the job's one way to record a PR's end, so it is announced,
  counted, and offered like any merge. The cost: a run makes one more query
  for each 50 PRs past a multiple of 50 in the two lists together, at one
  point each. The closed PRs come after the open ones, so a run that has to
  stop cuts them before any open PR, and the reads of issues due again come
  after both, so it cuts those first, which takes thousands of PRs within
  the job's 100 calls. At 50 closes a day, the 700 PRs of the 14 days take
  14 queries, about 14 points, of the job's 100 calls.
- **Calling triggers** is `callTriggersAfterPass` in
  `src/sync/triggers.ts`, which runs on the PR job's cron after the job,
  and before the job that records cleared PRs. It never throws, so a slow
  or broken trigger can't stop the next job, and its log line gives counts
  alone. `listTriggersDue` finds every wake to call in one D1 query, by
  the rules under PRs in docs/how-it-works.md, those called longest ago
  first, up to 51, so the log can say more wait. Each of the first 50 is
  taken with `takeTriggerCall`, one `UPDATE ... RETURNING` that records
  the call and counts it on the UTC day only while the trigger may be
  called, so two passes at once never both call one. The call goes 10 at
  a time, with `redirect: 'manual'` and a 5-second timeout, to the stored
  URL only once `checkTrigger` passes it again for its harness. A URL that
  no longer fits, as one saved before a pattern changed, isn't called, and
  turns the trigger off as `gone`. `recordTriggerCall` records the outcome
  on the trigger the call was made for, by `trigger_saved_at`, so a
  trigger saved again meanwhile keeps its own. A call that times out
  counts a failure, and also records its follow-ups in
  `trigger_follow_ups`, as one that started a run does. The harness may
  have started the run before the 5 seconds ran out, and Claude Code's
  routines API takes no idempotency key, so calling again could start a
  second run. A follow-up that comes after it brings the next call. A call D1 fails on is logged and counted as not
  recorded, and the other calls go on. Its follow-ups go with a later
  call. Saving a trigger again, or turning it on again, keeps a `429`'s
  hold. The cost: no call to GitHub. One D1 query a pass, and
  for each call, one `UPDATE`, one fetch to the donor's harness, and one
  batch of two statements, so at most 50 fetches and about 150 D1 calls
  a pass, which take at most about 25 seconds when every call waits its 5
  seconds. A pass with no trigger due makes the one query. The run each
  call starts spends the donor's tokens in their own harness, as any
  scheduled run does.
- **Recording cleared PRs** is `recordClearedPrs` in `src/sync/cleared.ts`,
  which runs on the PR job's cron right after it, with its own
  `ServiceGitHub` and `ALLOWANCES.cleared`, 100 calls. Each cleared claim
  with no PR recorded costs one REST read a run: the code repo's PRs listed
  by the claim's branch as `owner:branch`, open and closed, up to 100. With
  the rate limit check, a run reads 99 claims at most. The claims come from
  the submissions table, the ones read longest ago first by
  `cleared_checked_at`, then the oldest clearance, while the claim waits
  for review and for a day after its 7 days ran out, so a PR made in time
  is found on a later run. A read GitHub refuses, other than a rate limit,
  stops that claim alone, and a room or D1 failure while recording does
  too. The two jobs on this cron make at most 200 calls to GitHub
  together. A PR the claims table mirrors from a room and the PRs table
  lacks is added to the PRs table first, with no read. The PR's base repo's default
  branch comes with the listed PR, so the job reads nothing else. The
  first PR that passes `pullMismatch` is recorded through `recordPull`, the
  same way `record_pr` records one, with GitHub's `created_at`. The list
  follows a rename, so each PR's base repo is the code repo by the name
  GitHub gives it now. With no claim cleared, the job makes no call.
- **Reading an issue again** when a claim's PR closed without merging is
  `rereadIssue` in `src/sync/issues.ts`, which the PR job calls with its own
  `ServiceGitHub`, so its calls count in the job's run: one REST read of
  the issue, then for an issue still open and tagged, one GraphQL query for
  its closing references, one REST read of the issue repo when GitHub gives
  it another name and one of the code repo when it is a separate repo, and
  one timeline page or more, the reads a pass makes of an issue. When
  either repo comes back unlisted or replaced, the reread leaves the copy
  alone for the next pass. `keptIssue` is the one rule for which issues a
  pass keeps, which the pass's lists and this read share, and `readCopy`
  the one way a pass reads an issue's linked PR and tells its room. The
  read holds the project, as a scheduled run does, and skips a project
  another run holds, so the two never write the same copy at once. A
  skipped read, and one a stop or a refusal cut short, stays in
  `prs.reread_due`, and each later run tries it again, after reading the
  open PRs, until `rereadIssue` says every copy asking for help was read.
  One that returned false gets `prs.reread_failed_at` from `rereadFailed`,
  so `listRereadsDue` puts it behind the reads that never failed. One a
  stop cut short keeps its place, since it was the run that ran out. A pass
  in progress skips the issues it read earlier in the pass, so it can't be
  counted on to read the issue again.
- **A maintainer's refresh** is `project_status` with `refresh`, or "read
  issues now" on the project's settings page. It runs inside the MCP call
  or the page's post, so it gets few calls, under The budget in
  [how-it-works.md](how-it-works.md#tagged-issues). `takeRefresh` records
  the refresh and takes the hold in one statement, only when no refresh
  started in the last 10 minutes and no run holds the project, so two
  refreshes at once make one read. `issue_syncs.refreshed_at` counts only
  refreshes, so a scheduled run never makes a refresh wait.
- **A read on approval** is `readOnApproval` in `src/sync/read-now.ts`.
  The admin actions in `src/admin/actions.ts` call `startReadOnApproval`
  wherever one leaves a project approved. `listFromPolicy` calls it for a
  new listing and for a listing again, and the approvals of a crawler find
  and of a policy change go through `listFromPolicy` too. So do a
  registration's approval and both of an admin's resumes. A maintainer's
  resume in `src/mcp/maintainer.ts` doesn't call it, since the maintainer
  has `refresh`.
- **What the read checks.** `startReadOnApproval` hands the read to
  `waitUntil` from `cloudflare:workers`, so the action answers at once and
  the read goes on after. It catches every error, so a read that fails
  can't fail the action. The read checks the project again when it starts:
  approved, off the do-not-list, and no `issue_syncs.read_at`, which a pass
  sets only when it finishes. So a project whose reads never got through,
  like the ones approved while the service token had expired, is read on
  its next approval, resume, or listing again. One the sync read before is
  left to the sync. The read takes the hold with `holdProject`, as a
  scheduled run does, and `readHeld`, which a refresh uses too, runs
  `syncProject` and lets go of the hold in `finally`. It spends
  `ALLOWANCES.approval`.
- **Why `waitUntil`, and not a queue.** The read is one project's, made
  once in its life, and needs nothing a queue gives: no retry, since the
  next scheduled run reads what it missed, and no wait for the budget,
  since a read that stops leaves its pass in progress for the sync. A new
  queue would be one more resource to deploy, and its consumer would run a
  second or more after the send. `waitUntil` runs the read right after the
  answer. `readsOnApprovalSettled` settles once every read started has,
  for the tests, under [Tests](#tests).
- **One read at a time.** An admin's agent can approve many projects in a
  few seconds, and their reads side by side would make many calls a second,
  against GitHub's advice of one at a time and its secondary limits. So the
  reads on approval in one isolate take turns: `takeTurn` looks every 200
  ms whether `readingUntil` has passed, and a read takes the turn by
  setting it to its own deadline, 20 seconds after its approval. Each
  request waits on its own timer. Awaiting the promise of the read before
  it would tie the read to another request's context, which the runtime
  cancels when that request's time is up. A read cancelled before it lets
  go of the turn stops counting once its deadline passes. Reads in other
  isolates can still run side by side, as a refresh and a scheduled run
  can.
- **Why 200 calls and 20 seconds.** A Worker runs for 30 seconds after it
  answers, shared by everything one request hands to `waitUntil`, and then
  cancels what is left, as
  [developers.cloudflare.com/workers/runtime-apis/context](https://developers.cloudflare.com/workers/runtime-apis/context/)
  gave on 2026-11-05. An action starts at most one read. The read stops
  itself before a call once 20 seconds have passed since its approval, by
  `maxMs` in its allowance less the time it waited for its turn. A timeline
  read takes a few tenths of a second, so 20 seconds is about 50 to 100
  calls, and the cap of 200 calls is for a GitHub that answers fast. That
  reads a project of about 150 tagged issues whole, where a refresh's 60
  calls read about 50, and the sync's next run reads the rest of a bigger
  one.
- **A hold of a minute.** `APPROVAL_HOLD_MS`, a minute, covers the 20
  seconds of reading and the runtime's 30, with a margin. A call to GitHub
  has no timeout of its own, so a call that hangs can outlast the 30
  seconds, and the runtime then cancels the read before its `finally` lets
  go of the hold. A hold of the scheduled run's 15 minutes would then keep
  the next scheduled run off the project, and make a refresh answer
  `busy`. A minute frees it for the next run.
- **What it spends.** It leaves a fifth of the hour, where the sync stops,
  so the sync and the reads on approval together never go below a fifth,
  and the PR job and the others keep their shares. A read cut short saves
  the next scheduled run the issues it read. A read that finishes its pass
  saves it nothing: the next run starts a new pass, which reads the issues
  again, as every pass does. That costs about a call for each tagged issue,
  once for each project an admin approves, well inside the sync's own 1,000
  a run.
- **The log.** Each run logs one line, with what it read, what is left of
  the budget, the projects another run held, how many projects it checked
  and which of them it delisted, and every open PR it found linked to the
  issues it read, each counted once for each issue, by the ways it was
  found. It counts the PRs in other repos apart.

### Open question 7: finding linked PRs

[Open question 7](specs/v1.md#open-questions) asks how reliably GitHub's
closing references and timeline cross-references find the PRs linked to an
issue, including PRs that mention it without closing it. This is what
building the sync showed, from GitHub's docs and the GitHub fake. It isn't
measured on real GitHub yet. The run logs are how to measure it.

- **Closing references** come from GraphQL's
  `Issue.closedByPullRequestsReferences`, which GitHub documents as the open
  pull requests referenced from the issue. It takes `includeClosedPrs`, and
  `userLinkedOnly` and `excludeUserLinked`, so it holds PRs someone linked by
  hand in the issue's Development box as well as PRs whose description
  closes the issue with a keyword. GitHub's docs say a keyword links only
  from a PR's description, and only on a PR aimed at its repo's default
  branch. A keyword in a commit message closes the issue when the commit
  merges, but links no PR. A keyword is read as the description is now:
  edit it out, and the PR is no longer linked. So closing references miss a
  PR that mentions the issue without a keyword, one aimed at another branch,
  one whose keyword is only in its commits, and a keyword with a typo.
- **Cross-references** come from the REST timeline's `cross-referenced`
  events, which the issue events API doesn't have. GitHub adds one when an
  issue or PR mentions the issue, so the sync keeps only those whose source
  is a PR. Each event carries its source issue, with its state and, for a
  PR, when it merged, so one read of the timeline says which PRs are open.
  The timeline is paged, 100 events at a time, and is the costliest read: at
  least one call for every tagged issue. GraphQL's `Issue.timelineItems`,
  with `CROSS_REFERENCED_EVENT`, could read the same events for 25 issues in
  the query that reads their closing references, with each PR's state read
  as it is. That would cut a pass to about one call for every 25 issues. The
  sync reads the REST timeline today. A run's timelines share its cap of
  1,000 calls with its first question to GitHub and its checks of the repos
  of the projects it reads no issues for, up to about 101 calls together,
  so about 900 go to the passes.
- **Together.** A PR with a closing keyword in its description is found both
  ways, since the keyword is a mention too. A PR linked by hand that never
  mentions the issue is found only as a closing reference. A PR that only
  mentions the issue, or aims at another branch, is found only as a
  cross-reference. GraphQL's `CrossReferencedEvent` also has
  `willCloseTarget`, which says whether the source closes the target when it
  merges. The REST event doesn't, and the sync doesn't read it.
- **Other repos.** Both ways find PRs in any repo, and a closing keyword in
  another repo's PR closes the issue when it merges. The sync drops them,
  since [spec §6](specs/v1.md#6-issues-and-claims) counts only a PR in the
  project's code repo or its issue repo.
- **The choice.** Both ways link a PR in the project's repos, so a PR there
  that only mentions an issue closes it to new claims. That errs toward not
  sending another agent to an issue someone is working on, and a person who
  wants the issue can still open a PR. Each copy records the ways its PR was
  found. Each run logs every open PR it found linked to each issue it read,
  counted by a closing reference only, a cross-reference only, and both
  ways, and the PRs in other repos apart, so staging's logs can show how
  often each way finds what the other misses, and whether mentions close
  too many issues.
- **Not checked on real GitHub yet,** since GitHub's docs don't say. The
  fake answers the first as the PR is at the read, and keeps the event.
  - Whether a cross-reference's source is the PR as it is at the read, or as
    it was when it mentioned the issue. That decides whether a closed PR
    drops out.
  - Whether the event goes when the mention is edited out.
  - Whether a mention from a repo the service token can't see is hidden from
    it.
  - Whether the source always carries `repository`. The sync falls back to
    `repository_url`.

## The policy crawler

The crawler reads the repos admins seed, the model reads their docs, and
the ones whose docs welcome AI help go in the admin queue as crawl
candidates. The rules are in
[how-it-works.md](how-it-works.md#the-policy-crawler).

| File | What it does |
|---|---|
| `src/crawl/producer.ts` | The cron job: queues the seeds that are due and the listed projects due for their weekly read. It makes no call to GitHub |
| `src/crawl/queue.ts` | The crawl queue's consumer: reads each batch, and stages each repo's docs for the model |
| `src/crawl/reads.ts` | What the consumer reads from GitHub: each repo's facts and folders, its files, its labels, and its pull request settings |
| `src/crawl/rules.ts` | The word list: the sentences that name AI, for the admin's net and the reader's fingerprint, and the sentence and paragraph scan the reader's checks use. It decides nothing |
| `src/db/seeds.ts` | The `crawl_seeds` table, the seed list |
| `packages/core/src/crawl-priority.ts` | Strict input and stored evidence schemas, action-clock validation, and pure qualification rules |
| `src/crawl/reread.ts` | The weekly read of a listed project: the pull request check, then the docs staged for the model, and `compare`, which `src/crawl/decide.ts` uses to act on the reading |
| `src/crawl/decide.ts` | What the model reader decides: a seed's find, and a weekly reading's policy change, second reading, or pause |
| `src/crawl/pause.ts` | The pause the crawler makes on its own, and its reasons |
| `src/crawl/auto-approve.ts` | Checking the waiting finds and policy changes on their own, after the reader's hourly run: approving or applying what passes through the same approval as `admin_decide` in `src/admin/actions.ts`, holding the rest out of the queue, and checking what was held 30 days ago again |
| `src/crawl/fingerprint.ts` | What the fingerprints share: the rules' last version, which the reader's versions count up from, and the words a fingerprint hashes |
| `src/db/rereads.ts` | The `policy_reads` and `policy_changes` tables: where the weekly reads stand for each listed project, and the policy changes in the admin queue |
| `src/crawl/reader/` | The model policy reader's core: the requests, the output schemas, the checks on what the model points at, the tier it works out, the mapping onto `PolicyReading` and the settings, the outcome fingerprint, the price table, the docs hash, and the day's budget with its shares. It makes no network calls |
| `src/crawl/model.ts` | The crawl consumer's half of the model reader: decides whether the model reads a repo's docs, and stages its files and labels in D1 |
| `src/crawl/batches.ts` | The model reader's hourly run: collects the batches that ended by `custom_id`, checks and keeps each reading, drops what kept failing for 7 days, and sends what is pending as one batch, inside the day's budget. A find's label check goes in the batch after its reading |
| `src/db/reader.ts` | The model reader's tables: the last reading of each repo, the pending readings and their staged files, the batches in flight, each day's spend, and the reader's state between runs |

- **A cron fills a queue, and the queue's consumer reads.** The cron job,
  at 52 minutes past each hour, reads only D1 and sends to the queue. The
  consumer makes the GraphQL and REST reads, with its own `ServiceGitHub`
  and its allowance, `crawlRead`, in `ALLOWANCES` in
  `src/sync/allowances.ts`. A batch holds 10 repos, which keeps its GraphQL
  queries small. The consumer's `max_concurrency` of 1 keeps it to one
  batch at a time, since GitHub asks a client not to make concurrent
  requests for one user.
- **Verified seed evidence.** Migration `0015_crawl_priority.sql` adds nullable
  JSON to existing seeds. `admin_seed_repo` validates research facts and
  stamps the authenticated admin's GitHub ID. It fetches no arbitrary URL.
  `saveSeedEvidence` upserts or clears that JSON. It keeps the handling
  history unless `due` asks for the seed to be due, as `admin_seed_repo`
  does for any seed but a waiting find's. Its SQL write checks the
  do-not-list too. A waiting candidate with
  no seed gets a handled `proposed` seed, so saving evidence queues no read.
- **Qualification before the limit.** `listSeedsToHandle` receives the
  producer's clock. SQL ranks qualifying evidence before `LIMIT`, then
  orders each group by `added_at` and repo name. Stored UTC times are
  canonical, so SQL's inclusive comparisons match the core's 30-day checks
  and 90-day publication window. Date-only publication starts at UTC
  midnight. Unknown role or activity leaves a seed in the ordinary group.
- **Admin detail.** `candidateItem` reads the repo's seed and uses the core's
  pure qualifier at the queue reader's clock. `/admin` and MCP candidate
  detail display the evidence and current status. Notes render as text, and
  MCP text quotes notes as JSON data. The queue comparator, pagination, and
  cursors remain chronological. Public project records contain no evidence.
- **Why these shares and caps.** The crawl is the job that can wait
  longest, so its consumer leaves the most for the others: it stops while
  less than three fifths of an hourly budget is left, 500 above where a
  maintainer's refresh stops. Its cap of 60 calls covers a run of 5
  batches, about 3 queries each and 2 calls for each repo staged, with room
  left.
  The cron job queues at most 500 seeds a run, about 150 GraphQL points of
  reads, and at most 500 listed projects for their weekly reads, about 150
  GraphQL points and 500 REST calls.
- **Seeds, monthly.** `listSeedsToHandle` gives the seeds never handled,
  and the ones handled `SEED_EVERY_MS`, 30 days, ago or more whose repo is
  no project and has no find waiting, in one query. `markSeedsHandled`
  writes the time and outcome only for a seed that is due at that time, so
  two runs at once keep the first one's. The cron job sends a run's seeds,
  then marks them handled, so a crash between the two queues them again.
  The consumer inserts a candidate once and checks its skips again.
- **Queue order.** The queue is FIFO. Existing messages keep their place.
  A time estimate for a newly seeded repo needs the current backlog.
- **What a batch reads.** One GraphQL query for all its repos: each one's
  `nameWithOwner`, whether it is archived or private, its stars, when it
  was made and last pushed, its default branch and the commit it points
  to, its owner's `createdAt` through `... on User` and
  `... on Organization`, and the listings of its root, `.github/`, `docs/`,
  `PULL_REQUEST_TEMPLATE/`, `docs/PULL_REQUEST_TEMPLATE/`,
  `.claude/skills/`, and `skills/`, each entry with its `mode` and `size`.
  The listings of `.github/` and the skills folders go one level deeper,
  for the template folders and each skill. Then one query for each 50
  files and folder checks, about two for a batch of 10, each an
  `object(expression:)` alias with `<commit>:<path>` as a
  variable, so every file is read at the commit the first query named. It
  asks for each file's `text`, `isBinary`, and `isTruncated`, and for each
  listed folder's `oid` at that commit, to check that the first query
  listed that commit. The folders and names come from
  `src/projects/docs.ts`, which a proposal uses too. Beyond them it reads
  each text file in the root, `.github/`, and `docs/` with `ai`, `llm`,
  `llms`, or `genai` among the parts of its name, as an AI policy file,
  and `config.yml` among the issue templates. A repo staged for the model
  costs more: `GET /repos/{owner}/{repo}`, since GitHub's GraphQL doesn't
  give who can open pull requests, checked with the `whyNotEligible` an
  admin's listing uses, then its labels, 100 to a query, each with its
  description and `issues(states: [OPEN]) { totalCount }`.
- **No verdict on what it can't read.** `readRepos` and `readFiles` say
  why a repo can't be read whole: a file over the size limit, a symbolic
  link by its mode, `0o120000`, more templates, skills, or files named for
  AI than it reads, no text or a NUL character, or a folder whose `oid`
  differs at the commit.
  The consumer counts such a repo as `unreadable_docs`, logs why, and
  stages nothing for the model. A symbolic link in a folder the crawler doesn't list,
  like a linked `.claude/`, isn't seen, so a skill behind one is not read.
- **Errors, repo by repo.** GitHub puts each error at the path of the
  alias it came from, like `r3`. A `NOT_FOUND` at a repo's own alias means
  GitHub doesn't show it, and it is left out as not public. Any other error
  at a repo's alias, in the listing, the files, or the labels, fails that
  repo alone, which goes back to the queue by itself, since the file GitHub
  didn't give could be the one that bans AI. An error at no repo's alias
  fails the batch.
- **Retries.** A budget stop, a rate limit, or the run's 60 calls running
  out send the repos a batch hasn't finished back with `send({ repos },
  { delaySeconds })` on `CRAWL_QUEUE`, and acknowledge the batch, so the
  wait uses none of its tries. A stop for the budget carries when the
  budget starts over, from GitHub's `x-ratelimit-reset` or `retry-after`,
  in `SyncStopped.resetAt`, and the wait runs to then. A repo GitHub failed
  on is sent back alone. A batch of one repo that fails, any other stop,
  and any other error ask for the batch again with `retry({ delaySeconds
  })`, which takes a try. Each wait is an hour at most, and `max_retries`
  is 90, so the last retry comes inside the 4 days a queue keeps a message
  by default, as for the feed. When sending back fails, the batch is asked
  for again. The repos a batch staged before it stopped are done, and
  aren't sent back. A GitHub error on a repo's labels, as staging reads
  them, sends that repo back alone too.
- **Only candidates, and pauses.** A find is written with `addCandidate`
  alone, from the model's reading in `src/crawl/decide.ts`, whose insert
  checks the do-not-list in the same statement. A weekly read writes a
  pause that names no one, through
  `setProjectStatusFrom`, and the tables in `src/db/rereads.ts`. Nothing in
  `src/crawl/` creates a project, saves its settings, or writes any other
  status, which a test checks.
- **Requested repos ride the crawl queue.** The cron job queues the repos
  `listRequestedToRead` in `src/db/requested-reads.ts` gives, at most 5, in
  a message whose `requested` gives each one's GitHub repo ID, and records
  them with `markRequestedRead`. The consumer hands such a message to
  `crawlRequested` in `src/crawl/queue.ts`, which reads each repo's name
  now from `GET /repositories/{id}`, then calls `crawlRepos` with those
  names and the `requests` share. A repo sent back keeps its ID.
- **Weekly reads ride the crawl queue.** The cron job queues the projects
  `listProjectsToReread` gives, in messages with `reread: true`, before its
  search, and records `policy_reads.queued_at` with `markRereadsQueued`.
  The consumer hands such a message to `rereadRepos` in
  `src/crawl/reread.ts`, and sends one back marked the same way, so the
  budget, the retries, and the dead-letter queue work as for a crawl. It
  adds no cron, queue, or binding.
- **The same reads.** `rereadRepos` calls `readRepos` and `readFiles`, as
  `crawlRepos` does, and `readRepoFacts` in `src/crawl/reads.ts` for the
  REST answer, which `whyNotListable` now reads through too.
- **The fingerprint.** `readerFingerprint` in
  `src/crawl/reader/fingerprint.ts` hashes with SHA-256 a JSON object of
  what a model reading decided: the tier, the conditions, the reserved and
  only label names, the trailer, the CLA link, whether there is a vouch
  file or a canary, and the words of each passage the word list keeps that
  names AI, sorted. It keeps a string like `v8:` and 64 hex digits, and
  none of the text. `READER_FINGERPRINT_VERSION` goes up with every reader
  version. `compare` in `src/crawl/reread.ts` reads a fingerprint of
  another version as a new baseline: it keeps the new one, so a new reader
  sends no listing back to the queue for what it read. A welcome that moved
  to another file still sends its listing back, since `welcomeMoved` reads
  that from the linked file. A move an admin rejected, kept in
  `policy_changes` with the link the listing had, stays out. For a listing
  made from a policy, by hand or from a find, it still pauses on a move into a ban, read from
  `policy_reads.model_banned`, which no version touches. So a new reader
  can pause a listing it reads as a ban, and an admin reviews the pause,
  since a missed ban is the worse error. A registered project takes the
  new reader's ban as it takes one at its first read, and isn't paused.
  Hashing the files whole would send a listing back for every build step
  added to its CONTRIBUTING. Hashing the quote and tier alone would miss a
  new condition, like a CLA, and a new sentence that names AI, which the
  model can misread, and which an admin reads when a change comes back.
- **Who can open pull requests is read each week,** in one REST call,
  since GitHub's GraphQL doesn't give it. The sync reads the same REST
  answer for each approved project every 15 minutes, and doesn't look at
  those fields. Reading them there would catch a change sooner at no cost,
  but would give the sync a second kind of pause.
- **Archived is the sync's.** A weekly read that finds the repo archived,
  private, or gone, by GraphQL or REST, does nothing more. The sync's own
  read sets the mark and pauses, so the reason, the mark, and the pause
  come from one place.
- **A pause on a move into a ban.** `policy_reads.model_banned` keeps
  whether the last reading was a ban, beside its fingerprint, and
  `compare` reads a move into one only when this reading is a ban and that
  one wasn't, across a change of the fingerprint's version only for a
  listing. The pause waits for a second reading that agrees, under
  `src/crawl/decide.ts`. A hash that changed while the docs
  stay a ban pauses nothing, so an admin's resume and a first read's ban
  stay as they are.
- **A find behind a listing.** With no read kept, `compare` pauses on a ban
  only for a listing made from a crawler find, since the find read its
  docs as a welcome. `hasApprovedFind` in `src/db/candidates.ts` asks
  whether an admin approved a find of the repo, since approving one lists
  it, and no project is deleted. Only a listing's first read asks. A
  listing made by hand, and a registered project, take a ban at their
  first read as it is, and `policy_reads.model_banned` keeps it.
- **A ban's pause takes over any pause.** `pauseForCrawler` with
  `anyPause` lands on an approved or a paused project, whoever paused it,
  through the compare-and-set, since the move into a ban is found only
  once. The pause for pull request settings lands only on an approved
  project, since every read checks it again.
- **The pause it took over comes back.** `pauseTakenOver` in
  `src/projects/status.ts` reads it from the status history: the change
  before a pause that names no one, when that one is a pause that names
  someone. The queue item shows it. `adminResume` beside it gives the
  change an admin's resume makes, for approving the item and for
  `admin_pause_project`'s resume alike: that pause, named for whoever made
  it, so `resumableBy` lets them lift it, or else the status before the
  pause, named for the admin. It goes through `setProjectStatusFrom`, and
  `admin_pause_project` says `restored`. The change it puts back names its
  maker, and no admin, since the status history keeps one person for each
  change. No
  table keeps the pause it took over, since the history does.
- **The admin queue shows every pause that names no one,** the sync's and
  the crawler's, so admins hear of both with no table of their own. A
  crawler's pause keeps why in `policy_reads.pause`, with `pausedAt`, its
  `status_changed_at`, and the queue shows that only while the project's
  pause is that one, and the sync hasn't delisted it. While
  `issue_syncs.delisted` is set, a pause or policy change shows no text
  read from the repo, as the pages show none. The item's `delisted` comes
  from `readDelisting` in `src/project/shown.ts`, with the sync row the
  item read, as `admin_pause_project`'s answer does, and `admin_decide` on
  a pause reads it for its answer too.
- **Policy changes** wait in `policy_changes`. A newer one deletes the one
  that waits and inserts itself in one batch, with a new ID, so a decision
  on the old ID is `not_found`, and an admin never approves a reading they
  didn't see. `dropWaitingPolicyChange` deletes the one that waits when
  `admin_remove_project` removes the repo, or `register_project` takes the
  listing over. Approving one calls `listFromPolicy` in
  `src/admin/actions.ts`, the path of `admin_add_project`, which reads the
  repo on GitHub with the admin's token and keeps the project's status.
- **Rejected finds, read again.** `crawlerSkips` takes `readRejected`,
  which the cron job, the consumer, and `admin_seed_repo` pass, so a repo
  whose finds were all rejected is read, and `lastRejectedFind` gives the
  docs hash and fingerprint that `writeModelFind` compares. A find with no
  fingerprint, or one of another version, as the rules' finds have, takes
  the reader's through `setFindFingerprint`. `admin_seed_repo` on such a
  repo adds the seed, or makes it due, and answers `rejectedBefore`.
- **The link** is on `https://github.com`, as the sample data's are,
  whatever `GH_WEB_URL` says, since the policy schema takes https links
  only and the GitHub fake serves plain http locally. The branch and each
  part of the path are URL-encoded.
- **Every sentence that names AI goes to the admin, with its paragraph.**
  The model can miss a ban, or be steered past one, so `aiPassages` in
  `src/crawl/rules.ts` keeps each sentence that names AI by the word list,
  that the word list reads as about AI, or that bans AI with no AI word,
  with the rest of its paragraph as the file has it, whatever the model
  said. A paragraph longer than `MAX_AI_PASSAGE`, 1,000 characters, is cut
  to that length centered on the sentence's first word that names AI, so a
  long sentence that names AI near its end still shows it, and `cutBefore`
  and `cutAfter` say where. A sentence inside the last passage kept from
  its file is not kept again. It keeps the first `MAX_AI_SENTENCES`, 60,
  and counts the rest. A find stores them in `crawl_candidates.ai_sentences`
  and `more_ai_sentences`, and `admin_queue`, the admin page, and the admin
  skill show them before a verdict, marked as the repo's words, with each
  cut said in our own words. The word list decides nothing.
- **The corpus is the eval.** The cases live in `test/crawl/corpus/`: every
  ban wording six reviews found, 93, each beside a welcome and beside an
  invitation, 50 made-up welcoming policies, the sentences read both ways,
  the settings cases, and the cases written for the model, 458 in all. Each
  says what a model reading must find. Some keep the tier the crawler's
  rules read, from before the model read policies, as a record. Nothing
  checks it. `rules.test.ts` checks that every case is one the eval runs.
  `pnpm eval:policy` runs every case three times through
  `src/crawl/reader/` with the Message Batches API, scores the runs
  against the pass bar in
  [the model policy reader spec](specs/model-policy-reader.md#the-pass-bar),
  and writes a summary to `apps/web/evals/policy-reader.json`. Its full
  results go to `apps/web/.eval/`, which git ignores, since they hold real repos'
  text. `apps/web/scripts/ts-resolve.mjs` lets Node run the Worker's
  TypeScript, whose imports leave out the extension.
- **The word list's speed.** Every pattern runs on one sentence, with a
  few words of slack at most, and a sentence's end is one mark before a
  space, so no pattern tries a start again after it fails. Each file's
  lines are found once, and each heading is read once. So the time a file
  takes grows with its length alone. A test reads a file at the size limit
  for each run of space and mark and each phrase a pattern starts with, as
  an AI policy, an `AGENTS.md`, and a PR template, and each takes well
  under a second.
- **Repo text reaches settings only as a label name, a trailer name, or a
  CLA link.** The canary, the line behind each suggestion, and the
  sentences that name AI go in `crawl_candidates.sources` and
  `ai_sentences`, shown to the admin as the repo's words, and no setting
  holds them. `admin_queue` marks each line of a quote, a source line, or
  a paragraph with a sentence that names AI with `> `, and puts label
  names in quotes, so
  no line of a repo's text can pass for a line of the result. It breaks a
  line at a vertical tab, a form feed, and the file, group, and record
  separators too, as some readers do.
- **The model reader.** With the key and a budget, the consumer's half
  (`src/crawl/model.ts`) stages a repo's docs, and the hourly run
  (`src/crawl/batches.ts`) sends them through the Message Batches API with
  `@anthropic-ai/sdk` and collects the readings an hour later. The reading
  is kept in `model_readings` and joined to a find or a policy change by
  the docs hash, and `src/crawl/decide.ts` acts on it. The consumer writes
  no find, and a weekly read makes no pause on a ban or policy change of
  its own. The SDK client has no retries of its own, since the next hourly
  run is the retry, and takes the fetch of the moment, so a test's fakes
  answer. Results are read by `custom_id`, never by position. The design
  is the [model policy reader spec](specs/model-policy-reader.md), and the
  rules are in [how-it-works.md](how-it-works.md#the-model-policy-reader).
- **Shared reads.** Staging asks who can open pull requests and reads the
  labels. `sharedReads` in `src/crawl/model.ts` makes each read once a
  repo.
- **Reservations.** Before a batch is sent, each request reserves the most
  it could cost in `model_spend`, for its share of the day. Collecting a
  result settles it, on the day it was reserved, to what its usage says it
  cost. A request that didn't run settles to nothing and waits for a later
  batch. So nothing in flight can overspend, and a reading that comes back
  the next UTC day counts against the day it was sent. The input estimate
  is the larger of one token for every three characters and one for every
  three UTF-8 bytes, so docs in a script that takes a token a character
  aren't reserved short.
- **The label check rides its reading's row.** A seed's reading that would
  make a find stays in `model_pending` with `step = 'labels'` and the
  model's policy reading as JSON, and keeps its staged files and its
  `custom_id`. Sending and collecting the check both read that JSON
  against the files again, so both see the same kept statements, and
  `labelsToSend` picks the same labels. The check reserves from the
  reading's share. The tags and suggested tags go on the `model_readings`
  row only when its docs hash is still the check's. A seed whose docs hit
  the cache stages a label check on its own, with `step = 'labels'` and
  the output kept in `model_readings`, so its tags are fresh and a check
  that failed once isn't lost for good. The find is written once the check
  is settled, whatever its verdict.
- **The second reading rides the first's row.** A weekly reading that reads
  a move into a ban stays in `model_pending` with the first reading's
  output in `first_output`, keeps its staged files, and goes in the next
  batch as a fresh policy request, with a new boundary. Collecting it reads
  both outputs against the files again. A newer reading of the repo marks
  it replaced and takes its files, so the collector drops it, and a second
  reading of docs that changed since pauses nothing.
- **The switch hands over the rules' verdict.** Before the model read
  policies, the crawler's rules decided, and the model read in shadow.
  `policy_reads.model_read_in` says whether the model's last read was kept
  in shadow or while it decided. At a project's first weekly read with the
  model deciding, `adoptRulesRead` makes the rules' last fingerprint and
  ban the model's, and drops the docs hash, so the model's kept reading of
  the same docs decides once. `decideReread` does the same for a reading
  staged in shadow and collected after. The hourly run's log lists, from
  `listShadowReads`, the listings still waiting for that read whose shadow
  reading reads a ban.
- **One result can't stall the run.** An error keeping one result, like a
  D1 error, makes that reading no verdict, and the run goes on. A kept
  reading over 1,500,000 bytes of JSON is no verdict too, under D1's 2 MB
  row limit.
- **Text held, and for how long.** `model_staged_files` holds a pending
  reading's files, the repo's public docs, until its reading and any label
  check are done, and at most 7 days. `model_readings` keeps what the admin
  queue shows: the lines each statement and steering line points at, each
  cut to 500 characters, and the model's notes. It also keeps the model's
  output, which quotes the lines it points at, for the next label check.
- **The queue's name.** The Worker tells a crawl batch by its queue's name:
  `crawl`, or one ending `-crawl`, as the deploy's `<WORKER_NAME>-crawl`
  does.
- **Workers' limits.** A run of the consumer makes at most 60 calls to
  GitHub, and a few D1 queries for each batch and each find. It hasn't been
  tried on the Workers Free plan, whose 50 subrequests a run of 5 batches
  can pass.

### Open question 8: the crawl's budget

[Open question 8](specs/v1.md#open-questions) asks for the GitHub API
budget for a monthly crawl, and how many repos clear the 1,000-star and
30-day bar. This is what the build spends and how it counts, from GitHub's
docs and the GitHub fake. Neither number is measured on GitHub yet.

- **How many repos.** The crawler stopped searching GitHub under
  [the model policy reader spec](specs/model-policy-reader.md#where-new-repos-come-from),
  so it reads the seeds admins add, and no pool.
- **What GitHub gives the service token's account.** 5,000 REST calls and
  5,000 GraphQL points an hour. A GraphQL query
  costs at least a point. One that asks for many connections costs more:
  GitHub adds up the requests each connection needs at its `first` or
  `last`, and divides by 100.
- **What a crawl costs, for every 10,000 seeds.**
  - GraphQL: 1,000 batches, each one query for its facts and folders and
    about two for its files and the checks on its folders, none asking for
    a connection, so about 3,000 points. A test counts 3 queries for a
    batch of 10 of the GitHub fake's sample repos, beyond each find's own.
  - Each repo staged for the model: one REST call, and a GraphQL query for
    each 100 of its labels, which asks for 100 labels and a count on each,
    about a point.
- **Per run.** The cron job runs once an hour and queues at most 500 seeds,
  50 batches. The consumer reads a batch soon after it is queued, and
  spends about 3 points for each batch of 10 repos: about 150 points for a
  run's seeds, plus 2 calls for each repo staged.
- **How it shares the hour with the other jobs.** Each job stops at its own
  share of what is left, so the jobs that matter most get the last of it.

  | Job | Spends mostly | Stops while less than this is left |
  |---|---|---|
  | The PR job | GraphQL | 500 of 5,000 |
  | The sync | REST | 1,000 of 5,000 |
  | A maintainer's refresh | REST | 2,500 of 5,000 |
  | A read on approval | REST | 1,000 of 5,000 |
  | The crawler's consumer, crawls and weekly reads | GraphQL, and REST for weekly reads | 3,000 of 5,000 |

  The daily job that ends lapsed connections, under [The sync](#the-sync),
  spends none of this. It revokes tokens as the OAuth app, at most
  `LAPSED_PER_RUN`, 200, a day.

  The consumer spends only the top 2,000 of either hourly budget, and about
  300 GraphQL points and 500 REST calls an hour at most: about 150 points
  for the 500 seeds the cron job queues at most in a run, and about 150
  points and 500 REST calls for the 500 listed projects the cron job queues
  at most for their weekly reads. Each find costs a REST call and about a point more.
  All are well inside its 2,000. A maintainer's refresh always
  has 500 more than the crawl leaves. The sync spends mostly REST, on timelines and on its checks of
  the repos of the projects it reads no issues for, up to about 101 calls a
  run with its first question, about 400 an hour, all inside its own cap.
  The crawl spends mostly GraphQL, and its weekly reads one REST call for
  each listed project a week, so they seldom draw on the same budget.
  The PR job reads each open PR's reviews, conversation, and checks in
  its one query, and the state of each PR closed in the last 14 days in
  the same queries, whose cost is
  under The PR job in [The sync](#the-sync), and an issue again, a few
  REST calls, for each claim's PR that closed without merging. It leaves the
  least for the others, so it still reads after they stop.
- **A monthly crawl.** Each seed is read again 30 days after the last
  read. At these rates a month of seeds costs about 3,000 GraphQL points
  for each 10,000 seeds, well under a tenth of a percent of the 3.6
  million points in a 30-day month. A find an admin rejected costs its
  share of a batch again each month, about 0.3 points, and its REST call
  and labels only when its docs read differently.
- **What a week of weekly reads costs, for N listed projects.** A batch of
  10 costs a GraphQL query for the facts and folders, about two for the
  files and the checks on the folders, and a REST call for each project:
  about 0.3N GraphQL points and N REST calls a week. A policy change costs
  a GraphQL query more, for the labels. For 1,000 listed projects, that is
  about 300 points and 1,000 REST calls a week, well under a percent of
  either week's budget of 840,000. The cron job queues at most 500 a run,
  so after a deploy, or when many were listed at once, they spread over a
  few hours: 500 is 50 batches, about 650 calls, which the consumer's 60
  calls a run take in about 11 runs, and its share of three fifths leaves
  the others 3,000 of each hour's 5,000.

## Sample data in development

`POST /dev/seed` and `POST /dev/work` are paths for local development only.
`pnpm seed` resets the GitHub fake and the Anthropic fake, then calls
`/dev/seed` when `pnpm dev` is running. `/dev/work` takes one action at a time, from `curl` or the
end-to-end tests. The rules are in
[how-it-works.md](how-it-works.md#sample-data-in-development).

| File | What it does |
|---|---|
| `src/routes/dev.seed.ts` | The route, which hands every method to `handleDevSeed` |
| `src/dev/seed.ts` | `handleDevSeed`, and `seedSampleWork`, which writes the sample data |
| `src/dev/sample-work.ts` | The sample people, projects, issues, and claims, and a donor's followed PRs and wakes |
| `apps/web/scripts/seed-local.mjs` | What `pnpm seed` runs to call the route |
| `src/routes/dev.work.ts` | The route, which hands every method to `handleDevWork` |
| `src/dev/work.ts` | `handleDevWork`, which works an issue as a sample person through its room. A claim with `paused: true` starts one idle window in the past so the room can pause it |
| `src/dev/gate.ts` | `devOnlyRequest`, the check both routes make first |

- **Two checks.** `handleDevSeed` and `handleDevWork` answer `404` unless
  both hold, and both ask `devOnlyRequest` in `src/dev/gate.ts`. The first
  is `isDevelopment()`, the check the dev sign-in uses, described under
  [Sign-in](#sign-in). That check is enough for sign-in, because a deployed
  Worker can't reach a GitHub fake on the machine it was deployed from, so
  the dev sign-in fails there. The dev routes never call GitHub, so a
  Worker deployed with the local `wrangler.jsonc` would pass it. The second
  check, that the request came by one of the loopback hostnames
  [how-it-works.md](how-it-works.md#sample-data-in-development) lists,
  keeps that Worker from seeding or working an issue for anyone on its
  public hostname. Tests run the Worker as staging and as production, and
  in development on public hostnames, and see `404` and nothing written.
- **Through the issue rooms.** The claims, their lines, and the merges go
  through the same room calls the MCP tools will make, so the lines reach
  the feeds through the queue, and the claims reach D1 from the room. The
  PRs are recorded with `addPr` and `setPrState`, and the room is told each
  one closed.
- **Followed PRs straight to D1.** `addFollowed` writes `arjun`'s two open
  PRs as their claims, submissions, PRs, and follow-ups, then sorts the
  follow-ups with `sortFollowUps`, as the PR job and his agent would have.
  `addWakes` saves his wakes through `saveFollowThrough` a day before each
  last ran, and records the run with `recordWakeRun`. Each is written once:
  a claim by its ID, a wake by its harness.
- **The GitHub fake's people.** The sample work names the fake's sample
  people, with their GitHub IDs, so signing in locally as one shows their
  work. A test checks that every person, repo, and issue `pnpm seed` uses
  is in `packages/github-fake/src/sample-data.ts`. Its projects are the
  fake's made-up repos under `sample-owner`. The one project only
  `/dev/work` knows is described in
  [how-it-works.md](how-it-works.md#sample-data-in-development).
- **The end-to-end tests seed their own preview.** `home.spec.ts` checks
  the empty homepage first, then posts to `/dev/seed` and checks the page
  with its ranks and projects. `admin.spec.ts` seeds too, and works the
  admin queue the sample work leaves: two registrations and a crawler
  find, which `addCandidate` adds. The preview keeps its data apart from
  `pnpm dev`'s, as [Tests](#tests) describes, so seeding `pnpm dev` changes
  nothing there.
- **`/dev/work` adds what an action needs.** It records the person, and the
  sample project with the person who added it and its sample issues, the
  way `/dev/seed` does, so it works on an empty database. It finds the
  person's claim for them with the room's `snapshot`. A claim caches an
  issue the project hasn't, with `saveIssues`, so the issue takes claims.
  The issue page's end-to-end tests call it, and run last, as under
  [Tests](#tests).

## Configuration and secrets

The repo is public, so `wrangler.jsonc` holds bindings and settings only. The
names of deployed resources, account IDs, resource IDs, custom domains, and
secrets never go in a file. The deploy reads them from the GitHub environment
and writes them into a config file that git ignores. Where an ID is left out,
the deploy finds the resource by name, or creates it on the first deploy.

Each secret the Worker reads goes by name under `secrets.required` in
`wrangler.jsonc`, and the deploy puts it. There are three.
`OAUTH_CLIENT_SECRET` and `AUTH_SECRET` are for sign-in, and `AUTH_SECRET`
also encrypts the copy of each connected agent's GitHub token.
`GH_SERVICE_TOKEN` is the read-only token the scheduled jobs that read
GitHub and the policy crawler use, under [The sync](#the-sync). The OAuth library needs no secret of its
own. `ANTHROPIC_API_KEY` is optional, so it isn't under `secrets.required`.
`scripts/deploy.mjs` lists it in `OPTIONAL_SECRETS`, and the deploy puts it
only when the environment has it. Without it, the policy reader will read
nothing with the model. GitHub reserves names that start with `GITHUB_` for its own variables
and secrets, so no variable or secret of the Worker can start with it.

The rate limiters' namespace IDs are the only IDs `wrangler.jsonc` has to
carry, since Wrangler refuses a limiter without one. Each is a placeholder
that local development simulates, and a deploy replaces them with the
`SIGN_IN_LIMITER_NAMESPACE_ID`, `MCP_LIMITER_NAMESPACE_ID`,
`TOKEN_LIMITER_NAMESPACE_ID`, and `STREAM_LIMITER_NAMESPACE_ID` settings.

Local development needs none of it. `pnpm dev` applies the D1 migrations to
the local database, then runs the Worker in Miniflare, which simulates every
binding and keeps D1 and KV data on disk under `apps/web/.wrangler/`. It
also starts the GitHub fake at `http://127.0.0.1:8944`, and the Anthropic
fake at `http://127.0.0.1:8945`, which `wrangler.jsonc` points the Worker
at. With no `ANTHROPIC_API_KEY` set, `src/anthropic.ts` gives the fake a
stand-in key, only in development and only with the fake on this machine. The variables the app reads, with
safe local defaults, are listed in `apps/web/.dev.vars.example`. With no
secrets set, sign-in uses the stand-ins in `src/auth/settings.ts`, and only
in development. Wrangler warns that the secrets are missing, and locally
that is expected. The scheduled jobs read nothing without `GH_SERVICE_TOKEN`,
and `pnpm dev` doesn't run them on a schedule.

## The static host

Pages load the built files from a static host: an R2 bucket behind a
Cloudflare custom domain, on a hostname the site doesn't use. Cloudflare's
cache keeps the files at the edge, and the site's cookies never reach them.
A deployment without one serves the same files from the Worker.

- **The build sets every URL.** `apps/web/vite.config.ts` reads
  `STATIC_ORIGIN` from its environment and makes it Vite's `base`. So the
  scripts, the styles, the fonts they name, TanStack Start's manifest, and
  each `?url` import point at that origin, in the HTML the Worker renders
  and in the files themselves. Unset, `base` is `/`, as in `pnpm dev`. The
  Worker never reads the setting, and each environment's build gets its
  own.
- **What goes there.** Everything under `dist/client/assets/`, which holds
  only files Vite names after their content. A plugin in `vite.config.ts`
  adds each file directly in `src/assets/` to the build, hidden ones aside.
  It doesn't look in folders under it. A page that imports one with `?url`
  gets the same file. The Worker's static assets hold the same files, so
  emptying `STATIC_ORIGIN` again needs nothing else.
- **The upload.** `scripts/deploy.mjs static-assets` runs right after the
  credential step, with Cloudflare's API. It checks that the bucket,
  `<WORKER_NAME>-static`, exists. Then it asks R2 for every file by its
  path before it uploads any. A file R2 has is downloaded and compared byte
  for byte. The object endpoint it uses, the one Wrangler uses, is not in
  Cloudflare's API reference, so the ETag it may send is not relied on. The
  files R2 doesn't have go up with their content type and
  `Cache-Control: public, max-age=31536000, immutable`, which R2 sends back
  with the file. `scripts/static-host.mjs` lists the files and their
  headers for the upload and for the tests' stand-in alike. A file keeps
  the headers it first went up with, so a file whose type
  `scripts/serve.mjs` doesn't know stops the upload before anything goes
  up. The upload never creates the bucket, whose custom domain is attached
  by hand.
- **The check.** The same step then fetches one file of each kind from
  `STATIC_ORIGIN`, as a browser would, without following a redirect. It
  looks at the answer's status, its `Content-Type` and `Cache-Control`,
  which have to match what the upload stored, its
  `Access-Control-Allow-Origin`, and any `Set-Cookie`. It doesn't read the
  body, since the upload already compared the bytes in the bucket.
  [how-it-works.md](how-it-works.md#static-assets) has the rule it
  enforces. Byte ranges are left to the check by hand in
  [self-hosting.md](self-hosting.md#the-static-host). How Cloudflare's
  cache answers a range for a file it doesn't hold yet couldn't be
  confirmed while building this, and a wrong guess would block deploys.
- **Fonts and scripts load across origins.** A browser fetches fonts and
  module scripts in CORS mode, so the static host has to send
  `Access-Control-Allow-Origin`. A response header rule on its hostname
  adds `*`. R2's own CORS policy sends the header only when a request
  carries an `Origin`, so a copy Cloudflare cached for another request
  could lack it. Stylesheets load without CORS, so a page keeps its styles
  if the header goes missing.
- **Byte ranges** are R2's own. Nothing in the repo adds them.

## The GitHub fake

`packages/github-fake` answers the GitHub calls the app makes, from state
built from the sample data. Tests import it and run it in-process. `pnpm dev`
and Playwright run it as a local HTTP server.

- **What it covers.** REST: the authenticated user and users, repos with the
  caller's `permissions`, labels listed or one by name, issues and their
  timelines, issue and repo search, file contents, forks, branches and refs,
  git blobs, comparisons of two commits, pull requests, reviews, and review
  comments. GraphQL: `repository`, `viewer`, file reads with
  `object(expression:)` across many repos in one query, a repo's labels
  with the open issues that carry each, an issue with the
  open PRs that close it, through `closedByPullRequestsReferences`, a pull
  request's state, its author, and its reviews with their comments on
  lines, oldest first, through `reviews` and `comments`, with `first` or
  `last`, each with its `authorAssociation`, and whether a review's author
  can push to the repo, its conversation's comments through `comments`,
  its head's checks through `commits` and `statusCheckRollup`, with check
  runs and commit statuses, its `headRefOid` and `baseRefOid`, and its
  `mergeable` state, and `createCommitOnBranch`. The fake works out
  `mergeable` from the branches: a file the base and the head both changed
  since they parted, to different contents, conflicts. A test can set it,
  as `UNKNOWN` for one. Checks live on the base repo, by commit, so a new
  head has none until a test adds them. A GitHub App's bot reviews and
  comments as a `Bot`, whose login the fake's GraphQL gives without the
  `[bot]` its REST gives. The sample PR `meanwhileso/goodfirsttoken#958`
  has a bot's review, conversation comments from a bot, a maintainer, and
  someone with no role on the repo, a failing check, and a conflict. The
  fake serves it in `pnpm dev` too, but no claim in the dev seed follows
  it, so the PR job reads it only for a claim that records it. GitHub's primary rate limits:
  each person's REST, GraphQL, and search budgets, whichever of their tokens
  made the calls, in the `x-ratelimit` headers of every answer, with a `403`,
  or a `RATE_LIMITED` GraphQL error, once one is spent. The OAuth web flow: the authorize page and the
  token endpoint, with PKCE, and an OAuth app revoking one of its tokens with
  its client ID and secret. GitHub's cap of 10 tokens for one person, app,
  and set of scopes: an 11th revokes the oldest one never used and over a
  minute old, or else the least recently used, or else the oldest. So the
  fake keeps when each token was made and last used. Each route in `src/rest.ts` names its page on
  docs.github.com, and GitHub's errors come back in GitHub's shape.
- **It records whose token made each call.** `fake.calls` lists every call
  with its endpoint, the token it carried, the login that token belongs to,
  and the status. The local server lists them at `/_fake/calls`. Its
  `POST /_fake/token` gives a sample person a token of their own from no
  OAuth app, as `fake.tokenFor` does in-process, so the end-to-end tests
  and `pnpm skills:run` push a branch and open a PR as the donor's own
  tools would. The write routes stay, for those and the maintainers'
  writes, though no donor tool calls them.
- **Tests change it the way people change GitHub.** Besides merging,
  closing, reopening, and reviewing PRs, as a person or a bot, leaving a
  review pending, which only its author sees, and dismissing one, and
  committing and deleting files, to any branch, with any mode and message, a test
  can open, label, unlabel, assign, and close issues, make someone a
  member of an organization, in public or in private, give someone a role
  on a repo through a team, rename or move a repo, delete one, make a new
  empty one, open a PR
  from a branch or a fork, click Update branch on a PR, and spend part of
  a person's rate limit, as their other clients would.
- **Registration tests.** `POST /_fake/registration` gives one Playwright
  run its own repos and GitHub refusals. It runs after the skills tests,
  which may reset a reused fake. `DELETE /_fake/registration` takes the
  prefix from the response and removes just that run's repos by name
  and ID. A run also adds the archived repo behind the seed's delisted
  project when the fake has none. So the settings page's tests, which need
  that repo, run after the registration tests. A run also makes the fake
  take `LOCAL_SERVICE_TOKEN`, which `playwright.config.ts` gives the site
  as `GH_SERVICE_TOKEN`, so the settings page's tests can read a project's
  issues. The rest of the time the fake refuses it, and the site reads
  nothing with it.
- **It behaves like GitHub where the app depends on it.** Writes need push
  access. A fork belongs to whoever's token made it, and forking again
  returns the same fork. GitHub makes a new fork in the background, so for
  `forkDelayMs` after it is made, a second unless the fake was made with
  another or a test sets it, its git data answers 409
  `Git Repository is empty.`, GraphQL reads its refs and objects as null,
  and no PR can come from it. `createCommitOnBranch` refuses a stale
  expected head, makes the caller the author, and GitHub signs the commit.
  It refuses a change to a file under `.github/workflows/` from a token
  without the `workflow` scope, unless another branch of the repo has the
  same file, with the same path and content. An organization a test sets
  `oauthAppRestrictions` on takes no write to its repos, public ones
  included, from a token of an OAuth app it hasn't approved: REST answers
  403, and `createCommitOnBranch` a `FORBIDDEN` error, with GitHub's
  message. Reads of public repos still work, and so does a token from no
  app. It writes every file it adds
  as mode 100644, whatever the file was. A tree keeps each file's mode:
  100644, 100755 for an executable file, 120000 for a symbolic link, and
  160000 for a submodule, whose commit is in another repo, so
  `object(expression:)` finds nothing at its path. A commit to an open PR's
  branch moves the PR's head, as a push does. Update branch merges the
  base branch into the PR's branch, in a merge commit by whoever clicked
  it. A PR that
  mentions an issue adds a `cross-referenced` event to that issue's
  timeline, and merging it closes the issues it says it closes. A PR's head
  must be the base repo or a fork of it. Search serves the first 1,000
  results and answers a page past them with a 422. API calls need a
  User-Agent. A private repo shows only to its owner and collaborators,
  through a token with the `repo` scope, in REST, GraphQL, and search alike,
  and answers 404 to everyone else, as GitHub does for a token with
  `public_repo`. A renamed or moved repo keeps its ID, and its old name
  answers a REST call with a `301` for a read and a `307` for anything else,
  to `/repositories/{id}` and the rest of the path, which answers as the
  repo's name now does. `fake.fetch` follows them as `fetch` does, with the
  same method and body after a `307`. The local server sends every redirect
  back to its client, which follows it itself. A new repo made under the old name
  gets a new ID and a later `created_at`, and the old name stops pointing
  at the renamed repo. A deleted repo answers `404` by every name it had.
- **Where it differs.** Tests that depend on any of these need the fake
  changed first.
  - A new fork is ready after `forkDelayMs`. GitHub takes as long as its
    background job does. What GitHub's GraphQL answers for a fork not ready
    yet isn't checked on GitHub.
  - Some answers go past what GitHub's docs say, from what GitHub is known
    to send: the 409 and its message `Git Repository is empty.` for a fork
    GitHub is still making, the message of the workflow refusal and its
    GraphQL type `FORBIDDEN`, and the type `STALE_DATA` for a commit whose
    expected head is stale. The app reads only `STALE_DATA` and the 409,
    and passes the other messages on to the agent.
  - OAuth scopes are recorded and sent back in `x-oauth-scopes`. A private
    repo checks them, for `repo`, and a workflow file, for `workflow`. A
    token with no scopes can fork and commit to a public one. GitHub's docs
    say the `workflow` scope is needed to add or change a workflow file.
    The fake asks for it to delete one too, which the docs don't say.
  - A comparison counts a line as added when the old text lacks it, and as
    removed when the new text lacks it, which is close to what GitHub
    counts for small changes. It lists a file as `renamed`, with its
    `previous_filename`, only when the file moved with its text as it was.
    GitHub also finds a rename with changed text.
  - An archived repo accepts writes.
  - An organization that restricts OAuth apps lets an app it hasn't
    approved fork its repos, since a fork goes in the person's own account,
    and read its private ones. GitHub refuses those reads. What GitHub does
    for a fork isn't checked, and the restriction's message is the one
    people report from GitHub, which its docs don't give.
  - A folder's contents over REST, and a comparison, leave a submodule
    out. GitHub lists one in a folder with the type `submodule`.
  - Update branch merges with no check for conflicts, and has no REST
    route.
  - `maintainer_can_modify` is kept and sent back, and the base repo's
    maintainers still can't push to the PR's branch.
  - Issue search refuses a query that names neither `is:issue` nor
    `is:pull-request`, a rule stricter than GitHub's.
  - A search qualifier it doesn't know gets a 422 naming the file to add it
    to. GitHub would read it as text.
  - A `localhost` OAuth callback allows any port, like GitHub's rule for
    `127.0.0.1`.
  - Revoking a token answers 404 when the app's credentials are wrong or
    another app issued the token. GitHub's docs name only its 204 and 422.
  - GitHub's limit of 10 new tokens an hour for one person, app, and scope
    isn't kept. Tokens don't expire, and the fake gives no refresh tokens.
  - A GraphQL query costs one point, whatever it asks for. GitHub counts
    the connections a query asks for. There are no secondary rate limits,
    and every caller without a token shares one budget.
  - A closing keyword in a commit message closes nothing when the PR
    merges. On GitHub it does, though it links no PR. The fake has no PRs
    linked by hand.
  - An edit changes no review or comment, and a review is dismissed only
    by a test. A connection pages with `first`, `last`, and `after`, and
    refuses `before`.
  - `authorAssociation` gives `OWNER`, `MEMBER` for a member of the
    organization that owns the repo, whose membership is public or the
    caller's is too, `COLLABORATOR` for someone given a role on the repo
    directly, `CONTRIBUTOR` for someone with a merged PR there, and `NONE`.
    A role through a team makes no one a collaborator, and the fake gives
    no `FIRST_TIMER` or `FIRST_TIME_CONTRIBUTOR`.
  - `authorCanPushToRepository` is true for the repo's owner and anyone
    whose role there, direct or through a team, is admin, maintain, or
    write, a bot's too, the fake's rule for push access.
  - A closed PR opens again as open with no close time, whatever became of
    its branch, and a merged one can't.
  - Not checked on GitHub, so the app is written for either answer:
    whether GraphQL gives a bot's login with the `[bot]` REST gives it, and
    whether the service token, which is no member of the organization,
    reads `authorCanPushToRepository` as true for a member whose membership
    is private and who can push through a team. The docs say the field
    tells whether the author has push access, and nothing about the
    reader, so the app takes it as it comes. A check on GitHub needs such a
    member's review on a PR in an organization's repo.
  - An app has one callback URL, and any path under it is allowed, the way
    GitHub matches with wildcard matching on.
  - GraphQL's `repository` finds a renamed or moved repo by its old name,
    as REST's redirect does. That GitHub's GraphQL follows a rename isn't
    checked on GitHub.
  - Git object IDs are 40 hex characters made with an FNV hash of the
    content, so they never match a real repo's. The fake can't be cloned
    with `git`.
- **Nothing in it touches the network.** In a test, `fake.fetch` stands in
  for the global `fetch` and throws for any URL outside the fake's two base
  URLs, which default to hosts under `.test`, a domain that never resolves.
  Every URL in its responses, including avatars and raw files, points back
  at the fake.
- **The sample data** in `src/sample-data.ts` takes the shapes of the
  prototype's: donors, maintainers, and an admin, a project with tagged
  issues, one with nothing tagged, a popular repo that invites
  contributions, two registrations waiting for an admin, a repo whose
  AGENTS.md invites agents, for a crawler find, and a repo no sample work
  touches, which `pnpm skills:run` registers. `sample-owner/sample-desktop`
  keeps a vouch file at `.github/VOUCHED.td`, in the format Ghostty uses,
  which the fake serves like any file. It is the one place later issues add
  to. Every account and repo in it is made up, under `sample-owner`, except
  this project's own repo. That repo's sample issues and PRs are numbered
  from 900 up, clear of its real ones. `src/policy-samples.ts` adds the
  policy crawler's repos under `sample-policies`, also made up: one for
  each tier, each condition, and each reason the crawler leaves a repo out,
  with policy text written for the tests.
- **Local sign-in.** The fake's authorize page lists the sample people. Pick
  one, and the app gets that person's token through the same OAuth flow it
  uses with GitHub. The app's dev sign-in posts the same form for you, with
  the person's login in its `login` field.
- **Local state.** The server `pnpm dev` starts keeps its state in
  `apps/web/.wrangler/github-fake/state.json`, next to Miniflare's, so forks
  and commits survive a restart. `pnpm seed` resets it to the sample data,
  then gives the running site its sample work, as
  [Sample data](#sample-data-in-development) says. In CI, Playwright starts
  a fresh fake with the sample data. Locally it reuses a fake that is
  already running, like the one `pnpm dev` started, with whatever state
  that one has.
- **It never ships.** `apps/web` lists it as a dev dependency, and a lint
  rule refuses an import of it from `apps/web/src`.

## Types

TypeScript is strict in every package, with shared settings in
`tsconfig.base.json`.

`wrangler types` writes `apps/web/worker-configuration.d.ts`: the `Env` type
for the bindings in `wrangler.jsonc`, and the Workers runtime types for its
compatibility date. Variables are typed as strings, because the deployed
values come from outside the file. `pnpm install` runs it. The file is not
committed, because it is 600 KB and its header carries a 32-character hash
that the leak scan cannot tell from a Cloudflare ID. `pnpm typecheck` fails
when the file no longer matches `wrangler.jsonc`, and `pnpm install` brings
it up to date.

`apps/web/tsconfig.json` covers the Worker and its tests.
`apps/web/tsconfig.node.json` covers the config files and the Playwright
tests, which run in Node.

## Tests

The rules for tests are in [CONTRIBUTING.md](../CONTRIBUTING.md#tests).

- **Unit and integration tests** run with Vitest inside `workerd`, through
  `@cloudflare/vitest-pool-workers`, with the bindings from `wrangler.jsonc`.
  They live in `apps/web/test/`. HTTP tests call the whole Worker with
  `workerFetch` from `apps/web/test/worker.ts`, so a test sees the same
  routing and headers a browser does. It calls the `fetch` of the Worker's
  default export in `src/server.ts` itself, with the Worker's bindings and a
  new execution context, and waits for the work the Worker hands to
  `waitUntil`, and for the reads on approval, as the read on approval's
  tests below say. The response comes back as the Worker made it,
  redirects included, with its body passed through a step that holds each
  part until those reads end. The request comes in as the runtime hands one over: its
  redirect mode is `manual`, its headers and its clones' headers refuse
  changes, and the caller's `AbortSignal` doesn't reach it. Requests
  through `exports.default.fetch` from `cloudflare:workers` get slower one
  after another in a test file, in `@cloudflare/vitest-pool-workers`
  0.22.0, even for a Worker with none of this code, as
  [workers-sdk issue 15446](https://github.com/cloudflare/workers-sdk/issues/15446)
  reports. A direct call runs in the test's own I/O context, so these
  tests can't show that the Worker keeps no stream, body, or socket from one
  request for the next, which the runtime refuses.
  `apps/web/test/runtime.test.ts` sends a few requests through
  `exports.default.fetch` on purpose, early in its file while they are
  still quick: two calls to `/mcp` from a connected agent, and a text
  stream's body, read by two readers. It also checks that `workerFetch`
  hands the Worker a request like the runtime's. The end-to-end tests reach
  pages, sign-in, the OAuth routes, disconnecting an agent, the admin
  forms, `/me`'s forms, and the issue page's socket through the runtime. When a test
  cancels a stream's body through `workerFetch`, the Worker's stream ends at
  once. Behind the runtime it doesn't yet, as
  [The live feeds](#the-live-feeds) says. Code no route uses yet, like
  `src/github.ts`, is called directly. A test that calls GitHub creates the
  GitHub fake in-process and puts `fake.fetch` in place of the global
  `fetch`. `vitest.config.ts` points GitHub's URLs at hosts under `.test`.
- **Issue room tests** call a room's methods through its stub, in
  `apps/web/test/rooms/`. They set the clock with Vitest's fake `Date`, which
  the room reads too, since it runs in the same isolate. The times are in
  2100, far ahead of the real clock, so no alarm a test sets fires on its
  own. A test runs each alarm with `runDurableObjectAlarm`, and restarts a
  room with `evictDurableObject`, which keeps its storage and its
  hibernating sockets. A call's answer doesn't wait for its sends to the
  feed queue, so a test that reads the room's alarm first waits for the
  room's `outbox` to empty. A test swaps the queue on the running room for a
  stand-in that records, refuses, or never answers, the way the crash test
  swaps D1.
- **Feed tests** are in `apps/web/test/feed/`. They call a feed through its
  stub, run the Worker's `queue` handler on batches, and read the text
  streams through the Worker while the room, the queue, and the feeds run as
  they do deployed. The local
  queue waits a second for a batch, as a deployed one does. The hour's close
  is tested with a fake `Date`, which the Worker's request reads too. The
  timer that ends a quiet stream is tested by calling `handleStream` with a
  lifetime of a second on the real clock, which ends the stream in whichever
  I/O context the request runs. A fake timer fires in the test's own
  context, and could close the stream only while the Worker runs there too,
  as it does through `workerFetch`. The consumer's tests hand it batches of
  their own, which record each `retry` and its wait. `createMessageBatch`
  drops the wait.
- **Project tests** call the proposal's rules directly, and read files and
  labels from the GitHub fake with the functions in `src/projects/`. They
  live in `apps/web/test/projects/`. The maintainer's tools are tested
  through the MCP client SDK with the MCP tests.
- **Database tests** call the functions in `src/db/` against a real local
  D1. The Vitest config reads `migrations/`, and a setup file applies them
  before each test file. Each test file gets its own storage, and the tests
  in a file share it, so each database test starts by emptying every table.
  They live in `apps/web/test/db/`.
- **Sign-in tests** drive the whole flow through the Worker, with a small
  browser in `test/auth/helpers.ts` that keeps cookies and follows redirects
  by hand, and the GitHub fake in-process. Each browser has its own client
  address, so the sign-in rate limit counts it alone. The Vitest config sets
  the two secrets, as a deploy does. They live in `apps/web/test/auth/`.
- **MCP tests** connect agents with the MCP client SDK, as a harness does,
  and drive the person's side with the same small browser, against the whole
  Worker and the GitHub fake. They read the `OAUTH_KV` namespace directly to
  check what it holds. They live in `apps/web/test/mcp/`. The donor's tools'
  tests give each test's issues numbers of their own, as the sync tests do,
  since rooms keep their storage across a file, and stub `Math.random` to
  fix the random order. The vouch file's format, the random order, and the
  rules of submitted work are also tested alone, in `apps/web/test/donor/`.
  The admin's tools are tested in `apps/web/test/mcp/` too, and their
  actions are also called directly, with a spy on D1 and `fetch`, to show
  each checks the permission before it reads anything. A tool that refuses
  with a code its spec doesn't list fails the test that called it, and
  `skills.test.ts` checks the skills against the tools, as under
  [What the skills name](#what-the-skills-name). `submit.test.ts` holds the
  permission-isolation suite for `submit_work`, `open_pr`, and `my_work`:
  after each test, it checks that every GitHub call each of those tool
  calls made ran with the token of the donor whose claim it was, who also
  made the call. The fake's state shows where each branch, commit, and PR
  went, and who authored it. Its forks are ready at once, except in the
  test of a fork GitHub is still making. `follow-ups.test.ts` runs the
  review loop end to end: the donor's tools through the SDK, and the PR
  job and the sync between their calls, as their crons would. After each
  test, it checks that the jobs' calls ran with the service token and every other with the
  calling donor's own agent's token, and it wraps `fetch` to show that the
  Worker fetched nothing but GitHub, so nothing was posted to X.
  `apps.test.ts` reads the views MCP Apps hosts show as a client would,
  with `resources/read` and each tool's `_meta`, and checks what a host
  without MCP Apps sees: the `resources` capability, a `resources/list`
  without the views, the `_meta` on three tools, and each answer with
  nothing added. A resource that is no view still lists. How a view draws
  an answer runs in a browser, in the end-to-end tests.
- **Admin page tests** fetch `/admin` and post its forms through the Worker
  with the same small browser, signed in with the GitHub fake, and call
  `loadAdminPage` on its own for the server function's side. They live in
  `apps/web/test/admin/`. `queue-pages.test.ts` builds a queue longer than
  two pages, pages through it in `admin_queue` and on `/admin`, and counts
  the GitHub calls each look makes in the fake's call log. Server functions have no URL in the unit tests,
  since the Vitest build sets no base for them, so the end-to-end tests
  call the page's own.
- **`/me` tests** fetch `/me` and post its forms through the Worker with the
  same small browser, signed in on the site with the GitHub fake, beside
  the donor's own agent, which claims and submits through the MCP client
  SDK, as in the MCP tests. They check which token each GitHub call ran
  with, so an Open PR from the page is shown to use the one from the
  person's sign-in on the site, and another donor's claim to read nothing
  from GitHub. They read the page's notice where the page shows it, since
  the address that carries it also rides in the page's own data. They live
  in `apps/web/test/me/`, and `/maintainers`' test in
  `apps/web/test/maintainers/`.
- **End-to-end tests** run with Playwright against the production build,
  served by `vite preview` inside `workerd`, beside the GitHub fake's local
  server. The web server applies the D1 migrations first. They live in
  `apps/web/e2e/`. `streams.spec.ts` asks for the streams that exist with
  `HEAD`, since the local server holds a stream's headers until its first
  line, and no line comes there. `home.spec.ts` stands in for the homepage's
  feed with Playwright's `routeWebSocket`, and hands the page events of its
  own. The feed's side of the socket is tested in the unit tests, with real
  feeds. `issue.spec.ts` works real issue rooms through `/dev/work`, as
  several sample people at once, and the page follows them over the real
  socket. A pause needs 30 minutes, so that one test stands in for the
  room's socket and sends a pause shaped like the room's. `projects.spec.ts`
  seeds the sample projects through `/dev/seed`, and works an issue through
  `/dev/work` to see a line reach a project's page over the real socket.
  Their events reach the homepage's feed, and the seed lists projects
  there, so both run in the `rooms` project, once the rest are done, and
  the homepage's tests see only what they expect. `leaderboard.spec.ts`,
  `person.spec.ts`, and `live.spec.ts` seed the sample work and check each
  leaderboard view, a person's page, and `/live`, standing in for the feeds
  with `routeWebSocket` as the homepage's tests do. Their screenshots need
  the numbers to hold still, so they run in the `board` project, which
  depends on the `chromium` project, once the homepage's tests have seeded
  the same work, and before any test makes claims or PRs of its own. The
  `rooms` project depends on `board`. `admin.spec.ts` signs in as the fake's sample
  admin, approves and rejects the seeded registrations, and replays the
  admin page's server function call as a donor. Approving lists a project
  on the homepage, so it runs in the `admin` project, which depends on
  `rooms`. It signs in three times, since every dev sign-in counts toward
  the sign-in limit of 20 a minute from one address. `skills.spec.ts`
  follows the maintain, admin, and give skills' steps, under
  [Following the skills' steps](#following-the-skills-steps). It registers
  a project and approves it from the admin queue, where `admin.spec.ts`
  expects only what it seeded, so it runs in the `skills` project, which
  depends on `admin`. Its donor claims and opens a PR on
  `sample-owner/sample-app#311`, which no other test claims.
  `mcp-apps-flow.spec.ts` works a `sample-owner/sample-desktop` issue.
  `mcp-apps.spec.ts` opens each view MCP Apps hosts show, read from the MCP
  server, in `apps-host.ts`, a stand-in for a host: a page that frames the
  view in a sandbox under the policy the spec builds from the view's
  declared domains, answers `ui/initialize`, sends the call's input and
  answer, and records what the view sends. It can refuse what a view asks,
  either way a host may, send the view more, and post to it from another
  frame on the page. The test hands each view answers of its own, some with
  markup in their text, answers the tool calls its buttons make, and stands
  in for an issue's socket with `routeWebSocket`. `contrastOf` measures a
  part's text against its background, so the dark tests check colors by
  what they do.
  `mcp-apps-flow.spec.ts` passes the views' tool calls to the MCP server
  with a sample donor's agent: a Pick claims a seeded issue, the card
  follows the room over the real socket, the donor's own token pushes the
  claim's branch, and Open PR clears the work and links GitHub's form,
  where the donor's token opens the PR, which `record_pr` records. That claim and PR would show on the homepage and to the
  admin pages' tests, so it runs after them, in the `apps` project, which
  depends on `skills`. Both specs read the views with `connectAgent` from
  `scripts/skill-run.ts`.
  `me.spec.ts` connects a sample donor's agent with the MCP client SDK,
  through `scripts/skill-run.ts`, which claims two sample issues. For
  each, it pushes the claim's branch to the donor's fork on the GitHub
  fake with a token of her own from `POST /_fake/token`, and submits the
  branch. Then it clears both from `/me`, opens one PR on GitHub's form
  with her own token, records it with `record_pr`, and disconnects the
  agent.
  The other pages would show that PR, so it runs last, in
  the `me` project, which depends on `apps`. `mcp-apps-flow.spec.ts` leaves
  out the issue `me.spec.ts` claims, so neither finds the other's PR on it.
- **The preview's own data.** `vite.config.ts` and
  `scripts/migrate-local.mjs` keep the local D1, Durable Objects, KV, and
  queues in `apps/web/.wrangler/state`, or in `LOCAL_STATE_DIR` when it is
  set. Playwright's preview sets it to `apps/web/.wrangler/e2e-state` and
  runs the migrations with `--fresh`, which empties that folder first,
  through `scripts/state-folder.mjs`. It empties only a folder inside
  `apps/web/.wrangler`, checked after every symlink on the way is followed,
  so a link there can't point it at another folder. So the tests start from
  nothing, locally as in CI, whatever `pnpm dev` holds.
  Tests in a file run in order, and `home.spec.ts` counts on it: its first
  test checks the empty homepage, and its last ones seed it.
- **Sync tests** run the tagged-issue sync, the PR job, and the Worker's
  `scheduled` handler against the GitHub fake, with the rooms and D1 as
  they run deployed, in `apps/web/test/sync/`. The fake learns the service
  token the Vitest config sets. They set the clock with a fake `Date`, as the
  room tests do, and give each test's new issues numbers of their own, since
  rooms keep their storage across a file. The scheduled tests run each cron
  in `wrangler.jsonc`, which `vitest.config.ts` reads and passes in as
  `TEST_CRONS`. A maintainer's refresh is tested through the MCP client SDK
  with the MCP tests, and so is the read on approval, in
  `apps/web/test/mcp/approval-read.test.ts`. The runtime's `waitUntil`
  counts in no test's execution context, so `workerFetch` waits for every
  read on approval with `readsOnApprovalSettled`, and holds back each part
  of a response's body until the reads started before it end, since an MCP
  answer streams and its tool runs after the response starts. So a tool's
  answer reaches the test after the read it started, and one test shows
  the action answers first by calling it directly. `test/settle.ts` ends
  each test once its reads have, so none writes to the next test's
  database. `delisting.test.ts` pauses and resumes projects the
  same way, as their maintainer and as an admin, on the real clock, which
  signing in an agent needs, and reads what the pages show through the
  Worker. The test of what migration `0006_delisting.sql` marks runs the
  migration's own `INSERT` again, from `TEST_MIGRATIONS`, on rows made
  before it. `apps/web/test/mcp/delisted.test.ts` runs the sync the same
  way, then reads what `project_status` and `admin_pause_project` say, for
  each thing GitHub can show. The fake has no `451`, so a stand-in for
  `fetch` answers one for the repo it blocks, and a service token that sees
  a private repo is the fake's service account given a role on it and the
  `repo` scope. Every person's token in them reads public repos only, as
  deployed, so a private or gone code repo is tested through the refusal,
  and the other private, gone, and blocked cases use the issue repo. A mark in
  other words is made by running `0006_delisting.sql`'s own `INSERT` again,
  on a row from before it.
- **Crawler tests** are in `apps/web/test/crawl/`. The word list's tests
  call it directly on made-up files. The rest seed the GitHub fake's repos and run the cron job with a stand-in for the
  crawl queue that records each batch, then hand the batches to the consumer the
  way Queues does, with a stand-in for `CRAWL_QUEUE` that records what the
  consumer sends back, with D1 as it runs deployed, run the reader's hourly
  runs against the Anthropic fake, and read the admin queue. They use the fake's made-up `sample-policies` repos, commit
  made-up files to them, and add made-up repos to its state. A stand-in for `fetch` records every request, so a test shows
  which repos the crawler read, or changes GitHub's answer, to stand in for
  a symbolic link, a binary file, a push while the crawler reads, or an
  error GitHub gives for one repo. They set the clock with a fake `Date`,
  as the sync's tests do, to let a budget start over.
- **Issue page tests** load the page's data from real rooms, fetch the page
  through the Worker, and read an issue's live socket with the page's own
  fold, in `apps/web/test/issue/`. They set the clock with Vitest's fake
  `Date`, as the room tests do.
- **Project page tests** write claims, PRs, and cached issues to D1 and
  events to a project's feed, then load the projects list and a project's
  page, and fetch both through the Worker, in `apps/web/test/project/`.
- **The static host in end-to-end tests** is a stand-in,
  `scripts/static-host.mjs`, at `http://127.0.0.1:4174`, a different host
  from the site's `localhost:4173`. The build under test has
  `STATIC_ORIGIN` set to it. It serves the files the upload would send, with
  the headers the upload stores, byte ranges, and the
  `Access-Control-Allow-Origin` header the hostname rule adds. So the tests
  show that pages load every built file from the static origin and still
  work, and that the upload's files and headers are right. They can't show
  what only Cloudflare does: that R2 and its cache send those headers and
  byte ranges, that nothing on the hostname adds a cookie, and that no
  cookie Cloudflare sets for the whole zone reaches it. Each deploy checks
  the headers and the static host's own cookies against the real static
  host. [self-hosting.md](self-hosting.md#the-static-host) covers the rest.
- **Every cookie the tests see is checked** by `apps/web/e2e/fixtures.ts`.
  Every spec takes `test` from it, which a lint rule enforces for every
  extension Playwright runs, and for `@playwright/test` and
  `playwright/test` alike, by name, as the default, or by `require` or
  `import()`. It reads each
  `Set-Cookie` header on every response in every browser context and from
  the `request` fixture. When a test ends, it also reads the cookie jar of
  the `request` fixture and of each browser context still open, which
  catches a cookie set from a script or on a redirect the `request` fixture
  followed. A cookie from the site that is not host-only, `Secure`, and
  `Path=/` with the `__Host-` prefix fails the test, and so does any cookie
  from the static host. So does a response from either whose headers can't
  be read, unless the test closed its context first. Other origins, like
  the GitHub fake, are not checked. The site's own cookies come from
  sign-in, which `sign-in.spec.ts` runs through the fixture, and from an
  agent's sign-in, which `mcp.spec.ts` runs.
  `cookies.spec.ts` checks that the fixture sees the responses of pages and
  requests from both hosts. It also runs two servers of its own that answer
  with bad cookies, one of them on a redirect the `request` fixture
  follows. It has the fixture take them as the site and the static host,
  and expects the fixture to report each cookie. Chromium doesn't report
  the `Set-Cookie` of an answer a route makes up, so those answers have to
  come over the network. The two fixture options it sets for this,
  `cookieHosts` and `expectedCookieProblems`, would let a bad cookie pass
  anywhere else, so a lint rule allows them only in `cookies.spec.ts`.
- **Screenshot tests** compare `/design` at 360, 390, 768, 1024, and 1280px
  with the baselines in `apps/web/e2e/design.spec.ts-snapshots/`, with the
  clock paused so the live wall holds still. `/me`, with cleared work and
  work to open in the queue and an agent connected, and `/maintainers` are compared at
  390 and 1280px with the baselines in `me.spec.ts-snapshots/`, with the
  times the agent connected and last called a tool masked. The homepage's, in
  `home.spec.ts-snapshots/`, show it with the sample work seeded, its ranks
  and projects, and the setup open. They run under reduced motion, with six
  fixed live lines on a day long gone filling the wall. The video is masked,
  since each Chromium build draws its own video controls, and so are the
  token field and today's count, which the seeded events light with IDs and
  times that change each run. The leaderboard's, a person's page's, and
  `/live`'s, at 390 and 1280px in `leaderboard.spec.ts-snapshots/`,
  `person.spec.ts-snapshots/`, and `live.spec.ts-snapshots/`, show the
  sample work under reduced motion. The person page and `/live` fill their
  walls with fixed lines on a day long gone, and the person page masks its
  activity graph and its days, which the seed dates from when it ran. Up to
  2% of pixels may differ,
  for antialiasing, and a change in page height always fails. The baselines
  must come from the Playwright build CI uses, because other Chromium builds
  can wrap text differently. To update them, after a deliberate visual
  change and after every Playwright upgrade, let the `e2e` job fail, take
  each `<page>-<width>-actual.png`, like `design-390-actual.png`, from
  `test-results/` in the job's
  `playwright-report` artifact, check them by eye, and commit them as the
  baselines.
- **The core package's tests** run with plain Vitest in Node, since the
  package is pure. They live in `packages/core/test/`.
- **The GitHub fake's own tests** run with Vitest in Node, in
  `packages/github-fake/test/`.
- **The tests for `scripts/`** cover the static server, the skill build, the
  deploy, and the check for advisories a pull request adds. They use Node's
  own test runner, and so do the tests beside `apps/web/scripts/`:
  `state-folder.test.mjs`, which checks what `--fresh` may empty,
  `mcp-views.test.mjs`, which checks what a view's build refuses, and
  `apps-host-proxy.test.mjs`. The deploy's tests fake
  Cloudflare's API, GitHub's OIDC endpoint, and Wrangler, and check the
  scripts, the deploy workflows, and
  [self-hosting.md](self-hosting.md) against each other.

`pnpm test` runs all of them but Playwright. `pnpm test:e2e` runs Playwright.

## CI

`.github/workflows/ci.yml` runs on every pull request and on pushes to
`main`, on GitHub-hosted runners, with a read-only token. It uses no secrets,
so a pull request from a fork runs the same checks as one from a branch.
Every action is pinned to a commit SHA. gitleaks and actionlint are
downloaded from their releases and checked against a SHA-256 the workflow
pins, taken from each release's checksum file, so the download and its
checksum come from different places.

| Job | What it runs |
|---|---|
| `test` | `pnpm test`, then validate contributor sources or the proposed release against the merge base |
| `lint` | `pnpm lint`: ESLint with type-aware rules from typescript-eslint |
| `typecheck` | `pnpm typecheck` |
| `e2e` | `pnpm test:e2e` in Chromium, keeping the report and traces when it fails |
| `leaks` | gitleaks over the full history, with the rules in `.gitleaks.toml` |
| `actionlint` | actionlint over every workflow, with shellcheck on their `run:` scripts |

Branch protection requires `test` and `leaks` by name.

### Security scans

`.github/workflows/security.yml` runs on every pull request under the same
rules as CI. Each tool a job downloads itself is checked against a published
checksum that the workflow pins, and the Semgrep image is pinned by digest.
The CodeQL action brings the CodeQL version its commit names. Semgrep's rules
come from the Semgrep Registry at scan time, since their license doesn't allow
copying them here. A job names a finding only when it sits in code the pull
request adds or edits, which the diff already shows. Findings elsewhere on
`main` stay in code scanning.

| Job | What it scans | What it blocks | Where findings go |
|---|---|---|---|
| `semgrep` | Code and workflows, with Semgrep's TypeScript, React, and GitHub Actions rules | A high-severity finding the pull request adds or edits | Code scanning |
| `codeql` | JavaScript and TypeScript, with CodeQL's default queries | An alert at `error` level, or of high or critical security severity, on a line the pull request changes, through the `Code scanning results / CodeQL` check | Code scanning |
| `zizmor` | Every workflow and action | A high-severity finding in any of them | Code scanning |
| `osv-scanner` | `pnpm-lock.yaml` before and after the pull request, against osv.dev | A package version with a high or critical advisory, or a known-malicious package, that the pull request adds | The job log, naming only what the pull request adds |
| `dependency-review` | The dependency graph before and after the pull request, against the GitHub Advisory Database | A package version with a high or critical advisory that the pull request adds | The job log and summary, naming only what the pull request adds |

Each tool uploads under one fixed category, the same on pull requests and on
`main`: `semgrep`, `/language:javascript-typescript` for CodeQL, and
`zizmor`. OSV-Scanner uploads as `osv-scanner`, from `main` only.

Code scanning accepts uploads from a pull request's read-only token, from a
fork too. On the pull request it shows a finding as an annotation only when
the finding sits on a line the pull request changes. The rest stays in the
Security and quality tab, which only people with write access can see. The
`semgrep` and `zizmor` jobs fail with a short message that points there.
Every job but `zizmor` fails only on what the pull request adds or edits.
zizmor's check runs offline with a pinned version, so a high finding in any
workflow can only come from a workflow change, and it blocks every pull
request until it is fixed.

The pull request jobs get `contents: read` and no `security-events` access.
So the CodeQL action warns that it can't read its feature flags, and a job
can't check whether GitHub processed the SARIF it uploaded. If GitHub can't
process a pull request's SARIF, the job still passes. The same SARIF fails
the upload on `main`, where the job can check, and the ruleset keeps waiting
for pull request results that never arrive.

OSV-Scanner's SARIF carries no line numbers, which GitHub's SARIF reference
lists as required. Nothing documented keeps code scanning from annotating an
advisory already on `main` on a pull request that touches the lockfile, so
pull requests don't upload it. Expect a warning on each pull request's code
scanning results that one configuration on `main`, `osv-scanner`, was not
found. The `osv-scanner` job is the lockfile's gate.

A pull request can switch off its own checks with a `nosemgrep` comment, a
`.semgrepignore` file, a zizmor ignore comment or config file, or an edit to
`scripts/new-advisories.mjs` or these workflows, since each job runs from the
pull request's checkout. Reviewers watch for changes to any of them.

Semgrep marks a finding under a `nosemgrep` comment as suppressed in its
SARIF, and code scanning files it as an alert all the same. So both `semgrep`
jobs leave out a suppressed finding whose level is known to be below error,
and the comment, with whatever reason it gives, in the diff that adds it is
the record. Its alert, if it had one, closes as fixed. Any other suppressed
finding still goes up, so the ruleset's "Alerts: Errors" still needs a
maintainer to dismiss it. A bare `nosemgrep` with no rule ID covers every
rule on its line, which is one more reason reviewers watch for them.

`.github/workflows/security-main.yml` runs Semgrep, CodeQL, zizmor, and
OSV-Scanner on `main` on every push, every Monday at 05:23 UTC, and by hand
from the Actions tab. The push runs give each pull request a fresh analysis
of its base to compare with, and close an alert soon after its fix merges.
The Monday run catches new advisories and new rules for code that hasn't
changed. It uploads every finding to code scanning. Its jobs fail when a scan
or an upload breaks, and findings leave them green. It is the only scan
workflow that can write, and it writes only `security-events`, which the
upload needs.

Code scanning matches each finding to the alert it already has, so a second
run files nothing new. Matching can slip in three ways. OSV-Scanner's
fingerprint holds the lockfile's absolute path on the runner and the package
version, so a new path, or a bump to another vulnerable version, files a new
alert. A Semgrep rule that gets a new ID files a new alert. And when the
content of a flagged line changes, code scanning can file its finding again.

Dependabot alerts tell maintainers about new dependency advisories. Code
scanning tells no one, so a maintainer checks the Security and quality tab
each week. [SECURITY.md](../SECURITY.md) says what happens next.

Two habits keep findings out of public logs. SARIF files are never kept as
workflow artifacts, which anyone signed in can download. And a CodeQL job is
never re-run with debug logging, because CodeQL then keeps its results as an
artifact.

#### Turning the scans on

A required tool that has never uploaded blocks every merge. So the first
time, a maintainer goes in this order:

1. Turn CodeQL default setup off before the pull request that adds these
   workflows runs its checks. Code scanning refuses CodeQL results from a
   workflow while default setup is on.
2. Merge that pull request.
3. Run "Security on main" by hand from the Actions tab.
4. Check that all four categories above show up under code scanning in the
   Security and quality tab.
5. Only then add the required checks and the code scanning ruleset.

After that, these settings stay on: private vulnerability reporting,
Dependabot alerts, branch protection that requires the five security jobs above, and a
ruleset that requires code scanning results. In the ruleset, CodeQL gets
"Security alerts: High or higher" and "Alerts: Errors". Semgrep OSS and zizmor
get "Alerts: Errors", since their SARIF carries no security severity. CodeQL
default setup and Dependabot security updates stay off.

## Deploys

`.github/workflows/deploy.yml` runs on every push to `main`, and by hand. It
calls `deploy-environment.yml` for staging, and then for production. Each
runs only when its repository variable, `DEPLOY_STAGING` or
`DEPLOY_PRODUCTION`, is `true`, so `main` stays green before a deployment is
set up. Each call is one job in the GitHub environment it deploys, and reads
every deployment value from there. [self-hosting.md](self-hosting.md) lists
the settings and the one-time setup.

The job runs these steps. The scripts are in `scripts/`.

1. `pnpm install --frozen-lockfile --ignore-scripts`. esbuild and workerd
   run without their install scripts, and the deploy needs no generated
   types or git hooks.
2. `deploy-config.mjs` reads `wrangler.jsonc` and writes
   `apps/web/wrangler.deploy.json`, which git ignores. It refuses to write
   through a symlink there. It names the Worker `WORKER_NAME` and every other
   resource `<WORKER_NAME>-<local name>`. It copies in each ID that is set
   and leaves out each one that isn't. It sets every variable from the
   setting of the same name, so no local value reaches a deployed Worker, and
   sets `ENVIRONMENT` to the target. It attaches `PRIMARY_DOMAIN` and
   `REDIRECT_DOMAINS` as custom domains and turns workers.dev off when there
   is a domain. It refuses a `GH_API_URL` or `GH_WEB_URL` that isn't an
   `https` URL, and leaves each empty when its setting is, so the Worker
   calls GitHub itself. It checks `STATIC_ORIGIN`, which has to be an
   `https` origin on a hostname the site doesn't use, though the config
   doesn't hold it. It masks the account ID, resource names and IDs, the
   static origin, and the value of every variable but `ENVIRONMENT` for the
   later steps, Wrangler's output included. A key or binding it does not
   know stops the deploy, so a new kind of binding never reaches Cloudflare
   with its local name.
3. The Vite build reads that file through
   `CLOUDFLARE_VITE_WRANGLER_CONFIG_PATH`, and `STATIC_ORIGIN` from the
   setting, and writes the config Wrangler deploys from.
4. `deploy.mjs credential` puts a Cloudflare token in `$GITHUB_ENV` for the
   later steps: the `CLOUDFLARE_API_TOKEN` secret, or a short-lived token from
   the credential broker, traded for the job's GitHub OIDC token. It masks
   the OIDC token as soon as it has it, and the broker call follows no
   redirects.
5. `deploy.mjs static-assets` uploads the built files the static host
   doesn't have yet, then checks the static host, as
   [The static host](#the-static-host) describes. It does nothing when
   `STATIC_ORIGIN` is empty. It comes before every step that changes the
   environment, since `wrangler secret put` makes a new version of the
   Worker live.
6. `deploy.mjs resources` creates each D1 database that has no ID, and each
   queue, dead-letter queues included, when missing. Wrangler would create a
   missing producer queue itself, but not a dead-letter queue, and a database
   has to exist before its migrations run. It masks the ID of each database
   and queue it finds or creates, so later steps' logs don't show it. Step 2
   never had these IDs, and Wrangler prints a database's ID in the path of a
   failed API call. A resource Cloudflare answers with no ID stops the
   deploy. It also finds or creates each KV namespace that has no ID. That
   is the namespace the Worker is already bound to, when it is bound to one,
   so agents keep their grants. Otherwise it is `<WORKER_NAME>-oauth-kv`,
   the name Wrangler gives a namespace it creates. It masks the namespace's
   ID and writes it into `wrangler.deploy.json` and into the config the
   build wrote, which is the one `wrangler deploy` reads. It stops the
   deploy when there is no build to write it into.
7. `deploy.mjs migrations` runs `wrangler d1 migrations apply --remote` for
   each database that has a migrations folder, and skips one that has none.
8. `deploy.mjs secrets` puts each secret in `secrets.required` with
   `wrangler secret put`, one at a time, from the environment secret of the
   same name. The value reaches Wrangler on stdin only.
9. `wrangler deploy`. Every KV namespace has an ID by now, so Wrangler
   creates none. Its bindings table shows the masked ID. If Wrangler made
   a namespace itself, it would print the new ID there before anything
   could mask it.
10. `deploy.mjs smoke-test` reads `/healthz` on the primary domain, or the
    workers.dev URL Wrangler reported, until it answers ok from the target
    environment. It fails at once if another environment answers, and after
    three minutes otherwise.

Choices:

- **One setting names every resource.** New bindings get deployed names
  without new settings. Only IDs, which Cloudflare assigns, need one each.
- **Settings are read as `secrets.NAME || vars.NAME`,** so each can be
  either. [self-hosting.md](self-hosting.md#settings) says which to use.
- **One reusable workflow runs both environments,** so staging and production
  always run the same steps.
- **The build step runs before the credential step,** so the Cloudflare token
  is not in the build step's environment. That is only the order of steps.
  `id-token: write` covers the whole job, so any step could ask GitHub for an
  OIDC token, and a step can change what later steps run.
- **Deploys run one at a time** in one concurrency group, which never
  cancels a deploy in progress. Deploy jobs have `id-token: write` for the
  broker and read-only contents.

## Threat model

What an attacker could want from Good First Token, who could try, where
the lines between them run, and what holds each line, with the code that
holds it. It comes from the security review before launch,
[#34](https://github.com/meanwhileso/goodfirsttoken/issues/34). Its first
round read identity, tokens, and permissions, then abuse, limits, dev-only
paths, secrets, and CI. Its second read what the site sends back, and
checked the fixes of the first. Each finding is at the end, fixed with its test, or
kept with the reason. [SECURITY.md](../SECURITY.md) says how to report
something new.

### What we protect

- **The site's GitHub token for each person,** `account.access_token`,
  encrypted with `AUTH_SECRET`.
- **Each agent's GitHub token,** in its grant's props in `OAUTH_KV`, wrapped
  by the agent's own tokens, and the copy in `connected_agents.github_token`,
  encrypted with `AUTH_SECRET`.
- **OAuth grants and tokens.** `OAUTH_KV` holds only hashes of the agents'
  tokens.
- **The cookies:** `__Host-gft.session_token`, and the binding cookies
  `__Host-gft.state` and `__Host-gft.oauth-*` that tie a sign-in in
  progress to its browser.
- **The secrets:** `OAUTH_CLIENT_SECRET`, `AUTH_SECRET`,
  `GH_SERVICE_TOKEN`, and the optional `ANTHROPIC_API_KEY`, and the deploy
  credentials.
- **What a listing says about a repo:** that it welcomes AI help, and that
  agents may claim its issues. A model reading can pause a listing and
  write a find.
- **The admin surface:** the admin tools and `/admin`.
- **Budgets:** the model reader's daily dollar budget and its shares, the
  service token's GitHub budget, each person's own GitHub budget, D1, `OAUTH_KV`, the feeds and rooms, the homepage's feed above all,
  since every homepage and `/live.txt` shares that one object, and both
  queues.

### Who acts

- An anonymous visitor, or any program on the internet.
- A signed-in donor.
- A maintainer, an admin or maintainer of a repo on GitHub.
- A Good First Token admin, by numeric ID in `ADMIN_GITHUB_IDS`.
- A person's agent over MCP, and any MCP client, since any client can
  register itself.
- A hostile website, whose pages a signed-in person may have open.
- Anyone holding a copy of D1 or `OAUTH_KV`.
- A self-hoster or operator.
- A pull request's author, whose code CI runs.
- Anyone who can push to a repo's default branch, whose docs and labels the
  model reader reads. They may write text meant to steer it.

### Where the lines run

| Line | What guards it |
|---|---|
| The internet to the Worker | Per-address rate limits: `SIGN_IN_LIMITER`, `TOKEN_LIMITER`, and `STREAM_LIMITER` (`src/auth/rate-limit.ts`) |
| Another site's page to the site | Origin checks on every form, `SameSite=Lax` cookies, and the Sec-Fetch check on the page to approve an agent |
| An agent's grant to the MCP server | A valid token, a row in `connected_agents`, and `MCP_LIMITER` per person (`src/mcp/server.ts`) |
| One person to another person's data | `requirePermission` (`src/auth/permissions.ts`), and tools that only use the caller's own token |
| The Worker to the feeds and rooms | Read-only, hibernating sockets that close when they send, at most 100 from one address on one feed or room |
| The repo to a deploy | `scripts/deploy-config.mjs`, which writes the deploy's config from the GitHub environment |
| A pull request to CI | A read-only token, no secrets, and pinned actions and tools |
| A repo's docs and labels to a listing | The model's claims checked against the files (`src/crawl/reader/`), checks that hold a find or a policy change out of the queue (`src/crawl/auto-approve.ts`), and two agreeing readings for a pause (`src/crawl/decide.ts`) |
| A maintainer's proposal to the model's budget | Limits per caller and per repo, a cache by label set, and a share of the day reserved before the call (`src/projects/label-check.ts`) |

### What holds

**The model policy reader** (`src/crawl/decide.ts`,
`src/crawl/reader/`, `src/projects/label-check.ts`). A repo's docs and
labels are text its maintainers wrote, and the design assumes some will
try to steer the reader.

- The model has no tools and no web access, and its only output is JSON
  its schema allows. The repo's text sits in the user turn between
  boundary lines with a random value, and the instructions in the system
  prompt and a closing system message.
- Every statement must be found in the files, as whole sentences, on lines
  that exist. The tier comes from the statements that check out, and the
  model's own tier only cross-checks it. So an injected line can't make up
  a welcome or a ban the repo didn't write, though it can get the model to
  misread a line.
- A find of a repo with 100 stars or fewer never lists anything. It is
  held out of the admin queue (`src/crawl/auto-approve.ts`), and checked
  again each month, when the crawler reads its repo again.
- A find of a repo with more than 100 stars is approved on its own when
  its two tiers agree, no statement was dropped, and no steering line,
  canary, or line that keeps agents from working on their own checks out.
  A policy change is applied on its own under the same checks, when its
  docs give a policy. No admin reads the word-list net first, and no check
  reading looks for what the first reading missed. So one reading steered
  or wrong past a ban lists the repo, or moves a listing to a new quote
  and tier, and the weekly read is what catches the ban later. The
  reader's prompt still tells the model that an admin reads the files
  before anything is listed, which is no longer true. Changing it means a
  new run of the eval.
- Anything that fails a check is held, and no admin is asked to read it.
  A policy change sent for a ban a second reading didn't confirm is the
  exception. It stays in the admin queue, since its listing stays live
  while it waits.
- The find or change and the listing name an admin who didn't read it.
  The reason says it was approved, or applied, on its own.
- A pause needs both tiers to read a ban, a ban line that checks out, a
  second reading of the same staged docs that agrees, and those docs still
  the newest staged. A steered or unlucky reading that misses one leaves
  the listing live and sends a listing made from a policy to an admin.
  Causing a pause takes a ban the repo wrote, which its maintainers can do
  anyway. Avoiding one takes only one reading steered past the ban, the
  first or the second. Then a listing made from a policy still goes to an
  admin, with the ban in the word-list net, but a registered project gets
  only a line in the log, since its docs stay its maintainers' call.
- Nothing else reads a policy. When the API is down or the day's share is
  spent, the readings stay pending and the crawler waits. With no key, or a
  budget of 0, a weekly read runs only the pull request check.
- `register_project`'s tags only suggest, each one a label the repo has,
  and the maintainer confirms every value. One caller gets 10 checks a UTC
  day, and one repo 3, so a maintainer can't spend the day's budget on
  proposals, and its 10% share is reserved in one statement before the
  call, so two calls at once can't both take the last of it. A call that
  timed out or was cut off counts what it reserved as spent. The hourly
  batch run reads the day's use once before it sends, so a label check
  reserved in between can take the day past its budget by about one
  check's cost. The workspace's spend limit is the backstop.
- The key never goes in a file, a log line, or an error message, and only
  a repo's public docs and labels go to the API.

**Web sign-in,** with Better Auth (`src/auth/auth.ts`, `src/auth/routes.ts`).

- Only six routes answer under `/auth`. Everything else there is `404`.
- `callbackURL` and `errorCallbackURL` are fixed, so there is no open
  redirect.
- State is checked in the database and against the `__Host-gft.state`
  cookie, so a sign-in started in another browser signs no one in.
- The scope is `public_repo`, and nothing else.
- Each user's email is the placeholder `<id>@github.invalid`, and GitHub is
  the one provider, so linking an account by email can only find the same
  GitHub account.
- `disableOriginCheck` is false in every environment.

**Cookies.** Every one is `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`,
and `Path=/`, with no `Domain`. `Lax` keeps `/me` and `/admin` signed out
when another site frames them.

**Signing out** checks `Origin`, revokes the web token at GitHub, forgets
it with a compare-and-set, ends every session, and leaves agents' tokens
alone. A new sign-in revokes the token it replaces.

**Forms from another site.** Every `POST` that changes something compares
`Origin` exactly with the site's own and refuses a missing one:
`/auth/sign-in`, `/auth/sign-out`, `/auth/dev/sign-in`,
`/auth/agents/disconnect`, `POST /oauth/authorize`, `POST /me`, and
`POST /admin`. Every server function is a `GET`. All but one change
nothing. `loadConsent`, behind the page to approve an agent, writes a
consent step to KV and sets its cookie, which is why it counts toward the
sign-in limit.

**Redirects.** `redirectToPrimaryDomain` (`src/redirect.ts`) goes only to
`https://<PRIMARY_DOMAIN>`, and `backWithNotice` goes to fixed paths. The
error page for an agent's sign-in links back to the agent only at a
redirect URI the library already matched, and the person follows it or
not.

**An agent's sign-in,** OAuth 2.1 with `@cloudflare/workers-oauth-provider`
(`src/mcp/provider.ts`, `src/mcp/authorize.ts`).

- Registration refuses an `http` redirect URI except to `localhost`,
  `127.0.0.1`, or `[::1]`. `localhost.evil.com`, `127.0.0.1.nip.io`, and
  `127.1` are refused.
- Client ID metadata documents are off, so the Worker fetches no URL a
  client gives. Turning them on needs `global_fetch_strictly_public`.
- PKCE is `S256` only, and every client has to use it. The implicit grant
  is off.
- The page to approve an agent names it as unverified, shows the scheme and
  host its access goes to, sends the policy every page gets (`PAGE_CSP` in
  `src/security-headers.ts`), `X-Frame-Options: DENY`, and `no-store`, and
  never redirects on `GET`. Its error page sends the same.
- Each step, consent and the trip to GitHub, is 256 random bits, works once
  for 10 minutes, is encrypted in KV under its hash, and is tied to the
  browser by a `__Host-` cookie. The GitHub leg has its own PKCE, and its
  state is that step's handle.
- Revoking at `/oauth/token` checks that the token is the client's own.
  `endRevokedConnection` (`src/mcp/connections.ts`) ends a connection only
  when its grant is gone from KV.

**Tokens.**

- Each call names the token it uses. A tool uses only `props.gitHubToken`,
  or the web session's own token for `/me`.
- The service token is used only by the scheduled jobs, the crawl queue's
  consumer, and a maintainer's `project_status` refresh, at most once a
  project each 10 minutes and only while half the hourly budget is left. No
  public request reaches it, and a `401` on it stops the run.
- A `401` from GitHub in a tool ends that connection without revoking, and
  `/me` says to sign in again.
- Disconnect deletes the row, then the grant, then revokes, and never
  revokes a token the site also holds for something else.
- No log line holds a token.

**Permissions** (`src/auth/permissions.ts`).

- `work_claim`: `ownClaim` runs before every claim action, over MCP and on
  `/me` alike.
- `manage_project`: asks GitHub with the caller's own token every time,
  needs `admin` or `maintain`, and checks the repo's stored ID, under
  [Repo IDs](#repo-ids). A maintainer can't lift an admin's pause.
- Admins are matched by numeric ID only, read on every request. The admin
  tools are listed only to admins, and each checks again. `/admin` and its
  `POST` are `404` to anyone else before anything is read. The sample admin
  is an admin only in development.
- The tests catch `work_claim` passing everyone, the admin check passing
  everyone, and Disconnect without its Origin check.

**Rate limits and budgets.**

- Sign-in on the site, the dev sign-in, and GitHub's return count toward
  `SIGN_IN_LIMITER`, 20 a minute from each address. So do the page to
  approve an agent, its form, and GitHub's return from an agent's sign-in.
  Registrations count on the same limiter under a key of their own.
  Requests another site's page makes in the background, like images,
  frames, scripts, and fetches, don't count, as under A1 below. A page
  another site opens in a tab of its own does.
- `/oauth/token` counts toward `TOKEN_LIMITER`, 600 a minute from each
  address. Every `429` there is an OAuth error in JSON, with CORS.
- `/mcp` with a valid token counts toward `MCP_LIMITER`, 120 a minute for
  each person.
- Opening a text stream or a live socket counts toward `STREAM_LIMITER`,
  300 a minute from each address, each address holds at most 100 on one
  feed or room, and a socket that sends is closed.
- The address is an IPv4 address or an IPv6 /64, with IPv4 written as IPv6
  folded to IPv4 (`limiterKey`).
- Every job that reads GitHub has a cap in `ALLOWANCES`
  (`src/sync/allowances.ts`), and the daily job that ends lapsed connections
  has `LAPSED_PER_RUN`. One look at the admin queue makes at most 40 calls,
  with the admin's own token. A person's token is spent only by their own
  requests.
- A stream or socket for something that doesn't exist costs a few D1 reads
  and a `404`, and never makes a feed or room (`src/feed/streams.ts`).
- Crawl queue messages come only from cron and admin actions. Feed queue
  messages come only from issue rooms, which only signed-in, limited claims
  fill.

**Dev-only paths can't run in a deploy.**

- `isDevelopment()` (`src/auth/settings.ts`) needs `ENVIRONMENT` to be
  `development` and a loopback `http` `GH_WEB_URL`.
- `scripts/deploy-config.mjs` sets `ENVIRONMENT` to `staging` or
  `production` and refuses a `GH_WEB_URL` that isn't `https`. The deploy's
  smoke test reads the environment from `/healthz` (`scripts/deploy.mjs`).
- `/dev/seed` and `/dev/work` need a loopback hostname (`src/dev/gate.ts`),
  and the seed refuses a foreign `Origin`. The dev sign-in is `404` outside
  development. The stand-in secrets apply only in development with both
  secrets unset, and the sample admin only in development.
- The dev routes ship in the bundle and are closed at run time. A
  self-hoster's plain `wrangler deploy` with the local config comes up as
  development, and the loopback checks still keep every dev route closed.
- The GitHub fake is a dev dependency that nothing in `src/` imports.
- Tests: `test/auth/development.test.ts`, `test/home/home.test.ts`, and
  `test/issue/issue.test.ts`.

**Secrets and config.**

- `wrangler.jsonc` holds local names and placeholder IDs only.
- `scripts/deploy-config.mjs` refuses deployment keys, IDs, and unknown keys
  in the local config, writes the git-ignored `wrangler.deploy.json` with
  `O_NOFOLLOW` and mode `0600`, and masks every deployment value it holds
  in logs. `deploy.mjs resources` masks the IDs it looks up, the KV
  namespace's included.
- `.dev.vars.example` holds no secret. `.gitleaks.toml` adds rules for
  32-hex IDs and UUIDs, and CI scans the full history.

**CI and deploys.**

- Every action is pinned to a commit SHA, the Semgrep image by digest, and
  each tool a job downloads by a SHA-256 the workflow pins.
- No workflow runs on `pull_request_target`, `workflow_run`, or
  `issue_comment`, and no `run:` step reads `${{ github.event.* }}`.
- Pull request workflows run with `contents: read` and
  `persist-credentials: false`.
- `deploy.yml` starts with `permissions: {}`, runs only on `main` behind the
  `DEPLOY_*` variables, and never cancels a deploy in progress.
  `deploy-environment.yml` installs with `--ignore-scripts` and builds
  before it fetches the Cloudflare credential. Secrets reach Wrangler on
  stdin only.

### The output side

What the site sends back: pages, streams, the Markdown and JSON forms,
share cards, the views in MCP Apps hosts, and tools' answers. Its findings
are B1 to B5 in the table below.

**Keys and tokens in public text** (`stripSecrets` in
`packages/core/src/secrets.ts`).

- Posted lines and job names, and release reasons, are stripped in the
  issue room before they are stored (`src/rooms/issue-room.ts`).
- A submit's title, summary, checks, and model are stripped before the
  commit, the PR body, and D1 (`src/mcp/submit.ts`, through
  `src/donor/work.ts`). The PR description a donor writes is stripped
  line by line with `stripSecretsFromText`, on `open_pr` and on `/me`
  alike, since both go through `openPrAs`. Long lines are scanned with each
  gap of spaces or tabs reduced to one space, then the original gaps are
  restored. A wide gap can't push a secret's name out of the bounded scan.
- Posts, jobs, reasons, and a submit's text are folded first
  (`packages/core/src/characters.ts`), and the PR description is read with
  the same hidden characters dropped, line breaks kept, so no hidden
  character can split a token. A line with nothing to replace keeps them.
  Everything downstream reads the stored, stripped events.

**Pages.**

- Nothing in `apps/web/src` or `packages` uses `dangerouslySetInnerHTML`,
  `innerHTML`, `insertAdjacentHTML`, `document.write`, or `eval`. Hostile
  titles, labels, and notes, like `</script>`, `<img onerror>`, and U+2028,
  come out escaped in the HTML and in the hydration data.
- Links a person sets are https only (`httpsUrl` in
  `packages/core/src/primitives.ts`), and PR links are the `webUrl`
  GitHub gives. Label colors are checked as six hex digits
  (`src/components/Chip.tsx`).
- The client checks every socket event against its schema
  (`src/feed/useLiveFeed.ts`).
- Every page carries the headers under
  [Pages' headers](how-it-works.md#pages-headers) in how-it-works
  (`src/security-headers.ts`), and every https answer on the primary domain
  carries HSTS. `/me` and `/admin` are `no-store`.

**The views in MCP Apps hosts** (`src/mcp/views/`, `src/mcp/apps.ts`).

- `h()` makes text nodes only and refuses `on*` attributes (`dom.ts`).
- `webLink` allows https, or http on this computer (`dom.ts`).
- The bridge takes messages only from `window.parent` (`bridge.ts`).
- Each view's CSP allows only the site's own `wss` origin, with empty
  `resourceDomains`, and `viewHtml` escapes `</script` and `</style`.

**Streams** (`src/feed/streams.ts`, `src/feed/format.ts`).

- They are `text/plain` or NDJSON, with `nosniff`, `no-store,
  no-transform`, `Access-Control-Allow-Origin: *`, and no cookie.
- `textLine` and `ndjsonLine` fold or escape unsafe characters, U+2028
  included. Blocked donors' events and do-not-list repos are left out
  (`src/rooms/watchers.ts`).

**Markdown and JSON forms** (`src/readable/`). Each has its content type
and `nosniff`, and `Access-Control-Allow-Origin: *` on public answers only
(`routes.ts`). `text()` escapes, and `destination()` allows http and https
only (`markdown.ts`). The schemas are strict
(`packages/core/src/open-data.ts`), and `hasPage` gates each answer
(`data.ts`).

**Share cards** (`src/cards/`).

- A card carries only a checked login, repo, agent, and number.
- The person card checks the block, the project card `hasPage`, and the
  issue card what the issue page would show (`load.ts`, and
  `latestMergedOnIssue`).
- `HEAD` draws nothing, and each isolate draws the default card once for
  its origin.
- What stays: drawing a card takes 25 to 73 ms of CPU, about $1 a million
  on Workers Paid. A day of 1,000 requests a second for real cards costs
  about $83. The cost grows with the requests, so it multiplies nothing.

**Errors.** With `people`, `projects`, `claims`, or `prs` renamed, 18 URLs
across pages, the Markdown and JSON forms, the sitemap, cards, and streams
answered a plain `503` or `404`, with nothing from D1 in them. A tool's own failure
answers a plain sentence, and the log keeps the error (`asCaller` in
`src/mcp/server.ts`).

**CORS.** `/mcp` reflects the `Origin`, without credentials, and takes
bearer tokens only.

Notes, with nothing to fix now:

- A maintainer's own text, like agent notes and pause and removal reasons,
  is their configuration, and isn't stripped.
- Public pages send no `Cache-Control` and no `Vary: Cookie`. That is safe
  while Cloudflare stores no Worker answers. Turning on Cache Everything,
  or the Cache API for pages, needs both first.
- The static host sends no `nosniff`. It serves only the site's own build
  output.
- A page sets a cookie only to refresh a signed-in viewer's session.

### Findings

| # | Finding | Outcome |
|---|---|---|
| A1 | A page on another site could use up a person's sign-in limit, with requests the browser sends for it in the background: registrations, the page to approve an agent in an image or frame, and GitHub's return to either callback | Fixed. GitHub's return to a browser with no sign-in in progress is refused before it counts, at both callbacks. The page to approve an agent answers `400`, uncounted, to what the browser's Sec-Fetch headers say another site's page asked for, and counts a page opened in a tab, the site's own call, and a request with no Sec-Fetch headers. Registrations count under a key of their own. Tests: in `test/auth/rate-limit.test.ts`, "registrations another site's page sends don't count toward sign-in", "the page to approve an agent, loaded as another site's image or frame, is refused before it counts", and "GitHub's return with no sign-in in progress in this browser is refused before it counts". In `test/mcp/sign-in.test.ts`, "the page to approve an agent refuses, uncounted, what the browser says another site's page asked for", "the page to approve an agent refuses a prefetch, uncounted", and "the page to approve an agent answers a browser that sends no Sec-Fetch headers, and counts it". Kept: a page another site opens in a tab of its own, like a popup, still counts, since agents in web pages open the page to approve them that way. So does an image in a browser that sends no Sec-Fetch headers. Browsers send Sec-Fetch headers only to secure origins, so over plain http, before Always Use HTTPS is on, another page's image counts too |
| A2 | An agent's GitHub token outlived its grant until its person came back to `/me` or connected an agent | Fixed for agents. A daily job ends every lapsed connection, for everyone, revoking each token before it ends the connection, and keeping the connection for the next run when GitHub fails. Opening `/me` or connecting an agent does the same for one person. Tests: in `test/mcp/disconnect.test.ts`, "the daily job ends everyone's connections whose grants ran out" and "one run of the daily job ends a set number of lapsed connections, the one that last got tokens earliest first", "when GitHub fails to revoke, the daily job keeps the connection", "when GitHub fails to revoke, opening /me keeps the lapsed connection", and "the daily job never revokes a lapsed connection's token while the site's sign-in or another agent holds the same token". `test/sync/scheduled.test.ts` checks its cron |
| A2 | A web session that expires leaves its GitHub token stored and working at GitHub until the person's next sign-in | Kept. The site holds one token for each person, and all their sessions use it. Revoking it when one session expires would sign out their other browsers. The token is encrypted with `AUTH_SECRET`, and the next sign-in revokes it. `test/auth/sign-out.test.ts` holds this rule |
| A3, C2 | A request to `/mcp` with a token the library doesn't know costs one KV read before its `401`, and no limit counts it | Kept. A limit by address would hurt hosted agents that share addresses, which is why `MCP_LIMITER` counts by person. The cost is one KV read on top of the request itself, and a token of the wrong shape costs none. An operator can add a Cloudflare WAF rate-limiting rule on `/mcp` answers with status `401`, as [self-hosting.md](self-hosting.md#limiting-unknown-tokens-at-mcp) says. The same holds for the KV write each registration makes, kept 90 days, from many IPv6 /64s |
| A4 | The MACs on `/me` and `/admin` notices use `AUTH_SECRET` as it is, the key Better Auth uses | Kept. Each MAC starts with a purpose of its own, which can't make a session cookie, and a session needs a row in D1 too. Deriving a key of its own is hardening for later |
| A5 | `request_removal` checked `manage_project` without the name GitHub gives, so a name GitHub sends on to another repo could file a request under a stored project's name | Fixed. It checks the name GitHub gives too. Test: in `test/mcp/repo-ids.test.ts`, "can’t have its removal asked for by an old name GitHub sends on to it" |
| C1 | Nothing limited opening text streams and live sockets, and a socket could send messages that woke the feed or room each time | Fixed. `STREAM_LIMITER` counts every open and upgrade, 300 a minute from each address, each address holds at most 100 sockets on one feed or room, and a watcher that sends is closed with `1008`. Tests: in `test/feed/streams.test.ts`, "one address opens 300 streams and live sockets a minute", "an IPv6 client counts by its /64", "the 101st from one address is refused with 429" on the homepage feed and on an issue room, and "is closed when the page sends anything, on a feed and on an issue room" |
| C3 | CI checked gitleaks and actionlint against a checksum file from the same release as the download | Fixed. `ci.yml` pins each SHA-256, taken from the release's checksum file and checked against a download of the tarball. It has no test |
| C4 | Limits by address are coarse. One client behind a shared address, like CGNAT, can use up the sign-ins of the others there, and Cloudflare's limiter counts each location apart, and roughly. An IPv6 /64 is usually a whole network, like a home, an office, or a Wi-Fi network, so counting by /64 shares a limit much as NAT does on IPv4 | Kept. It is the trade that limits by address make, and the limits are generous for one person |
| B1 | An error thrown inside an MCP tool reached the agent word for word, like `D1_ERROR: no such table` | Fixed. `asCaller` logs it and answers a plain sentence as an error. Test: in `test/mcp/tools.test.ts`, "an error inside a tool is logged, and the agent gets a plain answer that says nothing of the database" |
| B2 | Pages sent no security headers, and nothing moved a browser to https | Fixed. Every page carries nosniff, a referrer policy, framing headers, a CSP of `frame-ancestors`, `base-uri`, and `object-src`, and a permissions policy, each where the page set none, and the primary domain sends HSTS. `form-action` and `script-src` stay out, as how-it-works says. self-hosting.md asks for Always Use HTTPS. Tests: `test/security-headers.test.ts` |
| B3 | The signed-in `/me` and `/admin` had no `Cache-Control`, so a shared computer's back button could show them after sign-out | Fixed. Both send `no-store`. Tests: in `test/me/me.test.ts`, "the page is never stored", and in `test/admin/page.test.ts`, "the page an admin sees is never stored" |
| B4 | A card was drawn on `HEAD`, and any made-up issue path drew the default card again | Fixed. `HEAD` draws nothing, and each isolate keeps the default card for its origin. Tests: in `test/cards/cards.test.ts`, "on HEAD answers its headers without drawing the card" and "the default card is drawn once and kept". The rest of a card's cost stays, as above |
| B5 | The PR description a donor writes went to GitHub unstripped, on `open_pr` and on `/me` | Fixed. `stripSecretsFromText` strips it line by line. Tests: in `test/mcp/submit.test.ts`, "a key or token in the donor's description reaches the PR only as [redacted]" and "a description of 60,000 characters with a token inside a line longer than the stripping takes at once", in `test/me/me.test.ts`, "a key or token in the words reaches the PR only as [redacted]", and in `packages/core/test/secrets.test.ts` |
| S1 | The daily job deleted a lapsed connection before it revoked the token, so a GitHub failure at 04:23 left the token live with nothing to retry | Fixed. The job revokes first, counts a `404` as done, and keeps the row when GitHub fails. Tests: in `test/mcp/disconnect.test.ts`, "when GitHub fails to revoke, the daily job keeps the connection and its token for the next run" and "a token GitHub no longer knows counts as revoked" |
| S3 | One address could hold thousands of sockets on the homepage's feed, which walks every socket on each event | Fixed. Each address holds at most 100 on a feed or room. Test: in `test/feed/streams.test.ts`, "the 101st from one address is refused with 429" |
| S4 | 60 opens a minute was low enough for an office or a reconnect wave from one address to meet | Fixed. 300 a minute, with S3 bounding what an address holds |
| Q1 | `claim_issue` sent an issue's body as GitHub gave it. Unicode tag characters, zero-width characters, and marks that reorder text in it reached the donor's agent, though neither the maintainer nor the donor could see them. The title was already folded | Fixed. `readIssue` folds the body with `foldUntrustedLines` (`packages/core/src/characters.ts`). It drops every hidden character, makes every line break `\n`, and makes any other control character but a tab a space. New claims, resumed claims, and submits all read the body through it, and `claim_issue`'s answer takes only a folded body. Tests: in `test/mcp/donor.test.ts`, "reaches the donor's agent with only what a person can see, its line breaks kept", and in `packages/core/test/fold.test.ts`, under "an issue's body". Kept: the agent isn't told when characters were dropped, so an issue about a zero-width character reads without it. The answer links the issue on GitHub. Markdown that GitHub's page hides, like an HTML comment, still reaches the agent. The raw text shows it |
| R1 | An issue room kept and sent its whole history. One donor posting every 10 seconds, on a claim whose PR opened and so never expires, grew it without end, and every anonymous open of the issue's `live.txt` or `live.ndjson`, and every issue page view, read and sent all of it | Fixed. A watcher with no `since` gets the newest 100 events, and one with `since` at most the newest 1,000 after it, as a feed does, with blocked donors' events not counted. The glance reads every change of state and each claim's newest 20 lines. Each post deletes the lines older than the newest 1,000 events, blocked donors' included, that aren't among their lane's newest 20. Tests: in `test/feed/streams.test.ts`, "with no since, or one the room never sent, sends only the newest events, the newest last", "with since, sends at most the newest events after it", and "fills the newest 100 with events it may send, past a blocked donor's newer posts". In `test/issue/issue.test.ts`, "holds every change of state and only the lines each lane shows, so the page folds to what the whole history would". In `test/rooms/issue-room.test.ts`, "keeps the newest events, each lane's newest lines, and every change of state, and deletes the other lines". A donor could still add a change of state with each `submit_work`, under `MCP_LIMITER` alone, since a claim awaiting review can submit the same head again. Fixed too: past the newest 1,000 events, the room keeps only each claim's first submit and its newest, which is all a lane's state folds from. A submit stays allowed, since submitting the same head again sends new notes and routes the work again. At `MCP_LIMITER`'s 120 calls a minute, a donor's submits can still fill the newest 1,000, and the newest 100 a stream starts with, much faster than posts can, though every lane keeps its 20 lines. Test: in `test/rooms/issue-room.test.ts`, "keeps each claim's first and newest submit, and deletes the repeat submits older than the newest events". Kept: the other changes of state all stay, and the page shows every one. A claim pauses at most once each 30 minutes until its submit, and opens one PR. But a donor can claim the issue and release it again and again, under `MCP_LIMITER` alone, and each round adds a claim the glance sends too. A PR closed and reopened on GitHub adds a `pr_closed` each time the PR job reads it closed. The timeline leaves out the repeat submits the room deleted. A blocked donor's flood, before the block, still counts toward the newest 1,000, so it can leave a stream fewer of the others' lines, though every lane keeps its 20 |
| Q2 | The feeds and rooms hid an event only by its issue's repo. A project that moved its issues back to its code repo with `update_project`, then was removed, left the events on its old issues shown in the homepage's, its own, and people's feeds, in the old issues' rooms, and on its `/<owner>/<repo>/live.txt`, which opened for a project in any status | Fixed. Each event is also hidden by its claim's project, as the public pages hide a claim: a room reads it from the claim, a feed keeps it beside the event, and a feed's events stored before then are judged by their claim in D1. A repo's stream needs the project to have a page. Tests: in `test/feed/streams.test.ts`, "has the events on its old issues hidden everywhere they were shown", and in `test/feed/feed.test.ts`, "is hidden by its claim's project, which D1 holds, after the project moved its issues and was removed". Kept: an event a feed stored before then, on a claim D1 doesn't hold, is judged by its repo alone |

Notes the review made, with nothing to fix now:

- `findPersonByLogin` matches a login case-sensitively and takes the newest
  row, so an admin's block by a stale login could reach a person who took
  the login later. The admin sees the login in the answer.
- A browser that sends no Sec-Fetch headers, like Safari before 16.4, gets
  no protection from the check on the page to approve an agent, so another
  site's page could still use up its sign-ins. Every current browser sends
  them.
- `openInTab` in `scripts/skill-run.ts`, which the skills' steps and the
  browser tests use to open the page to approve an agent, has no timeout.
- A run of over 800 characters with no whitespace, in a line of a PR
  description longer than 1,000, is redacted whole.
- The framing headers apply under `pnpm dev` too, so an editor's preview in
  a frame can't show the dev site.

## Choices

- **One Worker for everything.** The site, the MCP server, and the background
  jobs share one deploy, one set of bindings, and one runtime to test in.
- **Tests run in `workerd`,** the Workers runtime, so a test sees the same
  `fetch`, streams, and crypto the Worker does. The unit tests use the
  `workerd` that `@cloudflare/vitest-pool-workers` pins, which can be older
  than the one dev and preview use. That caps the compatibility date in
  `wrangler.jsonc` at the newest date the pinned one supports.
- **TypeScript 6.** typescript-eslint does not yet support TypeScript 7, and
  type-aware lint rules like `no-floating-promises` catch real bugs in
  Workers code.
- **Vitest 4.1.** It is the newest line `@cloudflare/vitest-pool-workers`
  supports. `packages/core` uses the same version.
- **One text block per tool result.** The MCP spec suggests that a tool
  returning structured content also send it as serialized JSON in a text
  block. Ours holds a plain rendering of the result, because terminal
  harnesses show that text to the agent and the donor. The data is already in
  `structuredContent`.
- **The production MCP URL is in the repo.** Installers read the plugin and
  the skills from GitHub, with no environment to supply an address, so the
  URL is part of what we publish. No deploy reads it. Deploy config still
  never names a domain.
- **The `test` job checks plugin changes.** On contributor PRs it builds
  the sources and rejects edits to published versions or installable files.
  On the release PR it checks the generated files against the sources and
  verifies that each affected plugin has a higher version than on the base
  branch. Other plugins keep their published versions.
- **A GitHub fake with state, built from GitHub's docs.** Recorded
  responses can't follow a fork into a commit into a PR, and recording them
  would need real accounts. The fake keeps state, so a flow behaves the
  same in a test as on GitHub, and it records whose token made each call,
  which is how the tests check that no action runs as the wrong person.
- **The fake is its own package** so the Worker's tests, the Playwright
  tests, and later packages share one fake and one set of sample data,
  while the Worker never depends on it. It runs in both `workerd` and Node,
  and Node runs its server straight from the TypeScript source.
- **graphql-js runs the fake's GraphQL.** A slice of GitHub's schema, with
  GitHub's names and types, means aliases, fragments, variables, and
  validation errors behave as they do on GitHub.
- **Code scanning holds security findings.** Alerts on `main` are visible
  only to people with write access, code scanning matches repeat findings by
  fingerprint, and a workflow can file into it. Issues and pull request
  comments are public.
- **Semgrep and CodeQL both.** CodeQL follows data across functions and
  files, such as a token that reaches a log. Semgrep's free rules match
  patterns within a file, cover GitHub Actions, and run in seconds.
- **Dependabot alerts on, security updates off.** Dependabot alerts are
  private too, and GitHub tells maintainers when one is filed, which code
  scanning never does. A dependency advisory can then show up in both places.
  A security update pull request would open before a maintainer has checked
  that the exception in [SECURITY.md](../SECURITY.md#how-we-keep-it-private)
  applies.
- **No OpenSSF Scorecard.** Its workflow checks repeat zizmor's, and its other
  checks grade practices this repo doesn't have yet, such as fuzzing and
  signed releases, so it would file alerts nobody fixes.
