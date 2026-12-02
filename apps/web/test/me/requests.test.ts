import type { GitHubFake } from '@goodfirsttoken/github-fake';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { blockDonor, createProject, savePerson, setProjectStatus, withdrawOwnRequest } from '../../src/db';
import { requestRepo } from '../../src/requests/request';
import { Browser, ORIGIN, location, signIn, startGitHub } from '../auth/helpers';
import { emptyDatabase } from '../db/helpers';
import { emptyKv } from '../mcp/helpers';

// The person's requests for a repo, on /me and /me.md, and Withdraw
// (docs/specs/add-a-repo.md, under Requesting a repo). The people and repos
// are the GitHub fake's sample data, and the repos a test makes are made up:
// priya and kenji are donors with no role on the sample-owner repos, and
// sample-maintainer registered the projects here.

let github: GitHubFake;
const PRIYA = { githubId: 1001, login: 'priya' };
const KENJI = { githubId: 1002, login: 'kenji' };
const MAINTAINER = { githubId: 1009, login: 'sample-maintainer' };
const ADMIN = { githubId: 1010, login: 'sample-admin' };
const NOTES = 'sample-owner/sample-notes';
const PARSER = 'sample-owner/sample-parser';
const APP = 'sample-owner/sample-app';
const DAY = 86_400_000;
const NOON = Date.UTC(2026, 9, 14, 12, 0, 0);

beforeEach(async () => {
  await emptyDatabase();
  await emptyKv();
  github = startGitHub();
  vi.spyOn(env.MCP_LIMITER, 'limit').mockResolvedValue({ success: true });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  for (const person of [PRIYA, KENJI, MAINTAINER, ADMIN]) await savePerson(env.DB, person, Date.now());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function idOf(repo: string): number {
  const record = github.state.repos[repo.toLowerCase()];
  if (!record) throw new Error(`missing sample repo ${repo}`);
  return record.id;
}

/** The person asks for the repo, as request_repo does, at `now`. */
async function ask(person: typeof PRIYA, repo: string, now: number): Promise<void> {
  const token = github.tokenFor(person.login);
  const answer = await requestRepo(env.DB, { ...person, gitHubToken: () => Promise.resolve(token) }, { repo }, ORIGIN, now);
  if ('code' in answer) throw new Error(answer.message);
}

async function project(repo: string, status: 'approved' | 'paused') {
  await createProject(
    env.DB,
    { repo, status: 'approved', source: 'registered', policy: null, settings: { tags: ['help wanted'] }, addedBy: MAINTAINER.githubId, repoIds: { repo: idOf(repo) } },
    Date.now(),
  );
  if (status === 'paused') await setProjectStatus(env.DB, repo, { status: 'paused', reason: null, changedBy: MAINTAINER.githubId }, Date.now());
}

async function site(person: typeof PRIYA): Promise<Browser> {
  const browser = new Browser();
  await signIn(browser, github, person.login);
  return browser;
}

async function page(browser: Browser): Promise<string> {
  const answer = await browser.fetch('/me');
  expect(answer.status).toBe(200);
  return answer.text();
}

async function markdown(browser: Browser): Promise<string> {
  const answer = await browser.fetch('/me.md');
  expect(answer.status).toBe(200);
  return answer.text();
}

/** The section's HTML, from its heading to the next section's. */
function requestsOf(html: string): string {
  const start = html.indexOf('Your requests');
  if (start === -1) throw new Error('the page has no requests section');
  return html.slice(start, html.indexOf('</section>', start));
}

/** The notice the page shows, as HTML, or null when it shows none. */
function shown(html: string): string | null {
  return /<p class="account__notice" role="status">(.*?)<\/p>/s.exec(html)?.[1] ?? null;
}

/** Follows the form's redirect back to /me, and returns the page's HTML. */
async function back(browser: Browser, answer: Response): Promise<string> {
  expect(answer.status).toBe(303);
  const to = location(answer);
  expect(to.pathname).toBe('/me');
  return (await browser.fetch(`${to.pathname}${to.search}`)).text();
}

async function requestRows(): Promise<{ repo: string; github_id: number; withdrawn_at: number | null }[]> {
  const { results } = await env.DB.prepare('SELECT repo, github_id, withdrawn_at FROM repo_requests ORDER BY requested_at, id').all<{
    repo: string;
    github_id: number;
    withdrawn_at: number | null;
  }>();
  return results;
}

async function requestId(repo: string): Promise<string> {
  const row = await env.DB.prepare('SELECT id FROM repo_requests WHERE repo = ?').bind(repo).first<{ id: string }>();
  if (row === null) throw new Error(`no request for ${repo}`);
  return row.id;
}

describe('your requests on /me', () => {
  test('a request shows as not listed yet, then as listed with a link to its project page once a project has it', async () => {
    await ask(PRIYA, NOTES, NOON);
    const browser = await site(PRIYA);

    const before = requestsOf(await page(browser));
    expect(before).toContain('sample-owner/sample-notes');
    expect(before).toContain('not listed yet');
    expect(before).toContain('Not listed on Good First Token yet. Its maintainers can register it at /maintainers.');
    expect(before).toContain('asked Oct 14');
    expect(before).not.toContain(`href="${ORIGIN}/${NOTES}"`);
    expect(await markdown(browser)).toContain(`sample-owner/sample-notes: not listed yet, asked Oct 14. Not listed on Good First Token yet.`);
    expect(await markdown(browser)).toContain('To take one back, call `request_repo` with the repo and `withdraw: true`.');

    await project(NOTES, 'approved');

    const after = requestsOf(await page(browser));
    expect(after).toContain('listed');
    expect(after).not.toContain('not listed yet');
    expect(after).toContain(`href="${ORIGIN}/${NOTES}"`);
    expect(after).toContain('Listed. Find its issues on its project page.');
    expect(await markdown(browser)).toContain(`[${NOTES}](${ORIGIN}/${NOTES}): listed, asked Oct 14. Listed. Find its issues on its project page.`);
  });

  test('a request for a paused project shows as paused, with a link to its page', async () => {
    await ask(PRIYA, PARSER, NOON);
    await project(PARSER, 'paused');
    const browser = await site(PRIYA);

    const section = requestsOf(await page(browser));

    expect(section).toContain('paused');
    expect(section).toContain(`href="${ORIGIN}/${PARSER}"`);
    expect(section).toContain('Listed and paused. It takes no claims right now.');
  });

  test('the newest request is first, and a withdrawn one is not shown', async () => {
    await ask(PRIYA, NOTES, NOON);
    await ask(PRIYA, PARSER, NOON + DAY);
    await ask(PRIYA, APP, NOON + 2 * DAY);
    const browser = await site(PRIYA);
    await browser.post('/me', { action: 'withdraw_request', request: await requestId(PARSER) });

    const section = requestsOf(await page(browser));

    expect(section).not.toContain(PARSER);
    expect(section.indexOf(APP)).toBeGreaterThan(-1);
    expect(section.indexOf(APP)).toBeLessThan(section.indexOf(NOTES));
    const text = await markdown(browser);
    expect(text.indexOf(APP)).toBeLessThan(text.indexOf(NOTES));
    expect(text).not.toContain(PARSER);
  });

  test("shows only the signed-in person's own requests", async () => {
    await ask(PRIYA, NOTES, NOON);
    await ask(KENJI, PARSER, NOON);

    const section = requestsOf(await page(await site(KENJI)));

    expect(section).toContain(PARSER);
    expect(section).not.toContain(NOTES);
  });

  test("asks GitHub nothing: a request for a repo GitHub no longer shows still shows, with its status from the database", async () => {
    await ask(PRIYA, NOTES, NOON);
    Reflect.deleteProperty(github.state.repos, NOTES.toLowerCase());
    const browser = await site(PRIYA);

    const section = requestsOf(await page(browser));

    expect(section).toContain(NOTES);
    expect(section).toContain('not listed yet');
  });

  test('with no request, it says to ask an agent or request one at /request, on the page and in /me.md', async () => {
    const browser = await site(PRIYA);

    const section = requestsOf(await page(browser));
    expect(section).toContain('No requests yet. Ask your agent to request a repo, or');
    expect(section).toContain('href="/request"');
    const text = await markdown(browser);
    expect(text).toContain(`No requests yet. Ask your agent to request a repo, or [request one here](${ORIGIN}/request).`);
    expect(text).not.toContain('withdraw: true');
  });

  test("when the requests can't be read, the section says so in a line and the rest of /me shows", async () => {
    const browser = await site(PRIYA);
    const prepare = env.DB.prepare.bind(env.DB);
    vi.spyOn(env.DB, 'prepare').mockImplementation((sql: string) => {
      if (sql.includes('repo_requests')) throw new Error('D1 is down.');
      return prepare(sql);
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const html = await page(browser);

    expect(requestsOf(html)).toContain('Your requests can&#x27;t be read right now. Load the page again in a minute.');
    expect(html).toContain('connected agents');
    expect(html).toContain('interests');
    expect(await markdown(browser)).toContain("Your requests can't be read right now. Load the page again in a minute.");
  });
});

describe('Withdraw on /me', () => {
  test('takes back the request, shows no more of it, and keeps the row so the day still counts it', async () => {
    await ask(PRIYA, NOTES, NOON);
    const browser = await site(PRIYA);

    const html = await back(browser, await browser.post('/me', { action: 'withdraw_request', request: await requestId(NOTES) }));

    expect(shown(html)).toContain('Withdrew your request for sample-owner/sample-notes.');
    expect(requestsOf(html)).not.toContain(NOTES);
    const [row, ...rest] = await requestRows();
    expect(rest).toEqual([]);
    expect(row?.withdrawn_at).not.toBeNull();
  });

  test("offers Withdraw for each live request, as a form that posts to /me", async () => {
    await ask(PRIYA, NOTES, NOON);
    await ask(PRIYA, PARSER, NOON);

    const section = requestsOf(await page(await site(PRIYA)));

    expect(section.match(/name="action" value="withdraw_request"/g)).toHaveLength(2);
    expect(section).toContain('aria-label="Withdraw your request for sample-owner/sample-notes"');
  });

  test("another donor's request is not withdrawn: it changes nothing, and still shows for its owner", async () => {
    await ask(PRIYA, NOTES, NOON);
    const kenji = await site(KENJI);

    const html = await back(kenji, await kenji.post('/me', { action: 'withdraw_request', request: await requestId(NOTES) }));

    expect(shown(html)).toContain('Nothing changed.');
    expect((await requestRows())[0]?.withdrawn_at).toBeNull();
    expect(requestsOf(await page(await site(PRIYA)))).toContain(NOTES);
  });

  test("the database refuses to withdraw another person's request, and withdraws the owner's once", async () => {
    await ask(PRIYA, NOTES, NOON);
    const id = await requestId(NOTES);

    expect(await withdrawOwnRequest(env.DB, KENJI.githubId, id, NOON)).toBe(false);
    expect((await requestRows())[0]?.withdrawn_at).toBeNull();
    expect(await withdrawOwnRequest(env.DB, PRIYA.githubId, id, NOON + 1)).toBe(true);
    expect((await requestRows())[0]?.withdrawn_at).toBe(NOON + 1);
    expect(await withdrawOwnRequest(env.DB, PRIYA.githubId, id, NOON + 2)).toBe(false);
    expect((await requestRows())[0]?.withdrawn_at).toBe(NOON + 1);
  });

  test('a request already withdrawn, or an ID that names none, changes nothing', async () => {
    await ask(PRIYA, NOTES, NOON);
    const browser = await site(PRIYA);
    const id = await requestId(NOTES);
    await browser.post('/me', { action: 'withdraw_request', request: id });
    const [withdrawn] = await requestRows();

    const again = await back(browser, await browser.post('/me', { action: 'withdraw_request', request: id }));
    const unknown = await back(browser, await browser.post('/me', { action: 'withdraw_request', request: 'rq_nothing' }));
    const missing = await back(browser, await browser.post('/me', { action: 'withdraw_request' }));

    for (const html of [again, unknown, missing]) expect(shown(html)).toContain('Nothing changed.');
    expect((await requestRows())[0]?.withdrawn_at).toBe(withdrawn?.withdrawn_at);
  });

  test('from another site, or signed out, it withdraws nothing', async () => {
    await ask(PRIYA, NOTES, NOON);
    const browser = await site(PRIYA);
    const id = await requestId(NOTES);

    const elsewhere = await browser.post('/me', { action: 'withdraw_request', request: id }, 'https://elsewhere.example');
    const signedOut = await new Browser().post('/me', { action: 'withdraw_request', request: id });

    expect(elsewhere.status).toBe(403);
    expect(signedOut.status).toBe(303);
    expect(location(signedOut).pathname).toBe('/sign-in');
    expect((await requestRows())[0]?.withdrawn_at).toBeNull();
  });
});

describe('a blocked donor on /me', () => {
  test("lists their requests and says their account can't make requests, with no Withdraw", async () => {
    await ask(PRIYA, NOTES, NOON);
    await blockDonor(env.DB, { githubId: PRIYA.githubId, reason: null, blockedBy: ADMIN.githubId }, Date.now());
    const browser = await site(PRIYA);

    const section = requestsOf(await page(browser));

    expect(section).toContain(NOTES);
    expect(section).toContain('Your account can&#x27;t make requests.');
    expect(section).not.toContain('withdraw_request');
    const text = await markdown(browser);
    expect(text).toContain("Your account can't make requests.");
    expect(text).toContain(NOTES);
    expect(text).not.toContain('withdraw: true');
  });
});
