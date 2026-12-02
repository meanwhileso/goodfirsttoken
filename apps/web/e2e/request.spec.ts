import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// Requesting a repo in the browser, against the GitHub fake: a signed-out
// visitor types a repo on the homepage, signs in, comes back to /request with
// it, and requests it. The state table's rows are covered by
// test/requests/request-page.test.ts. Signed in as @sam, whom no other test
// signs out. The repo is one of the fake's sample repos, which no other test
// requests.

const REPO = 'sample-owner/sample-notes';
const WIDTHS = [360, 1280];

async function scrollsSideways(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
}

test('a signed-out visitor types a repo on the homepage, signs in, and requests it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Repo to request' }).fill(REPO);
  await page.getByRole('button', { name: 'request', exact: true }).click();

  await page.waitForURL((url) => url.pathname === '/request');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Request a repo');
  await expect(page.getByRole('textbox', { name: 'Repo to request' })).toHaveValue(REPO);
  await expect(page.getByText(`Ask Good First Token to add ${REPO}.`)).toBeVisible();

  await page.getByRole('button', { name: 'Sign in with GitHub to request it' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in to the GitHub fake');
  await page.getByRole('button', { name: '@sam', exact: true }).click();

  await page.waitForURL((url) => url.pathname === '/request');
  expect(new URL(page.url()).searchParams.get('repo')).toBe(REPO);
  await expect(page.getByText('Not listed on Good First Token yet.')).toBeVisible();

  await page.getByRole('button', { name: `Request ${REPO}` }).click();
  await expect(page.locator('.account__notice')).toContainText(`Requested ${REPO}.`);
  await expect(page.getByRole('link', { name: 'your requests' })).toHaveAttribute('href', '/me');
  await expect(page.getByText(/You asked for it on [A-Z][a-z]{2} \d{1,2}\./)).toBeVisible();

  await page.getByRole('button', { name: 'Withdraw' }).click();
  await expect(page.locator('.account__notice')).toContainText(`Withdrew your request for ${REPO}.`);
  await expect(page.getByRole('button', { name: `Request ${REPO}` })).toBeVisible();
});

for (const width of WIDTHS) {
  test(`the homepage cards and /request fit at ${String(width)}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'request a repo' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'add your repo ↗' })).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);

    await page.goto(`/request?repo=${REPO}`);
    await expect(page.getByText(REPO).first()).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);
  });
}
