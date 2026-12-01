import type { GitHubFake } from '@goodfirsttoken/github-fake';
import { symmetricDecrypt } from 'better-auth/crypto';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { getPerson } from '../../src/db';
import { emptyDatabase } from '../db/helpers';
import {
  APP,
  Browser,
  ORIGIN,
  location,
  navLogin,
  parseSetCookie,
  pickOnGitHub,
  signIn,
  startGitHub,
  tokensIssued,
  wholeDatabase,
} from './helpers';

let github: GitHubFake;

beforeEach(async () => {
  await emptyDatabase();
  github = startGitHub();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('sign-in sends the person to GitHub asking for public_repo only, with PKCE, back to /auth/callback/github', async () => {
  const start = await new Browser().post('/auth/sign-in');

  const authorize = location(start);
  expect(start.status).toBe(303);
  expect(`${authorize.origin}${authorize.pathname}`).toBe(`${env.GH_WEB_URL}/login/oauth/authorize`);
  expect(authorize.searchParams.get('client_id')).toBe(APP.clientId);
  expect(authorize.searchParams.get('scope')).toBe('public_repo');
  expect(authorize.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/auth/callback/github`);
  expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
  expect(authorize.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/);
});

test('a person who signs in is recorded by numeric GitHub ID and lands on /me with their login in the nav', async () => {
  const browser = new Browser();

  const back = await signIn(browser, github, 'priya');
  const me = await browser.fetch('/me');

  expect(back.status).toBe(302);
  expect(location(back).toString()).toBe(`${ORIGIN}/me`);
  expect(await getPerson(env.DB, 1001)).toMatchObject({ githubId: 1001, login: 'priya' });
  expect(me.status).toBe(200);
  expect(await navLogin(me)).toBe('@priya');
  expect(await navLogin(await new Browser().fetch('/'))).toBeNull();
});

test('a renamed GitHub account signs in as the same person, under its new login', async () => {
  await signIn(new Browser(), github, 'priya');
  const account = github.state.accounts.priya;
  if (!account) throw new Error('the fake has no priya');
  Reflect.deleteProperty(github.state.accounts, 'priya');
  github.state.accounts['priya-renamed'] = { ...account, login: 'priya-renamed' };

  const browser = new Browser();
  await signIn(browser, github, 'priya-renamed');

  expect(await getPerson(env.DB, 1001)).toMatchObject({ login: 'priya-renamed' });
  expect(await navLogin(await browser.fetch('/me'))).toBe('@priya-renamed');
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM "user"').first('n')).toBe(1);
});

test('the GitHub token from sign-in is stored encrypted, and nowhere in the database in the clear', async () => {
  await signIn(new Browser(), github, 'kenji');
  const [token] = tokensIssued(github);
  const stored = await env.DB.prepare('SELECT access_token FROM account').first<{ access_token: string }>();

  expect(token).toMatch(/^gho_/);
  expect(await wholeDatabase()).not.toContain(token);
  expect(stored?.access_token).not.toContain(token);
  expect(await symmetricDecrypt({ key: env.AUTH_SECRET, data: stored?.access_token ?? '' })).toBe(token);
});

test('every cookie sign-in sets is host-only, with the __Host- prefix, Secure, and Path=/', async () => {
  const browser = new Browser();
  await signIn(browser, github, 'sam');
  await browser.post('/auth/sign-out');

  expect(browser.setCookies.length).toBeGreaterThan(0);
  for (const cookie of browser.setCookies) {
    expect(cookie.name, cookie.header).toMatch(/^__Host-/);
    expect(cookie.attributes, cookie.header).toContain('Secure');
    expect(cookie.attributes, cookie.header).toContain('Path=/');
    expect(cookie.attributes.some((a) => /^domain=/i.test(a)), cookie.header).toBe(false);
  }
});

test('a sign-in started from another site is refused before it reaches GitHub', async () => {
  const start = await new Browser().post('/auth/sign-in', {}, 'https://elsewhere.example');

  expect(start.status).toBe(403);
  expect(github.calls).toEqual([]);
});

test.each([
  ['no Origin', null],
  ['Origin null', 'null'],
  ["the site's host over http", 'http://primary.example'],
  ["the site's host on another port", 'https://primary.example:8443'],
])('a sign-in form with %s is refused, since only the site itself sends its forms', async (_, origin) => {
  const start = await new Browser().post('/auth/sign-in', {}, origin);

  expect(start.status).toBe(403);
  expect(start.headers.getSetCookie()).toEqual([]);
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM verification').first('n')).toBe(0);
});

test('the session cookie is HttpOnly and SameSite=Lax, and the cookie tying a sign-in to the browser lasts 5 minutes', async () => {
  const browser = new Browser();
  await signIn(browser, github, 'ines');
  const named = (name: string) => browser.setCookies.find((cookie) => cookie.name === name);

  expect(named('__Host-gft.session_token')?.attributes).toEqual(
    expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Secure', 'Path=/', 'Max-Age=604800']),
  );
  expect(named('__Host-gft.state')?.attributes).toEqual(
    expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Secure', 'Path=/', 'Max-Age=300']),
  );
});

test("an email GitHub gives never links one person's GitHub account to another person's user", async () => {
  await signIn(new Browser(), github, 'priya');
  // priya's sign-in stopped halfway, so her user has no GitHub account.
  await env.DB.prepare('DELETE FROM account').run();
  const lone = await env.DB.prepare('SELECT id, email FROM "user"').first<{ id: string; email: string }>();
  // kenji's public email on GitHub is the one priya's user holds.
  const priyasEmail = `${String(1001)}@github.invalid`;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await github.fetch(input, init);
    if (new URL(new Request(input, init).url).pathname !== '/user') return response;
    const user = await response.json<{ login: string }>();
    return Response.json(user.login === 'kenji' ? { ...user, email: priyasEmail } : user, { status: response.status });
  });

  const browser = new Browser();
  await signIn(browser, github, 'kenji');
  const accounts = await env.DB.prepare('SELECT user_id, account_id FROM account').all<{
    user_id: string;
    account_id: string;
  }>();

  expect(lone?.email).toBe(priyasEmail);
  expect(await navLogin(await browser.fetch('/me'))).toBe('@kenji');
  expect(accounts.results.map((row) => row.account_id)).toEqual(['1002']);
  expect(accounts.results[0]?.user_id).not.toBe(lone?.id);
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM "user"').first('n')).toBe(2);
});

test('a sign-in that stopped halfway, with the user written and the GitHub account not, works when tried again', async () => {
  await signIn(new Browser(), github, 'sam');
  // D1 writes Better Auth's user and account one after the other, so a
  // failure between them leaves a user with no account.
  await env.DB.prepare('DELETE FROM account').run();

  const browser = new Browser();
  const back = await signIn(browser, github, 'sam');

  expect(location(back).pathname).toBe('/me');
  expect(await navLogin(await browser.fetch('/me'))).toBe('@sam');
  expect(await env.DB.prepare('SELECT account_id FROM account').first('account_id')).toBe('1003');
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM "user"').first('n')).toBe(1);
});

test('GitHub sending back a sign-in this browser never started signs no one in', async () => {
  const mine = new Browser();
  const theirs = new Browser();
  const back = await pickOnGitHub(github, location(await theirs.post('/auth/sign-in')), 'lena');

  const answer = await mine.fetch(back.toString());
  const page = await (await mine.fetch(location(answer).toString())).text();

  expect(location(answer).pathname).toBe('/sign-in');
  expect(location(answer).searchParams.get('error')).toBeTruthy();
  expect(page).toMatch(/Sign-in didn(&#x27;|')t finish\. Try again\./);
  expect(await getPerson(env.DB, 1006)).toBeNull();
  expect(tokensIssued(github)).toEqual([]);
  expect(location(await mine.fetch('/me')).pathname).toBe('/sign-in');
});

test('a session lasts 7 days, and a page view a day or more after its last extension extends it to 7 days from then', async () => {
  const DAY = 24 * 60 * 60 * 1000;
  const browser = new Browser();
  await signIn(browser, github, 'priya');
  const setAtSignIn = browser.setCookies.find((cookie) => cookie.name === '__Host-gft.session_token');
  const expires = async () => Date.parse((await env.DB.prepare('SELECT expires_at FROM session').first<string>('expires_at')) ?? '');

  const fresh = await browser.fetch('/');
  const fiveDaysLeft = new Date(Date.now() + 5 * DAY).toISOString();
  await env.DB.prepare('UPDATE session SET expires_at = ?').bind(fiveDaysLeft).run();
  const later = await browser.fetch('/');

  const extended = later.headers.getSetCookie().map(parseSetCookie);

  expect(setAtSignIn?.attributes).toContain('Max-Age=604800');
  expect(fresh.headers.getSetCookie()).toEqual([]);
  expect(extended.map((cookie) => cookie.name)).toEqual(['__Host-gft.session_token']);
  expect(extended[0]?.attributes).toEqual(
    expect.arrayContaining(['Max-Age=604800', 'Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax']),
  );
  expect(extended[0]?.attributes.some((attribute) => /^domain=/i.test(attribute))).toBe(false);
  expect(await expires()).toBeGreaterThan(Date.now() + 7 * DAY - 60_000);
  expect(await navLogin(later)).toBe('@priya');
});

test('signed out, /me sends the person to sign in, and signed in, /sign-in sends them to /me', async () => {
  const browser = new Browser();
  const signedOut = await browser.fetch('/me');
  await signIn(browser, github, 'arjun');
  const signedIn = await browser.fetch('/sign-in');

  expect(location(signedOut).pathname).toBe('/sign-in');
  expect(location(signedIn).pathname).toBe('/me');
});

test('under /auth, only the sign-in routes answer, so none of Better Auth\'s other endpoints can be reached', async () => {
  const browser = new Browser();
  await signIn(browser, github, 'priya');

  for (const [method, path] of [
    ['POST', '/auth/sign-up/email'],
    ['POST', '/auth/sign-in/social'],
    ['GET', '/auth/get-session'],
    ['POST', '/auth/get-access-token'],
    ['POST', '/auth/update-user'],
    ['GET', '/auth/list-accounts'],
    ['GET', '/auth/sign-in'],
    ['GET', '/auth/sign-out'],
  ] as const) {
    const answer = await browser.fetch(path, {
      method,
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      ...(method === 'POST' ? { body: JSON.stringify({ providerId: 'github', name: 'x' }) } : {}),
    });
    expect(answer.status, `${method} ${path}`).toBe(404);
  }
});

// The paths sign-in can come back to are checked in next.test.ts. These
// tests send them through the whole sign-in.
async function signInWith(browser: Browser, fields: Record<string, string>, login = 'priya'): Promise<URL> {
  const start = await browser.post('/auth/sign-in', fields);
  const back = await pickOnGitHub(github, location(start), login);
  return location(await browser.fetch(back.toString()));
}

test('a sign-in started with a valid next lands on that page, and GitHub never sees it', async () => {
  const browser = new Browser();
  const start = await browser.post('/auth/sign-in', { next: '/request?repo=acme/widgets' });

  expect(location(start).toString()).not.toContain('widgets');
  const back = await pickOnGitHub(github, location(start), 'priya');
  const landed = location(await browser.fetch(back.toString()));

  expect(landed.pathname).toBe('/request');
  expect(landed.searchParams.get('repo')).toBe('acme/widgets');
  expect(await getPerson(env.DB, 1001)).toMatchObject({ login: 'priya' });
});

test.each([
  ['/maintainers/add?repo=acme/widgets', '/maintainers/add', '?repo=acme/widgets'],
  ['/acme/widgets/settings', '/acme/widgets/settings', ''],
])('a sign-in started with next=%s lands on it', async (next, pathname, search) => {
  const landed = await signInWith(new Browser(), { next });

  expect(landed.pathname).toBe(pathname);
  expect(landed.search).toBe(search);
});

test.each([
  '/a/b/settings/x',
  '/a/b/settings?x=1',
  '//evil.example',
  'https://evil.example/request?repo=a/b',
  '/\\evil.example',
  '/request?repo=a/b&x=1',
  '/request?repo=a%2Fb',
  '/request?repo=../b',
  '/me?next=/admin',
  '',
  `/request?repo=a/${'b'.repeat(200)}`,
])('a sign-in started with next=%j lands on /me', async (next) => {
  const landed = await signInWith(new Browser(), { next });

  expect(landed.origin).toBe(ORIGIN);
  expect(`${landed.pathname}${landed.search}`).toBe('/me');
});

test('a sign-in with no next lands on /me, as it always did', async () => {
  expect((await signInWith(new Browser(), {})).pathname).toBe('/me');
});

// GitHub sends the person back with an error when they turn the app down.
async function deniedOnGitHub(browser: Browser, fields: Record<string, string>): Promise<URL> {
  const authorize = location(await browser.post('/auth/sign-in', fields));
  const denied = new URL(authorize.searchParams.get('redirect_uri') ?? '');
  denied.searchParams.set('error', 'access_denied');
  denied.searchParams.set('state', authorize.searchParams.get('state') ?? '');
  return location(await browser.fetch(denied.toString()));
}

test('a failed sign-in with a valid next shows /sign-in with it, and the next try comes back', async () => {
  const browser = new Browser();
  const next = '/request?repo=acme/widgets';

  const answer = await deniedOnGitHub(browser, { next });
  const page = await (await browser.fetch(`${answer.pathname}${answer.search}`)).text();

  expect(answer.pathname).toBe('/sign-in');
  expect(answer.searchParams.get('error')).toBeTruthy();
  expect(answer.searchParams.get('next')).toBe(next);
  expect(page).toContain("You&#x27;ll come back to request acme/widgets.");
  expect(page).toMatch(/<input type="hidden" name="next" value="\/request\?repo=acme\/widgets"/);

  const retry = await signInWith(browser, { next: answer.searchParams.get('next') ?? '' }, 'lena');
  expect(retry.pathname).toBe('/request');
  expect(retry.searchParams.get('repo')).toBe('acme/widgets');
});

test('a failed sign-in with no valid next goes back to /sign-in with no next', async () => {
  const answer = await deniedOnGitHub(new Browser(), { next: '//evil.example' });

  expect(answer.pathname).toBe('/sign-in');
  expect(answer.searchParams.has('next')).toBe(false);
});

test('/sign-in takes next from its address, shows where the person comes back to, and drops a bad one', async () => {
  const good = await (await new Browser().fetch('/sign-in?next=%2Facme%2Fwidgets%2Fsettings')).text();
  const bad = await (await new Browser().fetch('/sign-in?next=%2F%2Fevil.example')).text();

  expect(good).toContain("You&#x27;ll come back to manage acme/widgets.");
  expect(good).toMatch(/name="next" value="\/acme\/widgets\/settings"/);
  expect(bad).not.toContain('name="next"');
  expect(bad).not.toContain('come back to');
});
