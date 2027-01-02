import { LOCAL_WEB_URL } from '@goodfirsttoken/github-fake/local';
import type { Page, Route } from '@playwright/test';
import { runAddress } from '../scripts/skill-run';
import { expect } from './fixtures';
import { SITE } from './hosts';

/**
 * Clicks the site's sign-in button named `button`, and signs in on the GitHub
 * fake as `login`, from a client address no other sign-in has. The site
 * counts two requests of each sign-in against its limit for the address: the
 * button's, and GitHub's return to the callback. Requests with no address all
 * count together.
 *
 * GitHub's return is a redirect, and Playwright calls no route for the
 * request a redirect leads to. That request keeps the headers set on the one
 * before it, so the fake's form carries the address to the callback.
 */
export async function signInFromOwnAddress(page: Page, button: string, login: string) {
  const address = runAddress();
  const fromAddress = (route: Route) =>
    route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': address } });
  await page.route(`${SITE}/auth/sign-in`, fromAddress);
  await page.route(`${LOCAL_WEB_URL}/login/oauth/authorize`, fromAddress);

  await page.getByRole('button', { name: button, exact: true }).click();
  const [callback] = await Promise.all([
    page.waitForRequest((request) => request.url().startsWith(`${SITE}/auth/callback/github?`)),
    page.getByRole('button', { name: `@${login}`, exact: true }).click(),
  ]);
  expect(
    await callback.headerValue('cf-connecting-ip'),
    "GitHub's return to the site came from this sign-in's address",
  ).toBe(address);
}
