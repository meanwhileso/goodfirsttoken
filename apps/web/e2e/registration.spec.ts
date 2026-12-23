import { LOCAL_WEB_URL } from '@goodfirsttoken/github-fake/local';
import type { Page } from '@playwright/test';
import { ADMIN, connectAgent, MAINTAINER, runAddress } from '../scripts/skill-run';
import { expect, test } from './fixtures';
import { SITE } from './hosts';

const path = '/maintainers/add';
const listing = 'sample-owner/sample-bundler';
const address = runAddress();
const fixtures = `${LOCAL_WEB_URL}/_fake/registration`;
let prefix: string;

// Set up after the other projects, even if they reset a shared GitHub fake.
test.beforeAll(async ({ request }) => {
  const response = await request.post(fixtures);
  expect(response.ok()).toBe(true);
  prefix = ((await response.json()) as { prefix: string }).prefix;
});

test.afterAll(async ({ request }) => {
  if (prefix) expect((await request.delete(fixtures, { data: prefix })).ok()).toBe(true);
});

// Give this file its own address for the sign-in limit, as me.spec.ts does.
test.beforeEach(async ({ page }) => {
  await page.route(`${SITE}/auth/sign-in`, (route) =>
    route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': address } }),
  );
});

async function signIn(page: Page) {
  await page.getByRole('button', { name: 'Sign in with GitHub to continue' }).click();
  await page.getByRole('button', { name: `@${MAINTAINER}`, exact: true }).click();
  await page.waitForURL((url) => url.pathname === path);
}

async function open(page: Page, repo: string) {
  await page.goto(`${path}?repo=${repo}`);
  await signIn(page);
}

async function register(page: Page, repo: string) {
  await page.getByRole('button', { name: `Register ${repo}` }).click();
}

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('a maintainer sees how many people asked after signing in, and the proposal names nobody', async ({ page }) => {
    const repo = prefix + 'try-layout';
    for (const login of ['lena', 'kenji']) {
      const donor = await connectAgent(SITE, runAddress(), login);
      try {
        const result = await donor.callTool({ name: 'request_repo', arguments: { repo } });
        expect(result.structuredContent).toMatchObject({ requested: true });
      } finally {
        await donor.close();
      }
    }
    await page.goto(`${path}?repo=${repo}`);
    await expect(page.getByText(/asked for this repo/)).toHaveCount(0);
    await signIn(page);
    await expect(page.getByText('2 people asked for this repo on Good First Token.')).toBeVisible();
    expect(await page.content()).not.toMatch(/\b(lena|kenji)\b/);
  });

  test('a signed-out maintainer adds a repo, corrects a field and sends it for review', async ({ page }) => {
    const fresh = prefix + 'tiny-lib';
    await page.goto('/');
    const link = page.getByRole('link', { name: 'add your repo ↗' });
    await expect(link).toHaveAttribute('href', '/maintainers#add');
    await link.click();
    await page.getByRole('textbox', { name: 'Repo to add' }).fill(fresh);
    await page.getByRole('button', { name: 'next' }).click();
    await expect(page.getByRole('heading', { name: `Add ${fresh}` })).toBeVisible();
    await signIn(page);
    expect(new URL(page.url()).searchParams.get('repo')).toBe(fresh);
    await expect(page.getByText(/asked for this repo/)).toHaveCount(0);
    await expect(page.getByText('CONTRIBUTING.md names the Assisted-by trailer')).toBeVisible();
    await expect(page.getByText('The repo has no labels.', { exact: true })).toBeVisible();
    await expect(page.getByLabel('goodfirsttoken')).toBeChecked();
    await expect(page.getByLabel('Person-written PR description')).toBeChecked();
    await page.getByLabel('Other tags').fill('ready, help wanted');
    await page.getByLabel('Excluded tags').fill('Ready');
    await page.getByLabel('automatic').check();
    await page.getByLabel('Claims per issue').fill('4');
    await page.getByLabel('Notes for agents').fill('Run the tests.\nKeep changes small.');
    await register(page, fresh);

    const excluded = page.getByLabel('Excluded tags');
    await expect(excluded).toHaveAttribute('aria-invalid', 'true');
    await expect(excluded).toHaveAccessibleDescription('lists "Ready", which is also a tag');
    await expect(excluded).toHaveValue('Ready');
    await expect(page.getByLabel('Other tags')).toHaveValue('ready, help wanted');
    await expect(page.getByLabel('automatic')).toBeChecked();
    await expect(page.getByLabel('Claims per issue')).toHaveValue('4');
    await expect(page.getByLabel('Notes for agents')).toHaveValue('Run the tests.\nKeep changes small.');
    await excluded.fill('good first issue');
    await register(page, fresh);
    await expect(page.getByRole('status')).toContainText('Sent for review.');
    await expect(page.getByRole('status')).toContainText(`added the goodfirsttoken label to ${fresh}`);
    await page.getByRole('link', { name: 'Your projects' }).click();
    await expect(page.locator('.request-item').filter({ hasText: fresh })).toContainText('waiting for review');

    await page.goto(`${path}?repo=${fresh}`);
    await expect(page.getByRole('status')).toContainText('already registered and waiting for review');
    // A pending project has no page to link, and its settings can change.
    await expect(page.getByRole('status').getByRole('link')).toHaveCount(1);
    await page.getByRole('link', { name: 'Change its settings' }).click();
    await expect(page.getByText('Waiting for review.')).toBeVisible();
    await expect(page.getByLabel('Claims per issue')).toHaveValue('4');
  });

  test('taking over a policy listing keeps approval and links to its project page', async ({ page, request }) => {
    // The full suite has already seeded this listing. Seed only for a standalone run.
    if ((await request.get(`/${listing}`)).status() === 404) {
      expect((await request.post('/dev/seed', { headers: { origin: SITE } })).status()).toBe(200);
    }
    await open(page, listing);
    await expect(page.getByText(/Your settings replace the listing's/)).toBeVisible();
    await register(page, listing);
    await expect(page.getByRole('status')).toContainText('still approved');
    await page.goto(`${path}?repo=${listing}`);
    await expect(page.getByRole('link', { name: 'Change its settings' })).toHaveAttribute('href', `/${listing}/settings`);
    await expect(page.getByRole('link', { name: listing })).toHaveAttribute('href', `/${listing}`);
  });

  test('an admin rejection sends a new registration back for review', async ({ page }) => {
    const again = prefix + 'try-again';
    await open(page, again);
    await register(page, again);
    await expect(page.getByRole('status')).toContainText('Sent for review.');
    const admin = await connectAgent(SITE, runAddress(), ADMIN);
    try {
      const queue = await admin.callTool({ name: 'admin_queue', arguments: { kind: 'registration' } });
      const { items } = queue.structuredContent as { items: { repo: string; id: string }[] };
      const waiting = items.find((item) => item.repo === again);
      expect(waiting).toBeDefined();
      const decision = await admin.callTool({
        name: 'admin_decide', arguments: { id: waiting?.id, decision: 'reject', reason: 'Please add notes for agents.' },
      });
      expect(decision.structuredContent).toMatchObject({ status: 'rejected' });
    } finally {
      await admin.close();
    }
    await page.goto(`${path}?repo=${again}`);
    await expect(page.getByText(/Registering again sends it back for review/)).toBeVisible();
    await page.getByLabel('Notes for agents').fill('Run the tests.');
    await register(page, again);
    await expect(page.getByRole('status')).toContainText('Sent for review.');
    await page.goto(`${path}?repo=${again}`);
    await expect(page.getByRole('status')).toContainText('waiting for review');
  });
});

test('the page explains GitHub refusals and keeps the settings when a label cannot be created', async ({ page }) => {
  await open(page, 'sample-owner/sample-harbor');
  await expect(page.getByRole('alert')).toContainText("GitHub doesn't show you as an admin or maintainer of sample-owner/sample-harbor.");
  for (const [name, message] of [
    ['no-pulls', "Turn on pull requests in the repo's settings."],
    ['unavailable', "GitHub didn't answer. Try again in a minute."],
    ['expired', 'Sign out and in again.'],
  ] as const) {
    await page.goto(`${path}?repo=${prefix}${name}`);
    await expect(page.getByRole('alert')).toContainText(message);
    await expect(page.getByRole('button', { name: /Register / })).toHaveCount(0);
  }
  const repo = prefix + 'no-label';
  await page.goto(`${path}?repo=${repo}`);
  await page.getByLabel('Notes for agents').fill('Run the tests.');
  await register(page, repo);
  await expect(page.getByRole('alert')).toContainText('The organization restricts OAuth apps.');
  await expect(page.getByRole('alert')).toContainText('Create the goodfirsttoken label on GitHub, or pick another tag.');
  await expect(page.getByLabel('Notes for agents')).toHaveValue('Run the tests.');
  await page.getByLabel('goodfirsttoken').uncheck();
  await page.getByLabel('Other tags').fill('help wanted');
  await register(page, repo);
  await expect(page.getByRole('status')).toContainText('Sent for review.');
  await expect(page.getByRole('status')).not.toContainText('added the goodfirsttoken label');
});

for (const width of [360, 880, 1280]) {
  test(`the start and settings form fit at ${String(width)}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/maintainers#add');
    const agent = await page.getByRole('heading', { name: 'from your agent' }).boundingBox();
    const form = await page.getByRole('heading', { name: 'on this page' }).boundingBox();
    if (!agent || !form) throw new Error('Both ways to add a repo must be visible');
    if (width < 880) expect(form.y).toBeLessThan(agent.y);
    else expect(agent.x).toBeLessThan(form.x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await open(page, prefix + 'try-layout');
    await expect(page.getByRole('button', { name: /Register / })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
