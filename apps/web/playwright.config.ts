import { LOCAL_SERVICE_TOKEN, LOCAL_WEB_URL } from '@goodfirsttoken/github-fake/local';
import { defineConfig, devices } from '@playwright/test';
import { SITE, STATIC_HOST } from './e2e/hosts';

// End-to-end tests run against the production build, served by Vite preview
// inside the Workers runtime, with the GitHub fake that wrangler.jsonc
// points the Worker at. The build puts its files on a stand-in for the static
// host, the way a deploy with STATIC_ORIGIN set does. The preview keeps its
// local data in a folder of its own, emptied before each run, so it starts
// from nothing, as in CI, whatever `pnpm dev` holds. The D1 migrations are
// applied to it first, since sign-in reads it. Locally, servers you already
// started are reused, so a preview you built without STATIC_ORIGIN fails
// the static host's tests.
const E2E_STATE = '.wrangler/e2e-state';

export default defineConfig({
  testDir: './e2e',
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: SITE,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: /(issue|projects|admin|skills|mcp-apps-flow|\/me|leaderboard|person|live|registration|project-settings)\.spec\.ts$/,
    },
    // The leaderboard, the person pages, and /live show the sample work the
    // homepage's tests seed, and nothing else yet, so their screenshots hold
    // still. So they run once the homepage's tests are done, and before any
    // test makes claims or PRs of its own.
    {
      name: 'board',
      use: { ...devices['Desktop Chrome'] },
      testMatch: /(leaderboard|person|live)\.spec\.ts$/,
      dependencies: ['chromium'],
    },
    // The issue page's tests work real issue rooms, and every event they
    // make reaches the homepage's feed. The projects' tests do too, and seed
    // the sample projects, which the homepage lists. So they run once the
    // rest are done.
    {
      name: 'rooms',
      use: { ...devices['Desktop Chrome'] },
      testMatch: /(issue|projects)\.spec\.ts$/,
      dependencies: ['board'],
    },
    // The admin pages' tests list projects, which the homepage shows, so
    // they run after those, on their own.
    { name: 'admin', use: { ...devices['Desktop Chrome'] }, testMatch: /admin\.spec\.ts$/, dependencies: ['rooms'] },
    // The skills' steps register a project and approve it from the admin
    // queue, which the admin pages' tests expect to hold only what they
    // seeded. So they run after those.
    { name: 'skills', use: { ...devices['Desktop Chrome'] }, testMatch: /skills\.spec\.ts$/, dependencies: ['admin'] },
    // A donor's agent in a host with MCP Apps claims a sample issue and
    // opens a PR on it, which the homepage and the admin pages would show,
    // so it runs after the skills' steps.
    { name: 'apps', use: { ...devices['Desktop Chrome'] }, testMatch: /mcp-apps-flow\.spec\.ts$/, dependencies: ['skills'] },
    // /me's tests have a donor's agent claim sample issues, and open PRs on
    // them from /me, which the homepage, the project pages, and the issue
    // pages would show. So they run after the rest.
    { name: 'me', use: { ...devices['Desktop Chrome'] }, testMatch: /\/me\.spec\.ts$/, dependencies: ['apps'] },
    // Taking over the sample policy listing changes the project and the maintainer's /me.
    { name: 'registration', use: { ...devices['Desktop Chrome'] }, testMatch: /registration\.spec\.ts$/, dependencies: ['me'] },
    // The settings page's tests register and list projects of their own, which the admin queue and /me would show.
    { name: 'settings', use: { ...devices['Desktop Chrome'] }, testMatch: /project-settings\.spec\.ts$/, dependencies: ['registration'] },
  ],
  webServer: [
    {
      command: 'pnpm --filter @goodfirsttoken/github-fake start',
      url: `${LOCAL_WEB_URL}/_fake/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: 'node ../../scripts/static-host.mjs dist/client',
      env: { PORT: new URL(STATIC_HOST).port },
      port: Number(new URL(STATIC_HOST).port),
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: 'node scripts/migrate-local.mjs --fresh && pnpm build && pnpm preview',
      env: { STATIC_ORIGIN: STATIC_HOST, LOCAL_STATE_DIR: E2E_STATE, GH_SERVICE_TOKEN: LOCAL_SERVICE_TOKEN },
      url: `${SITE}/healthz`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
