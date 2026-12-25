import { LOCAL_WEB_URL } from '@goodfirsttoken/github-fake/local';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { ADMIN, connectAgent, MAINTAINER, runAddress } from '../scripts/skill-run';
import { expect, test } from './fixtures';
import { SITE } from './hosts';

// A project's settings page, against the GitHub fake. The repos are this
// run's own registration fixtures, so nothing here changes a sample project.

const address = runAddress();
const fixtures = `${LOCAL_WEB_URL}/_fake/registration`;
const REASON = 'Please add notes for agents.';
let prefix: string;
let approved: string;
let rejected: string;
let pending: string;
let listing: string;

type Agent = Awaited<ReturnType<typeof connectAgent>>;

async function call(agent: Agent, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = await agent.callTool({ name, arguments: args });
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  return result.structuredContent as Record<string, unknown>;
}

test.beforeAll(async ({ request }) => {
  const response = await request.post(fixtures);
  expect(response.ok()).toBe(true);
  prefix = ((await response.json()) as { prefix: string }).prefix;
  approved = `${prefix}no-label`;
  rejected = `${prefix}try-again`;
  pending = `${prefix}tiny-lib`;
  listing = `${prefix}try-layout`;
  // The full suite has already seeded the delisted project. Seed only for a standalone run.
  if ((await request.get('/sample-owner/sample-app')).status() === 404) {
    expect((await request.post('/dev/seed', { headers: { origin: SITE } })).status()).toBe(200);
  }

  const [maintainer, admin] = [await connectAgent(SITE, runAddress(), MAINTAINER), await connectAgent(SITE, runAddress(), ADMIN)];
  try {
    for (const repo of [approved, rejected, pending]) {
      await call(maintainer, 'register_project', { repo, settings: { tags: ['help wanted'] } });
    }
    const { items } = (await call(admin, 'admin_queue', { kind: 'registration' })) as { items: { repo: string; id: string }[] };
    const id = (repo: string) => items.find((item) => item.repo === repo)?.id;
    await call(admin, 'admin_decide', { id: id(approved), decision: 'approve' });
    await call(admin, 'admin_decide', { id: id(rejected), decision: 'reject', reason: REASON });
    await call(admin, 'admin_add_project', {
      repo: listing,
      policy: { quote: 'Agents are welcome.', url: `https://github.com/${listing}/blob/main/CONTRIBUTING.md`, tier: 'invites_agents' },
      settings: { tags: ['help wanted'], agentNotes: 'Run the tests.' },
    });
  } finally {
    await maintainer.close();
    await admin.close();
  }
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

const settingsOf = (repo: string) => `/${repo}/settings`;

/** Opens the page signed out, and signs in from it, which comes back to it. */
async function open(page: Page, repo: string) {
  await page.goto(settingsOf(repo));
  await expect(page.getByText(`Sign in with GitHub to manage ${repo}.`)).toBeVisible();
  await page.getByRole('button', { name: 'Sign in with GitHub', exact: true }).click();
  await page.getByRole('button', { name: `@${MAINTAINER}`, exact: true }).click();
  await page.waitForURL((url) => url.pathname === settingsOf(repo));
}

const save = (page: Page) => page.getByRole('button', { name: 'Save changes' }).click();

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('a signed-out maintainer changes a setting, and the project page shows it with who made it', async ({ page }) => {
    await page.goto(`/${approved}`);
    await expect(page.getByRole('link', { name: 'settings', exact: true })).toHaveAttribute('href', settingsOf(approved));
    await open(page, approved);
    await expect(page.getByText(`approved · registered by @${MAINTAINER}`)).toBeVisible();
    await expect(page.getByLabel('help wanted')).toBeChecked();
    await page.getByLabel('Claims per issue').fill('7');
    await page.getByLabel('Notes for agents').fill('Run the tests.\nKeep changes small.');
    await save(page);
    await expect(page.getByRole('status')).toHaveText('Saved. Your project page shows the change, with who made it.');
    await expect(page.getByLabel('Claims per issue')).toHaveValue('7');

    await page.getByRole('link', { name: 'project page ↗' }).click();
    await expect(page).toHaveURL(`${SITE}/${approved}`);
    const rules = page.locator('.project-section').filter({ has: page.getByRole('heading', { name: 'rules' }) });
    await expect(rules).toContainText('Keep changes small.');
    await expect(rules.locator('.badge').filter({ hasText: '7' })).toHaveCount(1);
    await expect(rules).toContainText(`set by @${MAINTAINER}`);
  });

  test('a field with a problem says so under it, and the page keeps what was typed', async ({ page }) => {
    await open(page, pending);
    await expect(page.getByText('Waiting for review.')).toBeVisible();
    await page.getByLabel('Excluded tags').fill('Help wanted');
    await page.getByLabel('Notes for agents').fill('Run the tests.');
    await save(page);
    await expect(page.getByLabel('Excluded tags')).toHaveAccessibleDescription('lists "Help wanted", which is also a tag');
    await expect(page.getByLabel('Notes for agents')).toHaveValue('Run the tests.');

    await page.getByLabel('Excluded tags').fill('');
    await page.getByLabel('Issue repo').fill('sample-owner/sample-harbor');
    await save(page);
    await expect(page.getByLabel('Issue repo')).toHaveAccessibleDescription(
      "Only an admin or maintainer of that repo can keep the project's issues there.",
    );
    await expect(page.getByLabel('Notes for agents')).toHaveValue('Run the tests.');

    await page.getByLabel('Issue repo').fill('');
    await save(page);
    // A pending project has no page for the notice to point at.
    await expect(page.getByRole('status')).toHaveText('Saved.');
    await expect(page.getByRole('button', { name: 'pause' })).toHaveCount(0);
  });

  test('a maintainer pauses the project with a reason, and resumes it', async ({ page }) => {
    await open(page, approved);
    await page.getByLabel('reason (optional)').fill('Taking a break.');
    await page.getByRole('button', { name: 'pause' }).click();
    await expect(page.getByRole('status')).toHaveText(
      `Paused ${approved}. Agents get no new claims on it until a maintainer resumes it. dismiss`,
    );
    await expect(page.locator('.settings-status')).toContainText(new RegExp(`paused by @${MAINTAINER} on .+ · “Taking a break\\.”`));
    await page.goto(`/${approved}`);
    await expect(page.locator('main')).toContainText('Paused. Agents get no new claims here until it resumes.');

    await page.goto(settingsOf(approved));
    await page.getByRole('button', { name: 'resume' }).click();
    await expect(page.getByRole('status')).toHaveText(`Resumed ${approved}. Status: approved. dismiss`);
    await expect(page.getByRole('button', { name: 'pause' })).toBeVisible();
  });

  test('a maintainer has the tagged issues read now, and a second read says when to try again', async ({ page }) => {
    await open(page, approved);
    await page.getByRole('button', { name: 'read issues now' }).click();
    await expect(page.getByRole('status')).toHaveText('Read its tagged issues from GitHub just now. dismiss');
    await expect(page.getByText('The sync read every tagged issue under a minute ago.')).toBeVisible();
    await page.getByRole('button', { name: 'read issues now' }).click();
    await expect(page.getByRole('status')).toHaveText(/^Issues were read .+ ago\. Try again in \d+ minutes\. dismiss$/);
  });

  test("a pause by an admin shows who made it and why, and the maintainer can't resume it", async ({ page }) => {
    const admin = await connectAgent(SITE, runAddress(), ADMIN);
    try {
      await call(admin, 'admin_pause_project', { repo: approved, reason: 'Checking a report.' });
      await open(page, approved);
      const status = page.locator('.settings-status');
      await expect(status).toContainText(new RegExp(`paused by @${ADMIN} on .+ · “Checking a report\\.”`));
      await expect(status).toContainText('Only an admin can resume it.');
      await expect(page.getByRole('button', { name: 'resume' })).toHaveCount(0);
    } finally {
      await call(admin, 'admin_pause_project', { repo: approved, paused: false });
      await admin.close();
    }
  });

  test('a maintainer asks to be removed, the admin queue has the request, and withdrawing it takes it back out', async ({ page }) => {
    const admin = await connectAgent(SITE, runAddress(), ADMIN);
    const waiting = async () => {
      const { items } = (await call(admin, 'admin_queue', { kind: 'removal' })) as {
        items: { repo: string; requestedBy: string; removal: { reason: string } }[];
      };
      return items.filter((item) => item.repo === approved).map((item) => [item.requestedBy, item.removal.reason]);
    };
    try {
      await open(page, approved);
      const section = page.locator('.settings-removal');
      await section.getByLabel('reason').fill('x'.repeat(501));
      await section.getByRole('button', { name: 'Ask to be removed' }).click();
      await expect(section.getByRole('alert')).toHaveText('The reason must be at most 500 characters.');
      await expect(section.getByLabel('reason')).toHaveValue('x'.repeat(501));
      expect(await waiting()).toEqual([]);

      await section.getByLabel('reason').fill('We review  every pull request by hand now.');
      await section.getByRole('button', { name: 'Ask to be removed' }).click();
      await expect(page.getByRole('status')).toContainText(`Asked Good First Token's admins to remove ${approved}.`);
      await expect(section).toContainText(new RegExp(`@${MAINTAINER} asked to remove it on .+\\. It waits for an admin\\.`));
      expect(await waiting()).toEqual([[MAINTAINER, 'We review every pull request by hand now.']]);

      await section.getByRole('button', { name: 'pause it now' }).click();
      await expect(page.getByRole('status')).toContainText(`Paused ${approved}.`);
      await expect(section.getByRole('button', { name: 'pause it now' })).toHaveCount(0);
      await page.getByRole('button', { name: 'resume' }).click();

      await section.getByRole('button', { name: 'withdraw' }).click();
      await expect(page.getByRole('status')).toContainText(`Withdrew the request @${MAINTAINER} made on`);
      await expect(section.getByRole('button', { name: 'Ask to be removed' })).toBeVisible();
      expect(await waiting()).toEqual([]);
    } finally {
      await admin.close();
    }
  });
});

test("GitHub's own words show when it refuses to create the label", async ({ page }) => {
  await open(page, approved);
  await page.getByLabel('Other tags').fill('goodfirsttoken');
  await save(page);
  await expect(page.getByRole('alert')).toHaveText(
    'The organization restricts OAuth apps. Create the goodfirsttoken label on GitHub, or pick another tag.',
  );
  await expect(page.getByLabel('Other tags')).toHaveValue('goodfirsttoken');
});

test('each other state says what the maintainer can do', async ({ page }) => {
  await open(page, rejected);
  await expect(page.getByText(`Reason: ${REASON}`)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Register it again' })).toHaveAttribute('href', `/maintainers/add?repo=${rejected}`);
  await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0);

  await page.goto(settingsOf(listing));
  await expect(page.getByText('An admin listed this repo from its AI policy. Take it over to change its settings.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Take it over' })).toHaveAttribute('href', `/maintainers/add?repo=${listing}`);
  await expect(page.locator('dl')).toContainText('Run the tests.');
  // Pause's reason and a removal's are the only things to type.
  await expect(page.locator('main').getByRole('textbox')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Ask to be removed' })).toBeVisible();
  await expect(page.getByLabel('reason (optional)')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0);

  const absent = `${prefix}no-pulls`;
  await page.goto(settingsOf(absent));
  await expect(page.getByText(`${absent} isn't on Good First Token.`)).toBeVisible();
  await expect(page.getByRole('link', { name: `Add ${absent}` })).toHaveAttribute('href', `/maintainers/add?repo=${absent}`);

  await page.goto(settingsOf('sample-owner/sample-ledger'));
  await expect(page.getByText('sample-owner/sample-ledger is archived on GitHub.').first()).toBeVisible();
  await expect(page.getByText('The project has no page')).toBeVisible();

  for (const [repo, message] of [
    ['sample-owner/sample-harbor', "GitHub doesn't show you as an admin or maintainer of sample-owner/sample-harbor."],
    [`${prefix}unavailable`, "GitHub didn't answer. Try again in a minute."],
    [`${prefix}expired`, 'GitHub no longer takes the token this site holds for you. Sign out and in again.'],
  ] as const) {
    await page.goto(settingsOf(repo));
    await expect(page.getByRole('alert')).toHaveText(message);
    await expect(page.locator('main').getByRole('textbox')).toHaveCount(0);
  }
});

for (const width of [360, 1280]) {
  test(`the page fits and has no accessibility violations at ${String(width)}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, approved);
    const check = async () => {
      await expect(page.getByText(/holding a slot/)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const { violations } = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(violations.map((violation) => violation.id)).toEqual([]);
    };
    for (const repo of [approved, listing, rejected]) {
      await page.goto(settingsOf(repo));
      await check();
    }

    // Paused, with a reason as long as one can be, and the notice.
    await page.goto(settingsOf(approved));
    await page.getByLabel('reason (optional)').fill('w'.repeat(500));
    await page.getByRole('button', { name: 'pause' }).click();
    await expect(page.getByRole('button', { name: 'resume' })).toBeVisible();
    await check();
    await page.getByRole('link', { name: 'dismiss' }).click();
    await expect(page.getByRole('status')).toHaveCount(0);
    await page.getByRole('button', { name: 'resume' }).click();
    await expect(page.getByRole('button', { name: 'pause' })).toBeVisible();

    // A request that waits.
    await page.getByLabel('reason', { exact: true }).fill('By hand now.');
    await page.getByRole('button', { name: 'Ask to be removed' }).click();
    await expect(page.getByRole('button', { name: 'pause it now' })).toBeVisible();
    await check();
    await page.getByRole('button', { name: 'withdraw' }).click();
    await expect(page.getByRole('button', { name: 'Ask to be removed' })).toBeVisible();
  });
}
