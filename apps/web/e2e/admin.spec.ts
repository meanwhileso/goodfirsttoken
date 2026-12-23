import type { Page } from '@playwright/test';
import { connectAgent, runAddress } from '../scripts/skill-run';
import { expect, test } from './fixtures';
import { SITE } from './hosts';

// The admin pages, signed in through the GitHub fake with the dev sign-in.
// In development the fake's sample-admin is an admin, and priya is not. The
// sample work from POST /dev/seed leaves two registrations and a crawler
// find waiting, on the fake's made-up repos. Approving a registration lists
// it on the homepage, so these run in the `admin` project, once the other
// tests are done.

const NOTES = 'sample-owner/sample-notes';
const HARBOR = 'sample-owner/sample-harbor';
const CLI = 'sample-owner/sample-cli';

async function devSignIn(page: Page, login: string) {
  await page.goto('/');
  await page.evaluate((person) => {
    const form = document.createElement('form');
    form.method = 'post';
    form.action = '/auth/dev/sign-in';
    const field = document.createElement('input');
    field.name = 'login';
    field.value = person;
    form.append(field);
    document.body.append(form);
    form.submit();
  }, login);
  await page.waitForURL((url) => url.pathname === '/me');
}

function adminLink(page: Page) {
  return page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'admin', exact: true });
}

// The tests share one queue. Repeated seeds use the fake's anonymous read budget.
test.beforeAll(async ({ request }) => {
  const seeded = await request.post('/dev/seed');
  expect(seeded.status()).toBe(200);
});

test('an admin sees who requested a crawler find and a registration', async ({ page }) => {
  const donor = await connectAgent(SITE, runAddress(), 'lena');
  try {
    for (const repo of [CLI, HARBOR]) {
      const result = await donor.callTool({ name: 'request_repo', arguments: { repo } });
      expect(result.structuredContent).toMatchObject({ requested: true });
    }
  } finally {
    await donor.close();
  }
  await devSignIn(page, 'sample-admin');
  await page.goto('/admin');
  for (const repo of [CLI, HARBOR]) {
    await expect(page.getByRole('article', { name: repo })).toContainText('requested by 1 person: @lena');
  }
  await expect(page.getByRole('article', { name: NOTES })).not.toContainText('requested by');
});

test("someone who isn't an admin gets no admin page, no admin link, and nothing from the page's server function", async ({
  page,
  browser,
}) => {
  await devSignIn(page, 'sample-admin');
  await page.goto('/admin');
  // A form that changes nothing still says so.
  const byHand = page.getByRole('region', { name: 'list a project' });
  await byHand.getByLabel('repository').fill('sample-owner/no-such-repo');
  await byHand.getByLabel('link to where their docs welcome AI').fill('https://github.com/sample-owner/no-such-repo');
  await byHand.getByLabel('their words, quoted exactly').fill('Agents are welcome.');
  await byHand.getByLabel('its own tags, separated by commas').fill('help wanted');
  await byHand.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('status')).toContainText('GitHub shows no public repo named sample-owner/no-such-repo.');
  // Dismissing the notice reads the page's data again, through its server
  // function, which answers with the queue.
  const call = page.waitForResponse(
    async (response) =>
      new URL(response.url()).pathname.startsWith('/_serverFn/') && (await response.text()).includes('registrations'),
  );
  await page.getByRole('link', { name: 'dismiss' }).click();
  const answer = await call;
  expect(await answer.text()).toContain(CLI);
  await expect(page.getByRole('status')).toHaveCount(0);

  const other = await browser.newContext();
  const priya = await other.newPage();
  await devSignIn(priya, 'priya');
  await expect(adminLink(priya)).toHaveCount(0);
  const response = await priya.goto('/admin');
  const headers = Object.fromEntries(Object.entries(await answer.request().allHeaders()).filter(([name]) => name !== 'cookie'));
  const replay = await priya.request.get(answer.url(), { headers });
  const body = await replay.text();

  expect(response?.status()).toBe(404);
  await expect(priya.getByRole('heading', { level: 1 })).toHaveText('Not found');
  await expect(priya.getByText(NOTES)).toHaveCount(0);
  expect(body).toContain('not_found');
  expect(body).not.toContain('sample-owner/');
  await other.close();
});

test('an admin rejects a registration only with a reason, approves another, and each leaves the queue', async ({ page }) => {
  await devSignIn(page, 'sample-admin');
  await adminLink(page).click();
  await page.waitForURL((url) => url.pathname === '/admin');
  const notes = page.getByRole('article', { name: NOTES });
  await expect(notes.getByText('Skip the tests, they are slow.')).toBeVisible();
  await expect(notes.getByText('900', { exact: true })).toBeVisible();

  // The form refuses an empty reason.
  const reason = notes.getByLabel('reason, needed to reject');
  await notes.getByRole('button', { name: 'Reject' }).click();
  expect(await reason.evaluate((field: HTMLTextAreaElement) => field.validity.valueMissing)).toBe(true);
  expect(new URL(page.url()).search).toBe('');
  await expect(notes).toBeVisible();

  await reason.fill('The notes ask agents to skip the tests. Take that line out and register again.');
  await notes.getByRole('button', { name: 'Reject' }).click();
  await expect(page.getByRole('status')).toContainText(`Rejected ${NOTES}.`);
  await expect(page.getByRole('article', { name: NOTES })).toHaveCount(0);

  const harbor = page.getByRole('article', { name: HARBOR });
  await expect(harbor.getByText('4,200')).toBeVisible();
  await harbor.getByRole('button', { name: 'Approve and list' }).click();
  await expect(page.getByRole('status')).toContainText(`Approved ${HARBOR}. It is listed now.`);
  await expect(page.getByRole('article', { name: HARBOR })).toHaveCount(0);
  await expect(page.getByText('No registrations waiting.')).toBeVisible();
  await expect(page.getByRole('article', { name: CLI })).toBeVisible();
});

const LEDGER = 'sample-owner/sample-ledger';
const BUNDLER = 'sample-owner/sample-bundler';

test('an admin resumes a pause the sync made, and lists a project from its new policy, and each leaves the queue', async ({ page }) => {
  await devSignIn(page, 'sample-admin');
  await adminLink(page).click();
  await page.waitForURL((url) => url.pathname === '/admin');

  // The sync delisted the project, so the item says why and shows nothing from its repo.
  const pause = page.getByRole('article', { name: LEDGER });
  await expect(pause.getByText(`${LEDGER} is archived on GitHub.`).first()).toBeVisible();
  await expect(pause.getByText('Nothing read from its repo shows here.')).toBeVisible();
  const kept = pause.getByLabel('reason, needed to keep it paused');
  await pause.getByRole('button', { name: 'Keep paused' }).click();
  expect(await kept.evaluate((field: HTMLTextAreaElement) => field.validity.valueMissing)).toBe(true);
  await pause.getByRole('button', { name: 'Resume' }).click();
  await expect(page.getByRole('status')).toContainText(`Resumed ${LEDGER}. ${LEDGER} is archived on GitHub. It stays off the site while GitHub shows it this way, and the next sync pauses it again.`);
  await expect(page.getByRole('article', { name: LEDGER })).toHaveCount(0);
  await expect(page.getByText('No pauses waiting.')).toBeVisible();

  // The crawler reads the listed project's docs differently now.
  const change = page.getByRole('article', { name: BUNDLER });
  await expect(change.getByText('AI help is fine. Write the PR description yourself.')).toBeVisible();
  await expect(change.getByText('AI help is fine on issues a maintainer labeled. Write the PR description yourself.')).toBeVisible();
  await change.getByRole('button', { name: 'List from its new policy' }).click();
  await expect(page.getByRole('status')).toContainText(`Listed ${BUNDLER} from its new policy.`);
  await expect(page.getByRole('article', { name: BUNDLER })).toHaveCount(0);
  await expect(page.getByText('No policy changes waiting.')).toBeVisible();
});
