import { MAX_REQUESTS_PER_DAY } from '@goodfirsttoken/core';
import type { GitHubFake } from '@goodfirsttoken/github-fake';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { blockDonor, createProject, savePerson, setProjectStatus } from '../../src/db';
import { Browser, ORIGIN, location, signIn, startGitHub } from '../auth/helpers';
import { emptyDatabase } from '../db/helpers';
import { emptyKv } from '../mcp/helpers';

// /request and /request.md through the whole Worker, with a browser signed in
// on the site against the GitHub fake (docs/specs/add-a-repo.md, under
// Pages). A GET reads the repo and records nothing. The form's POST checks
// the Origin, records or withdraws the request as the signed-in person, and
// sends them back to the page with a signed notice. The people and repos are
// the fake's sample data, and the repos a test makes are made up.

let github: GitHubFake;
const PRIYA = { githubId: 1001, login: 'priya' };
const MAINTAINER = { githubId: 1009, login: 'sample-maintainer' };
const NOTES = 'sample-owner/sample-notes';
const APP = 'sample-owner/sample-app';
const PARSER = 'sample-owner/sample-parser';

beforeEach(async () => {
  await emptyDatabase();
  await emptyKv();
  github = startGitHub();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  for (const person of [PRIYA, MAINTAINER]) await savePerson(env.DB, person, Date.now());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const repoRecord = (repo: string) => {
  const record = github.state.repos[repo.toLowerCase()];
  if (!record) throw new Error(`missing sample repo ${repo}`);
  return record;
};

async function priya(): Promise<Browser> {
  const browser = new Browser();
  await signIn(browser, github, PRIYA.login);
  return browser;
}

async function rows(): Promise<{ repo: string; withdrawn_at: number | null }[]> {
  const { results } = await env.DB.prepare('SELECT repo, withdrawn_at FROM repo_requests ORDER BY requested_at').all<{
    repo: string;
    withdrawn_at: number | null;
  }>();
  return results;
}

async function project(repo: string, paused = false): Promise<void> {
  await createProject(
    env.DB,
    {
      repo,
      status: 'approved',
      source: 'registered',
      policy: null,
      settings: { tags: ['help wanted'] },
      addedBy: MAINTAINER.githubId,
      repoIds: { repo: repoRecord(repo).id },
    },
    Date.now(),
  );
  if (paused) await setProjectStatus(env.DB, repo, { status: 'paused', reason: null, changedBy: MAINTAINER.githubId }, Date.now());
}

/** GitHub's API out of reach from here on: each call to it throws the failure, as fetch does when the network fails or times out. */
function unreachableGitHub(failure: Error): void {
  const reach = github.fetch;
  const api = new URL(env.GH_API_URL || 'https://api.github.com').origin;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    return new URL(url).origin === api ? Promise.reject(failure) : reach(input, init);
  });
}

const query = (repo: string) => `/request?repo=${encodeURIComponent(repo)}`;

/** The text of a page's HTML, with the markup gone, so a sentence can be matched. */
function words(html: string): string {
  return html
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/\s+/g, ' ');
}

/** Follows the form's redirect back to /request and reads the page. */
async function followed(browser: Browser, answer: Response): Promise<string> {
  expect(answer.status).toBe(303);
  const back = location(answer);
  expect(back.pathname).toBe('/request');
  const page = await browser.fetch(`${back.pathname}${back.search}`);
  expect(page.status).toBe(200);
  return words(await page.text());
}

describe('GET /request, signed in', () => {
  test('with no repo it shows the form alone, and reads nothing from GitHub', async () => {
    const browser = await priya();
    github.calls.length = 0;

    const html = await (await browser.fetch('/request')).text();

    expect(html).toContain('aria-label="Repo to request"');
    expect(html).not.toContain('Request sample-owner');
    expect(github.calls).toEqual([]);
  });

  test("a repo that isn't owner/repo or a GitHub link says how to type one", async () => {
    const browser = await priya();

    const html = await (await browser.fetch(query('not a repo'))).text();

    expect(words(html)).toContain('Type a repo as owner/repo, or paste its GitHub link.');
    expect(html).toMatch(/<input[^>]*aria-invalid="true"[^>]*aria-describedby="request-error"/);
    expect(html).toMatch(/<p[^>]*id="request-error"[^>]*>Type a repo as owner\/repo/);
  });

  test('a repo with no project shows its facts and the request button, and a GET records nothing', async () => {
    const browser = await priya();

    const page = words(await (await browser.fetch(query(NOTES))).text());

    expect(page).toContain(NOTES);
    expect(page).toContain('Not listed on Good First Token yet. Good First Token reads its docs.');
    expect(page).toContain(`Request ${NOTES}`);
    expect(page).toContain(`Ask Good First Token to add ${NOTES}.`);
    expect(await rows()).toEqual([]);
  });

  test('a GitHub link names the repo too', async () => {
    const browser = await priya();

    const page = words(await (await browser.fetch(query(`https://github.com/${NOTES}/issues/3`))).text());

    expect(page).toContain(`Request ${NOTES}`);
  });

  test('a repo that is not eligible shows the reason and no request button', async () => {
    repoRecord(NOTES).archived = true;
    const browser = await priya();

    const page = words(await (await browser.fetch(query(NOTES))).text());

    expect(page).toContain(`${NOTES} is archived on GitHub, so it takes no changes.`);
    expect(page).not.toContain(`Request ${NOTES}`);
  });

  test('a listed repo shows its status and its project page, with no request button', async () => {
    await project(APP);
    const browser = await priya();

    const html = await (await browser.fetch(query(APP))).text();

    expect(words(html)).toContain('Listed. Find its issues on its project page.');
    expect(html).toContain(`href="${ORIGIN}/${APP}"`);
    expect(words(html)).not.toContain(`Request ${APP}`);
  });

  test('a paused repo shows its status and its project page, with no request button', async () => {
    await project(APP, true);
    const browser = await priya();

    const page = words(await (await browser.fetch(query(APP))).text());

    expect(page).toContain('Listed and paused. It takes no claims right now.');
    expect(page).not.toContain(`Request ${APP}`);
  });

  test('a blocked donor reads that their account can not make requests', async () => {
    await blockDonor(env.DB, { githubId: PRIYA.githubId, reason: null, blockedBy: MAINTAINER.githubId }, Date.now());
    const browser = await priya();

    const page = words(await (await browser.fetch(query(NOTES))).text());

    expect(page).toContain("Your account can't make requests.");
    expect(page).not.toContain(`Request ${NOTES}`);
  });

  test("a repo GitHub doesn't answer for reads as try again in a minute", async () => {
    const browser = await priya();
    github.spendRateLimit(PRIYA.login, 'core', 1_000_000);

    const page = words(await (await browser.fetch(query(NOTES))).text());

    expect(page).toContain("GitHub didn't answer. Try again in a minute.");
    expect(await rows()).toEqual([]);
  });

  test("a network failure or timeout on the way to GitHub reads as try again in a minute, and leaks nothing", async () => {
    const browser = await priya();
    for (const failure of [
      new Error('Network connection lost.'),
      new TypeError('Network connection lost.'),
      new DOMException('The operation timed out.', 'TimeoutError'),
    ]) {
      unreachableGitHub(failure);

      const response = await browser.fetch(query(NOTES));
      const page = words(await response.text());

      expect(response.status).toBe(200);
      expect(page).toContain("GitHub didn't answer. Try again in a minute.");
      expect(page).not.toContain(failure.message);
    }
    expect(await rows()).toEqual([]);
  });
});

describe('POST /request', () => {
  test('Request records the request, and the page it comes back to says so, with a link to /me', async () => {
    const browser = await priya();

    const answer = await browser.post('/request', { repo: NOTES, action: 'request' });
    const page = await followed(browser, answer);

    expect(page).toContain(
      `Requested ${NOTES}. Not listed on Good First Token yet. Good First Token reads its docs. It can be listed when its docs welcome AI help, or when its maintainers register it. your requests`,
    );
    expect(page).toMatch(/You asked for it on [A-Z][a-z]{2} \d{1,2}\./);
    expect(page).toContain('Withdraw');
    expect((await rows()).map((row) => row.repo)).toEqual([NOTES]);
  });

  test("a network failure on the way to GitHub sends the person back with try again in a minute, and records nothing", async () => {
    const browser = await priya();
    unreachableGitHub(new Error('Network connection lost.'));

    const page = await followed(browser, await browser.post('/request', { repo: NOTES, action: 'request' }));

    expect(page).toContain("GitHub didn't answer. Try again in a minute.");
    expect(page).not.toContain('Network connection lost.');
    expect(await rows()).toEqual([]);
  });

  test('asking again records nothing more', async () => {
    const browser = await priya();
    await browser.post('/request', { repo: NOTES, action: 'request' });

    await browser.post('/request', { repo: NOTES, action: 'request' });

    expect(await rows()).toHaveLength(1);
  });

  test('Withdraw takes the request back and keeps its row', async () => {
    const browser = await priya();
    await browser.post('/request', { repo: NOTES, action: 'request' });

    const page = await followed(browser, await browser.post('/request', { repo: NOTES, action: 'withdraw' }));

    expect(page).toContain(`Withdrew your request for ${NOTES}.`);
    expect(page).toContain(`Request ${NOTES}`);
    const [row, ...rest] = await rows();
    expect(rest).toEqual([]);
    expect(row?.withdrawn_at).not.toBeNull();
  });

  test('the eleventh request in a day reads as rate limited', async () => {
    const browser = await priya();
    for (let i = 0; i < MAX_REQUESTS_PER_DAY; i++) {
      const repo = `sample-owner/sample-${String(i)}`;
      github.createRepo(repo);
      await browser.post('/request', { repo, action: 'request' });
    }

    const page = await followed(browser, await browser.post('/request', { repo: NOTES, action: 'request' }));

    expect(page).toContain(`You've sent ${String(MAX_REQUESTS_PER_DAY)} requests today.`);
    expect(await rows()).toHaveLength(MAX_REQUESTS_PER_DAY);
  });

  test('a post from another origin is refused with 403 and records nothing', async () => {
    const browser = await priya();

    const answer = await browser.post('/request', { repo: NOTES, action: 'request' }, 'https://evil.example');
    const none = await browser.post('/request', { repo: NOTES, action: 'request' }, null);

    expect(answer.status).toBe(403);
    expect(none.status).toBe(403);
    expect(await rows()).toEqual([]);
  });

  test('a notice only shows to the person it was signed for, and only when its signature holds', async () => {
    const browser = await priya();
    const answer = await browser.post('/request', { repo: NOTES, action: 'request' });
    const back = location(answer);
    const forged = new URL(back);
    forged.searchParams.set('notice', 'Requested sample-owner/anything. Listed.');

    const own = words(await (await browser.fetch(`${back.pathname}${back.search}`)).text());
    const changed = words(await (await browser.fetch(`${forged.pathname}${forged.search}`)).text());

    expect(own).toContain(`Requested ${NOTES}.`);
    expect(changed).not.toContain('Requested sample-owner/anything.');
    const signedOut = await new Browser().fetch(`${back.pathname}${back.search}`);
    expect(words(await signedOut.text())).not.toContain(`Requested ${NOTES}.`);
  });

  test('signed out, a post goes to sign-in and comes back to the repo', async () => {
    const answer = await new Browser().post('/request', { repo: NOTES, action: 'request' });

    expect(answer.status).toBe(303);
    expect(answer.headers.get('location')).toBe(`/sign-in?next=${encodeURIComponent(`/request?repo=${NOTES}`)}`);
    expect(await rows()).toEqual([]);
  });
});

describe('signed out', () => {
  test('/ and /request set no cookie and make no call to GitHub', async () => {
    const browser = new Browser();
    github.calls.length = 0;

    for (const path of ['/', '/request', query(NOTES), '/request.md', `/request.md?repo=${NOTES}`]) {
      const response = await browser.fetch(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.getSetCookie(), path).toEqual([]);
      await response.text();
    }

    expect(browser.setCookies).toEqual([]);
    expect(github.calls).toEqual([]);
  });

  test('a repo is shown as typed, with sign-in that comes back to it, and nothing from GitHub', async () => {
    repoRecord(NOTES).archived = true;
    const html = await (await new Browser().fetch(query(PARSER))).text();

    const page = words(html);
    expect(page).toContain(PARSER);
    expect(page).toContain('Sign in with GitHub to request it');
    expect(page).not.toContain('★');
    expect(html).toContain(`value="/request?repo=${PARSER}"`);
    expect(page).toContain(`Ask Good First Token to add ${PARSER}.`);
  });
});

describe('/request.md', () => {
  test('agrees with the page in each state it shows', async () => {
    const browser = await priya();
    const markdown = async (path: string) => (await browser.fetch(path)).text();

    expect(await markdown('/request.md')).toContain('# Request a repo');
    expect(await markdown(`/request.md?repo=${encodeURIComponent('not a repo')}`)).toContain(
      'Type a repo as owner/repo, or paste its GitHub link.',
    );
    const open = await markdown(`/request.md?repo=${NOTES}`);
    expect(open).toContain(`## ${NOTES}`);
    expect(open).toContain('Not listed on Good First Token yet. Good First Token reads its docs.');
    expect(open).toContain(`Ask Good First Token to add ${NOTES}.`);

    await browser.post('/request', { repo: NOTES, action: 'request' });
    expect(await markdown(`/request.md?repo=${NOTES}`)).toMatch(/You asked for it on [A-Z][a-z]{2} \d{1,2}\./);

    repoRecord(PARSER).archived = true;
    expect(await markdown(`/request.md?repo=${PARSER}`)).toContain(`${PARSER} is archived on GitHub`);

    await project(APP);
    const listed = await markdown(`/request.md?repo=${APP}`);
    expect(listed).toContain('Listed. Find its issues on its project page.');
    expect(listed).toContain(`${ORIGIN}/${APP}`);
  });

  test('signed out, it shows the repo as typed and where to sign in', async () => {
    const response = await new Browser().fetch(`/request.md?repo=${NOTES}`);

    const body = await response.text();
    expect(body).toContain(`${NOTES}: sign in with GitHub to request it`);
    expect(body).toContain(`${ORIGIN}/sign-in?next=${encodeURIComponent(`/request?repo=${NOTES}`)}`);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  test("is the page's own path with Accept: text/markdown too", async () => {
    const response = await new Browser().fetch('/request', { headers: { accept: 'text/markdown' } });

    expect(response.headers.get('content-type')).toContain('text/markdown');
    expect(await response.text()).toContain('# Request a repo');
  });
});
