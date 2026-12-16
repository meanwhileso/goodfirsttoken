import { delistedReason, MAX_RELEASE_REASON, REVIEW_WINDOW_MS, tools, type ProjectSettingsInput } from '@goodfirsttoken/core';
import type { FakeState, GitHubFake } from '@goodfirsttoken/github-fake';
import { symmetricDecrypt } from 'better-auth/crypto';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { signNotice } from '../../src/auth/notice';
import { addToDoNotList, createProject, getPerson, getSubmission, saveIssues, savePerson, setDelisted, setProjectStatus } from '../../src/db';
import { loadMePage } from '../../src/me/page';
import { openPrRefusalText } from '../../src/me/refusals';
import { issueRoom } from '../../src/rooms/issue-room';
import { Browser, ORIGIN, location, signIn, startGitHub } from '../auth/helpers';
import { emptyDatabase } from '../db/helpers';
import { connectAgent, emptyKv, type ConnectedAgent } from '../mcp/helpers';
import { freshNumbers } from '../sync/helpers';

// /me, fetched and posted through the whole Worker by a browser signed in on
// the site with the GitHub fake, beside the donor's own agent, which claims
// and submits through the MCP client SDK. The donor's own git pushes the
// claim's branch to their fork, which the fake's commitFiles stands in for.
// The review queue and Open PR run my_work's and open_pr's rules with the
// GitHub token from the person's sign-in on the site, and Open PR clears
// the work for the donor to open its PR on GitHub. sample-maintainer is an
// admin of the made-up sample-owner repos, and the donors can push to none
// of them. Every project setting, issue, and file here is made up.

const APP = 'sample-owner/sample-app';
const BY = 'sample-maintainer';
const maintainer = { githubId: 1009, login: 'sample-maintainer' };
const PEOPLE = { priya: 1001, kenji: 1002, sam: 1003, lena: 1006 } as const;
type Login = keyof typeof PEOPLE;
const NOTES = { summary: 'Keeps the trailing slash when a rewrite runs.', checks: 'pnpm test: 12 passing.' };
const PR_CALL = 'POST /repos/{owner}/{repo}/pulls';
const TRAILED = 'Keep the trailing slash in rewrites\n\nAssisted-by: claude-code (claude-opus-5-5)';

let github: GitHubFake;

beforeEach(async () => {
  await emptyDatabase();
  await emptyKv();
  github = startGitHub();
  github.forkDelayMs = 0;
  // Issue rooms keep their storage across the tests in a file.
  freshNumbers(github, APP);
  vi.spyOn(env.MCP_LIMITER, 'limit').mockResolvedValue({ success: true });
  await savePerson(env.DB, maintainer, Date.now());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface Result {
  content: { type: string; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

interface Donor {
  agent: ConnectedAgent;
  login: Login;
  sessionId: string;
}

async function tool(d: Donor, name: string, args: Record<string, unknown>): Promise<Result> {
  const result = (await d.agent.client.callTool({ name, arguments: args })) as Result;
  if (result.isError) throw new Error(result.content.map((c) => c.text).join('\n'));
  return result;
}

/** The donor's agent, connected, with a session. */
async function agentOf(login: Login): Promise<Donor> {
  const agent = await connectAgent(github, login);
  const started = (await agent.client.callTool({
    name: 'start_session',
    arguments: { agent: 'claude-code', budget: { kind: 'until_limit' } },
  })) as Result;
  return { agent, login, sessionId: String(started.structuredContent?.sessionId) };
}

/** A browser signed in on the site as `login`. */
async function site(login: Login): Promise<Browser> {
  const browser = new Browser();
  await signIn(browser, github, login);
  return browser;
}

/** The GitHub token the site holds for the person from their sign-in on the site, decrypted. */
async function siteToken(login: Login): Promise<string> {
  const stored = await env.DB.prepare('SELECT access_token FROM account WHERE account_id = ?1')
    .bind(String(PEOPLE[login]))
    .first<string | null>('access_token');
  if (!stored) throw new Error(`the site holds no token for ${login}`);
  return symmetricDecrypt({ key: env.AUTH_SECRET, data: stored });
}

async function project(settings: ProjectSettingsInput): Promise<void> {
  await createProject(
    env.DB,
    { repo: APP, status: 'approved', source: 'registered', policy: null, settings, addedBy: maintainer.githubId },
    Date.now(),
  );
}

/** Opens a tagged issue on GitHub, and caches it as a sync would. */
async function tagged(title = 'Keep the trailing slash in rewrites'): Promise<string> {
  const number = github.openIssue(APP, { title, body: 'A rewrite from /docs/ drops the slash.', labels: ['help wanted'], by: BY });
  const issue = `${APP}#${String(number)}`;
  await saveIssues(env.DB, [{ issue, project: APP, title, labels: ['help wanted'], linkedPr: null, syncedAt: Date.now() }]);
  return issue;
}

/**
 * The donor's agent claims the issue, pushes the claim's branch to the
 * donor's fork, made with a token of their own when they have none, and
 * submits it.
 */
async function pushed(d: Donor, issue: string) {
  const claimed = await tool(d, 'claim_issue', { sessionId: d.sessionId, issue });
  const content = claimed.structuredContent as { claim: { claimId: string }; clone: { commit: string }; branch: { name: string } };
  const { claimId } = content.claim;
  const name = content.branch.name;
  const fork = `${d.login}/sample-app`;
  if (github.state.repos[fork] === undefined) {
    const made = await github.fetch(`${github.apiUrl}/repos/${APP}/forks`, {
      method: 'POST',
      headers: { authorization: `Bearer ${github.tokenFor(d.login)}`, 'content-type': 'application/json', 'user-agent': 'me-test' },
      body: '{}',
    });
    if (!made.ok) throw new Error(`no fork for ${d.login}`);
  }
  const branches = github.state.repos[fork]?.branches;
  if (!branches) throw new Error(`the fake has no fork ${fork}`);
  branches[name] ??= content.clone.commit;
  const head = github.commitFiles(fork, { 'src/rewrite.ts': 'export const keepSlash = true;\n' }, d.login, { branch: name, message: TRAILED });
  const result = await tool(d, 'submit_work', {
    claimId,
    branch: { repo: fork, name, head },
    ...NOTES,
    agent: 'claude-code',
    model: 'claude-opus-5-5',
  });
  return { claimId, name, head, fork, result };
}

/** The donor's agent claims the issue and submits work to it, which waits in their review queue. */
async function submitted(d: Donor, issue: string): Promise<string> {
  const { claimId, result } = await pushed(d, issue);
  expect(result.structuredContent?.reviewReason).not.toBe('ready_to_open');
  return claimId;
}

async function clearance(claimId: string) {
  return (await getSubmission(env.DB, claimId))?.clearance ?? null;
}

/** Follows the form's redirect back to /me, and returns the page's HTML. */
async function back(browser: Browser, answer: Response): Promise<string> {
  expect(answer.status).toBe(303);
  const to = location(answer);
  expect(to.pathname).toBe('/me');
  const page = await browser.fetch(`${to.pathname}${to.search}`);
  expect(page.status).toBe(200);
  return page.text();
}

/**
 * The notice the page shows, as HTML, or null when it shows none. The
 * page's address, which holds any notice, also rides in the page's own
 * data, so a test reads the notice where the page shows it.
 */
function shown(html: string): string | null {
  return /<p class="account__notice" role="status">(.*?)<\/p>/s.exec(html)?.[1] ?? null;
}

type PullRecord = FakeState['repos'][string]['issues'][string];

/** The open PRs in the sample repo, or the ones `login` opened. */
function pulls(login?: string): PullRecord[] {
  const repo = github.state.repos[APP.toLowerCase()];
  if (!repo) throw new Error(`the fake has no repo ${APP}`);
  return Object.values(repo.issues).filter(
    (issue) => issue.pull !== null && issue.state === 'open' && (login === undefined || issue.user === login),
  );
}

async function stateOf(issue: string, claimId: string) {
  return (await issueRoom(env.ISSUE_ROOM, issue).snapshot()).claims.find((c) => c.id === claimId)?.state;
}

const openPr = (claim: string, extra: Record<string, string> = {}) => ({ action: 'open_pr', claim, ...extra });

const release = (claim: string, reason: string) => ({ action: 'release_claim', claim, reason });

async function claimOn(donor: Donor, issue: string): Promise<string> {
  const result = await tool(donor, 'claim_issue', { sessionId: donor.sessionId, issue });
  return (result.structuredContent as { claim: { claimId: string } }).claim.claimId;
}

describe('claims in progress on /me', () => {
  test("lists only the signed-in person's active and paused claims, as my_work does", async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const [stale, fresh, other] = [await tagged('Old rewrite'), await tagged('New rewrite'), await tagged("Someone else's rewrite")];
    const priya = await agentOf('priya');
    const kenji = await agentOf('kenji');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() - 31 * 60_000);
    const paused = await claimOn(priya, stale).finally(() => vi.useRealTimers());
    const active = await claimOn(priya, fresh);
    const others = await claimOn(kenji, other);
    const working = (await tool(priya, 'my_work', {})).structuredContent?.working;
    expect(working).toMatchObject([{ claimId: paused, state: 'paused' }, { claimId: active, state: 'active' }]);

    const browser = await site('priya');
    const html = await (await browser.fetch('/me')).text();
    expect(html).toContain(`name="claim" value="${paused}"`);
    expect(html).toContain(`name="claim" value="${active}"`);
    expect(html).not.toContain(others);
    const freshUrl = `${ORIGIN}/${fresh.replace('#', '/issues/')}`;
    expect(html).toContain(`<a class="mono small" href="${freshUrl}">${fresh}</a>`);
    const markdown = await (await browser.fetch('/me.md')).text();
    expect(markdown).toContain(`[${stale}](${ORIGIN}/${stale.replace('#', '/issues/')}): Old rewrite, paused`);
    expect(markdown).toContain(`[${fresh}](${freshUrl}): New rewrite, working`);
    expect(markdown).not.toContain(other);
  });

  test.each([
    {
      status: 'do-not-list',
      reason: `${APP} is on the do-not-list, since its maintainers asked Good First Token to stop.`,
      stop: () => addToDoNotList(env.DB, { repo: APP, reason: null, addedBy: maintainer.githubId }, Date.now()),
      visibleInFeed: false,
    },
    {
      status: 'delisted',
      reason: `${APP} is archived on GitHub.`,
      stop: () => setDelisted(env.DB, APP, delistedReason(APP, 'archived'), Date.now()),
      visibleInFeed: true,
    },
  ])('shows claims on a $status project as release only, with the reason, and still lets the donor release them', async ({
    status, reason, stop, visibleInFeed,
  }) => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claim = await claimOn(priya, issue);
    await stop();
    const working = (await tool(priya, 'my_work', {})).structuredContent?.working;
    expect(working).toMatchObject([{ claimId: claim, state: 'active', resumable: false }]);

    const browser = await site('priya');
    const html = await (await browser.fetch('/me')).text();
    const markdown = await (await browser.fetch('/me.md')).text();
    expect({
      htmlStatus: html.includes('>release only<'),
      htmlReason: html.includes(`>${reason}<`),
      reasonHint: html.includes('Your reason may appear in the public feed.'),
      markdownStatus: markdown.includes(', release only.'),
      markdownReason: markdown.includes(reason),
      markdownHint: markdown.includes('Your reason may appear in the public feed.'),
    }).toEqual({
      htmlStatus: true,
      htmlReason: true,
      reasonHint: true,
      markdownStatus: true,
      markdownReason: true,
      markdownHint: true,
    });
    if (status === 'delisted') {
      const issueUrl = `${ORIGIN}/${issue.replace('#', '/issues/')}`;
      expect(html).toContain(`<span class="queue-item__title">${issue}</span>`);
      expect(html.includes(`href="${issueUrl}"`)).toBe(false);
      expect(markdown).toContain(`- ${issue}, release only.`);
    }

    const releaseReason = 'The project stopped taking work.';
    const done = await back(browser, await browser.post('/me', release(claim, releaseReason)));
    expect(shown(done)).toContain(`Released your claim on ${issue}.`);
    const room = issueRoom(env.ISSUE_ROOM, issue);
    expect((await room.snapshot()).claims).toContainEqual(expect.objectContaining({ id: claim, state: 'released', releaseReason }));
    expect((await room.history()).some((event) => event.kind === 'released' && event.text.includes(releaseReason))).toBe(visibleInFeed);
  });

  test('Release applies the shared reason validation and gives up the claim with its public reason', async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claim = await claimOn(priya, issue);
    const browser = await site('priya');

    const empty = await back(browser, await browser.post('/me', release(claim, ' \t ')));
    expect(shown(empty)).toContain('reason: must not be empty');
    const long = await back(browser, await browser.post('/me', release(claim, 'x'.repeat(MAX_RELEASE_REASON + 1))));
    expect(shown(long)).toContain(`reason: must be at most ${String(MAX_RELEASE_REASON)} characters`);
    expect(await stateOf(issue, claim)).toBe('active');

    const done = await back(browser, await browser.post('/me', release(claim, '  Out of\r\n time.  ')));
    expect(shown(done)).toContain(`Released your claim on ${issue}.`);
    expect(done).not.toContain(`name="claim" value="${claim}"`);
    expect((await issueRoom(env.ISSUE_ROOM, issue).snapshot()).claims).toContainEqual(
      expect.objectContaining({ id: claim, state: 'released', releaseReason: 'Out of time.' }),
    );

    const repeated = await back(browser, await browser.post('/me', release(claim, 'A second reason.')));
    expect(shown(repeated)).toContain('This claim was released.');
    expect((await issueRoom(env.ISSUE_ROOM, issue).snapshot()).claims).toContainEqual(
      expect.objectContaining({ id: claim, state: 'released', releaseReason: 'Out of time.' }),
    );
  });

  test("Release changes nothing on someone else's claim", async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const claim = await claimOn(await agentOf('priya'), issue);
    const kenji = await site('kenji');

    const answer = await back(kenji, await kenji.post('/me', release(claim, 'No time left.')));

    expect(shown(answer)).toContain('Only the person who made the claim can do this.');
    expect(await stateOf(issue, claim)).toBe('active');
  });
});

describe('the review queue on /me', () => {
  test("lists the person's own work waiting for its PR, with its summary and diff, and nobody else's", async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const [mine, theirs] = [await tagged('Keep the trailing slash'), await tagged('Keep the query string')];
    const priya = await agentOf('priya');
    const kenji = await agentOf('kenji');
    const claimId = await submitted(priya, mine);
    const kenjiClaim = await submitted(kenji, theirs);
    const browser = await site('priya');

    const page = await (await browser.fetch('/me')).text();

    expect(page).toContain(mine);
    expect(page).toContain(NOTES.summary);
    expect(page).toContain('The project asks you to read the diff before its PR opens.');
    expect(page).toContain(`name="claim" value="${claimId}"`);
    expect(page).toContain(`/compare/`);
    expect(page).not.toContain(theirs);
    expect(page).not.toContain(kenjiClaim);
    expect(page).not.toContain('Keep the query string');
  });

  test('shows the titles and summaries agents wrote as text', async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged('<img src=x onerror=alert(1)>');
    const priya = await agentOf('priya');
    await submitted(priya, issue);

    const page = await (await (await site('priya')).fetch('/me')).text();

    expect(page).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(page).not.toContain('<img src=x');
  });

  test('the page is never stored, by a browser or anyone else, so it is gone after sign-out', async () => {
    const page = await (await site('lena')).fetch('/me');

    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toMatch(/^text\/html/);
    expect(page.headers.get('cache-control')).toBe('no-store');
  });

  test('says how long work waits for its PR, as long as core keeps it in the queue', async () => {
    const page = await (await (await site('lena')).fetch('/me')).text();

    expect(page).toContain(`Open the PR within ${String(REVIEW_WINDOW_MS / 86_400_000)} days of the first submission.`);
  });

  test('with no work waiting, it says so', async () => {
    const page = await (await (await site('lena')).fetch('/me')).text();

    expect(page).toContain('Nothing to open yet.');
  });

  test("when GitHub no longer takes the site's token, the queue says to sign in again, the agents stay listed, and Open PR opens nothing", async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claimId = await submitted(priya, issue);
    const browser = await site('priya');
    Reflect.deleteProperty(github.state.tokens, await siteToken('priya'));

    const page = await (await browser.fetch('/me')).text();
    const answer = await back(browser, await browser.post('/me', openPr(claimId)));

    expect(page).toContain('GitHub rejected your saved token.');
    expect(page).toContain('aria-label="Disconnect Claude Code (test)"');
    expect(shown(answer)).toContain('No PR opened. GitHub no longer takes the token this site holds for you.');
    expect(pulls()).toEqual([]);
    expect(await stateOf(issue, claimId)).toBe('awaiting_review');
  });
});

describe('Open PR on /me', () => {
  test('clears the work as the donor with the token from their sign-in on the site, with reads alone, and the work waits for its PR on GitHub', async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claimId = await submitted(priya, issue);
    const browser = await site('priya');
    const before = github.calls.length;

    const answer = await back(browser, await browser.post('/me', openPr(claimId)));

    const cleared = await clearance(claimId);
    expect(cleared?.body).toContain(NOTES.summary);
    expect(cleared?.body).toContain(`Closes #${issue.slice(issue.indexOf('#') + 1)}`);
    // Every call the form made to GitHub ran as priya, with her site token, and read.
    const made = github.calls.slice(before).filter((call) => call.url.startsWith(github.apiUrl));
    expect(made.length).toBeGreaterThan(0);
    expect(new Set(made.map((call) => call.token))).toEqual(new Set([await siteToken('priya')]));
    expect(made.filter((call) => call.method !== 'GET' && !call.operation.startsWith('query'))).toEqual([]);
    expect(pulls()).toEqual([]);
    expect(shown(answer)).toContain(`The PR for ${issue} is ready to open. Open it on GitHub from your queue.`);
    expect(await stateOf(issue, claimId)).toBe('awaiting_review');
  });

  test("a claim ID from another donor is refused, and nothing is read from GitHub, opened, or changed", async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claimId = await submitted(priya, issue);
    const kenji = await site('kenji');
    const before = github.calls.length;

    const answer = await back(kenji, await kenji.post('/me', openPr(claimId)));

    expect(shown(answer)).toContain('No PR opened. Only the person who made the claim can open its PR.');
    expect(github.calls.slice(before).filter((call) => call.url.startsWith(github.apiUrl))).toEqual([]);
    expect(pulls()).toEqual([]);
    expect(await stateOf(issue, claimId)).toBe('awaiting_review');
    expect(await (await (await site('priya')).fetch('/me')).text()).toContain(`name="claim" value="${claimId}"`);
  });

  test('a form from another site, or with no Origin, is refused with 403 and opens nothing', async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claimId = await submitted(priya, issue);
    const browser = await site('priya');

    const elsewhere = await browser.post('/me', openPr(claimId), 'https://elsewhere.example');
    const none = await browser.post('/me', openPr(claimId), null);
    const lookalike = await browser.post('/me', openPr(claimId), `${ORIGIN}.elsewhere.example`);

    expect([elsewhere.status, none.status, lookalike.status]).toEqual([403, 403, 403]);
    expect(pulls()).toEqual([]);
    expect(await stateOf(issue, claimId)).toBe('awaiting_review');
  });

  test('signed out, the form goes to sign-in and opens nothing', async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claimId = await submitted(priya, issue);

    const answer = await new Browser().post('/me', openPr(claimId));

    expect(answer.status).toBe(303);
    expect(location(answer).pathname).toBe('/sign-in');
    expect(pulls()).toEqual([]);
    expect(await stateOf(issue, claimId)).toBe('awaiting_review');
  });

  test("when GitHub answers with a server error, the page says no PR opened and to try again, and the work stays in the queue", async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claimId = await submitted(priya, issue);
    const browser = await site('priya');
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.url.startsWith(github.apiUrl)) {
        return Promise.resolve(Response.json({ message: 'Server Error' }, { status: 502 }));
      }
      return github.fetch(request);
    });

    const answer = await back(browser, await browser.post('/me', openPr(claimId)));

    expect(shown(answer)).toContain("No PR opened. GitHub didn&#x27;t answer. Try again in a minute.");
    expect(pulls()).toEqual([]);
    expect(await stateOf(issue, claimId)).toBe('awaiting_review');
  });

  test("when the donor's GitHub rate limit is spent, the page says no PR opened and to try again", async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claimId = await submitted(priya, issue);
    const browser = await site('priya');
    const resetAt = new Date(Date.now() + 3_600_000).toISOString();
    github.state.rateLimits = {
      priya: { core: { limit: 5000, used: 5000, resetAt }, graphql: { limit: 5000, used: 5000, resetAt } },
    };

    const answer = await back(browser, await browser.post('/me', openPr(claimId)));

    expect(shown(answer)).toContain("No PR opened. GitHub didn&#x27;t answer. Try again in a minute.");
    expect(pulls()).toEqual([]);
    expect(await stateOf(issue, claimId)).toBe('awaiting_review');
  });

  test("a second Open PR on work whose PR is open says so in the page's words, and opens no second PR", async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const { claimId, name } = await pushed(priya, issue);
    const browser = await site('priya');
    await back(browser, await browser.post('/me', openPr(claimId)));
    const cleared = await clearance(claimId);
    // priya opens the PR on GitHub's form, and her agent records it.
    const made = await github.fetch(`${github.apiUrl}/repos/${APP}/pulls`, {
      method: 'POST',
      headers: { authorization: `Bearer ${github.tokenFor('priya')}`, 'content-type': 'application/json', 'user-agent': 'me-test' },
      body: JSON.stringify({ title: 'Keep the trailing slash in rewrites', body: cleared?.body, head: `priya:${name}`, base: 'main' }),
    });
    const { html_url: url }: { html_url: string } = await made.json();
    await tool(priya, 'record_pr', { claimId, pr: url });

    const again = await back(browser, await browser.post('/me', openPr(claimId)));

    expect(shown(again)).toContain('No PR opened. This work already has a PR. Find it on the issue on GitHub.');
    expect(pulls('priya')).toHaveLength(1);
  });

  test("work its agent released since the page loaded is refused in words for the person, naming no tool", async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claimId = await submitted(priya, issue);
    const browser = await site('priya');
    await tool(priya, 'release_claim', { claimId, reason: 'Stopped for the day' });

    const answer = await back(browser, await browser.post('/me', openPr(claimId)));

    expect(shown(answer)).toContain(
      'No PR opened. The claim was released, so this work can&#x27;t open as a PR. Ask your agent to claim the issue again.',
    );
    expect(shown(answer)).not.toContain('release_claim');
    expect(await clearance(claimId)).toBeNull();
  });

  test.each([
    {
      kind: 'do-not-listed',
      stop: () => addToDoNotList(env.DB, { repo: APP, reason: null, addedBy: maintainer.githubId }, Date.now()),
    },
    {
      kind: 'delisted',
      stop: () => setDelisted(env.DB, APP, delistedReason(APP, 'archived'), Date.now()),
    },
  ])('a released claim on a $kind project is refused without suggesting claiming again', async ({ stop }) => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claimId = await submitted(priya, issue);
    const browser = await site('priya');
    await stop();
    await tool(priya, 'release_claim', { claimId, reason: 'Project stopped' });

    const answer = await back(browser, await browser.post('/me', openPr(claimId)));

    expect(shown(answer)).toContain(
      'No PR opened. The claim was released, so this work can&#x27;t open as a PR. The project no longer takes work through Good First Token. Pick another issue.',
    );
    expect(shown(answer)).not.toContain('claim the issue again');
    expect(shown(answer)).not.toContain('release_claim');
    expect(await clearance(claimId)).toBeNull();
  });

  test('an expired claim on a stopped project is refused on /me without suggesting claiming again', async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    let claimId: string;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() - REVIEW_WINDOW_MS - 60_000);
      const priya = await agentOf('priya');
      claimId = await submitted(priya, issue);
    } finally {
      vi.useRealTimers();
    }
    const browser = await site('priya');
    await addToDoNotList(env.DB, { repo: APP, reason: null, addedBy: maintainer.githubId }, Date.now());

    const answer = await back(browser, await browser.post('/me', openPr(claimId)));

    expect(shown(answer)).toContain(
      'No PR opened. The claim expired before its PR opened. The project no longer takes work through Good First Token. Pick another issue.',
    );
    expect(shown(answer)).not.toContain('claim the issue again');
    expect(shown(answer)).not.toContain('release_claim');
    expect(await clearance(claimId)).toBeNull();
  });

  test('work in a project paused since the page loaded is refused with what the person can do, and clears nothing', async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const { claimId } = await pushed(priya, issue);
    const browser = await site('priya');
    await setProjectStatus(env.DB, APP, { status: 'paused', reason: 'Taking a break.', changedBy: maintainer.githubId }, Date.now());

    const answer = await back(browser, await browser.post('/me', openPr(claimId)));

    expect(shown(answer)).toContain('No PR opened. The project doesn&#x27;t take work through Good First Token now');
    expect(shown(answer)).toContain('If the project is paused, open the PR once it resumes.');
    expect(shown(answer)).not.toContain('release_claim');
    expect(await clearance(claimId)).toBeNull();
  });

  test("every refusal open_pr lists has words on the page for the person, naming none of the tools", () => {
    const codes = tools.open_pr.refusals ?? [];
    expect(codes.length).toBeGreaterThan(0);
    const toolNames = Object.keys(tools);
    for (const code of codes) {
      for (const projectStopped of [false, true]) {
        const words = openPrRefusalText({ code }, { projectStopped });
        expect(words, `no words on /me for ${code}`).toMatch(/\S/);
        for (const name of toolNames) expect(words, `the words for ${code} name ${name}`).not.toContain(name);
      }
    }
    expect(openPrRefusalText({ code: 'claim_released' }, { projectStopped: true })).not.toContain('claim the issue again');
    expect(openPrRefusalText({ code: 'claim_expired' }, { projectStopped: true })).not.toContain('claim the issue again');
  });
});

describe('cleared work, on /me', () => {
  /** The link the page gives to open the PR on GitHub, from its href. */
  function formLink(html: string, issue: string): string | null {
    const label = `aria-label="Open the PR on GitHub for ${issue}"`;
    const anchor = /<a\b[^>]*>/g;
    for (const [tag] of html.matchAll(anchor)) {
      if (!tag.includes(label)) continue;
      return /href="([^"]*)"/.exec(tag)?.[1]?.replaceAll('&amp;', '&') ?? null;
    }
    return null;
  }

  test('Open PR clears the work by open_pr\'s rules, opens nothing on GitHub, and links the form with its title and body from the clearance', async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const { claimId, name } = await pushed(priya, issue);
    const browser = await site('priya');
    const before = await (await browser.fetch('/me')).text();
    const calls = github.calls.length;

    const answer = await back(browser, await browser.post('/me', openPr(claimId)));

    expect(before).toContain(`aria-label="Open PR for ${issue}"`);
    expect(formLink(before, issue)).toBeNull();
    expect(pulls()).toEqual([]);
    expect(github.calls.slice(calls).filter((call) => call.operation === PR_CALL)).toEqual([]);
    const cleared = await clearance(claimId);
    expect(cleared).not.toBeNull();
    expect(shown(answer)).toContain(`The PR for ${issue} is ready to open. Open it on GitHub from your queue.`);
    expect(shown(answer)).not.toContain('/compare/');
    const link = formLink(answer, issue);
    if (link === null) throw new Error('no link to open the PR');
    const form = new URL(link);
    expect(`${form.origin}${form.pathname}`).toBe(`${github.webUrl}/${APP}/compare/main...priya:${name}`);
    expect(Object.fromEntries(form.searchParams)).toEqual({ quick_pull: '1', title: 'Keep the trailing slash in rewrites', body: cleared?.body });
    expect(answer).toContain('Good First Token records the PR once it is open.');
    expect(answer).not.toContain(`aria-label="Open PR for ${issue}"`);
    expect(await stateOf(issue, claimId)).toBe('awaiting_review');
  });

  test('work its submit cleared at once, in automatic mode, shows its link when the page loads, and in /me.md', async () => {
    await project({ tags: ['help wanted'], prMode: 'automatic' });
    const branchIssue = await tagged();
    const priya = await agentOf('priya');
    const { claimId, result } = await pushed(priya, branchIssue);
    const browser = await site('priya');

    const page = await (await browser.fetch('/me')).text();
    const markdown = await (await browser.fetch('/me.md')).text();

    expect(result.structuredContent).toMatchObject({ reviewReason: 'ready_to_open' });
    const link = formLink(page, branchIssue);
    expect(link).not.toBeNull();
    expect(new URL(link ?? '').searchParams.get('body')).toBe((await clearance(claimId))?.body);
    expect(page).toContain("GitHub&#x27;s form opens with the title and description filled in.");
    expect(page).not.toContain(`aria-label="Open PR for ${branchIssue}"`);
    const linked = /\[open the PR on GitHub\]\(([^)]*)\)/.exec(markdown)?.[1];
    expect(linked).toBe(new URL(link ?? '').href);
  });

  test('a description too long for the link leaves the link with the title alone, and the page shows the description to paste', async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed', personWrittenDescription: true });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const { claimId } = await pushed(priya, issue);
    const browser = await site('priya');
    const words = `Rewrites keep the slash.\r\n\r\n${'I read every rewrite rule & its test. '.repeat(300)}`;

    const answer = await back(browser, await browser.post('/me', openPr(claimId, { description: words })));

    const cleared = await clearance(claimId);
    expect(cleared?.body).toContain(words.replaceAll('\r\n', '\n').trim());
    const link = formLink(answer, issue);
    if (link === null) throw new Error('no link to open the PR');
    expect(link.length).toBeLessThanOrEqual(8000);
    expect(Object.fromEntries(new URL(link).searchParams)).toEqual({ quick_pull: '1', title: 'Keep the trailing slash in rewrites' });
    const pasted = /<textarea[^>]*readOnly=""[^>]*>\n?([^<]*)<\/textarea>/.exec(answer)?.[1];
    expect(pasted?.replaceAll('&amp;', '&')).toBe(cleared?.body);
    expect(answer).toContain('PR description to paste');
    expect(answer).toContain('Good First Token records the PR once it is open.');
    const markdown = await (await browser.fetch('/me.md')).text();
    expect(markdown).toContain('The description is too long for the link, so copy it from [this page]');
  });

  test('the PR the donor opened from the link shows as theirs, with no link to open another and no warning of a second PR', async () => {
    await project({ tags: ['help wanted'], prMode: 'automatic' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const { name, result } = await pushed(priya, issue);
    const toOpen = result.structuredContent?.toOpen as { title: string; body: string };
    const browser = await site('priya');
    const made = await github.fetch(
      new Request(`${github.apiUrl}/repos/${APP}/pulls`, {
        method: 'POST',
        headers: { authorization: `Bearer ${github.tokenFor('priya')}`, 'content-type': 'application/json', 'user-agent': 'me-test' },
        body: JSON.stringify({ title: toOpen.title, body: toOpen.body, head: `priya:${name}`, base: 'main' }),
      }),
    );
    const madeText = await made.text();
    const { html_url: url } = JSON.parse(madeText) as { html_url: string };

    const page = await (await browser.fetch('/me')).text();

    expect(page).toContain(`Your PR is open on GitHub: <a href="${url}">${url}</a>. Good First Token`);
    expect(formLink(page, issue)).toBeNull();
    expect(page).not.toContain('A PR is already open on this issue');
    expect(page).not.toContain('It is cleared to open as a PR.');
  });

  test("cleared work GitHub can't be read for says to try again, with no Open PR form and no word that it is cleared", async () => {
    await project({ tags: ['help wanted'], prMode: 'automatic', personWrittenDescription: false });
    const issue = await tagged();
    const priya = await agentOf('priya');
    await pushed(priya, issue);
    const browser = await site('priya');
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.url.startsWith(github.apiUrl)) return Promise.resolve(Response.json({ message: 'Server Error' }, { status: 502 }));
      return github.fetch(request);
    });

    const page = await (await browser.fetch('/me')).text();

    expect(page).toContain('Its PR can&#x27;t open now.');
    expect(page).toContain('GitHub couldn&#x27;t be read for this work just now');
    expect(page).not.toContain(`aria-label="Open PR for ${issue}"`);
    expect(page).not.toContain('It is cleared to open as a PR.');
    expect(formLink(page, issue)).toBeNull();
  });

  test('cleared work in a paused project says why it can\'t open, and not that it is cleared', async () => {
    await project({ tags: ['help wanted'], prMode: 'automatic' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    await pushed(priya, issue);
    await setProjectStatus(env.DB, APP, { status: 'paused', reason: 'Taking a break.', changedBy: maintainer.githubId }, Date.now());

    const page = await (await (await site('priya')).fetch('/me')).text();

    expect(page).toContain('Its PR can&#x27;t open now.');
    expect(page).toContain('paused');
    expect(page).not.toContain('It is cleared to open as a PR.');
    expect(formLink(page, issue)).toBeNull();
  });

  test("Open PR refuses as open_pr does, like a branch that moved since its submit, and clears nothing", async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const { claimId, name, fork } = await pushed(priya, issue);
    github.commitFiles(fork, { 'b.txt': 'b\n' }, 'priya', { branch: name, message: TRAILED });
    const browser = await site('priya');

    const answer = await back(browser, await browser.post('/me', openPr(claimId)));

    expect(shown(answer)).toContain(
      "No PR opened. The claim&#x27;s branch changed or is gone since your agent submitted it, so the work wasn&#x27;t cleared. Ask your agent to push the branch and submit it again, then read the new diff and open the PR.",
    );
    expect(shown(answer)).not.toContain('open_pr');
    expect(await clearance(claimId)).toBeNull();
    expect(formLink(answer, issue)).toBeNull();
    expect(answer).toContain(`aria-label="Open PR for ${issue}"`);
  });
});

describe('the description a project asks the donor to write', () => {
  test("starts empty, never holding the agent's summary", async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed', personWrittenDescription: true });
    const issue = await tagged();
    const priya = await agentOf('priya');
    await submitted(priya, issue);

    const page = await (await (await site('priya')).fetch('/me')).text();

    const field = /<textarea[^>]*name="description"[^>]*>([^<]*)<\/textarea>/.exec(page);
    expect(field).not.toBeNull();
    expect(field?.[1]).toBe('');
    expect(field?.[0]).toContain('required');
    expect(field?.[0]).not.toContain(NOTES.summary);
  });

  test("isn't asked for when the project doesn't ask the donor to write one", async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed' });
    const issue = await tagged();
    const priya = await agentOf('priya');
    await submitted(priya, issue);

    const page = await (await (await site('priya')).fetch('/me')).text();

    expect(page).toContain('Open PR');
    expect(page).not.toContain('name="description"');
  });

  test('sent blank, or with spaces alone, is refused and opens nothing', async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed', personWrittenDescription: true });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claimId = await submitted(priya, issue);
    const browser = await site('priya');

    const left = await back(browser, await browser.post('/me', openPr(claimId)));
    const blank = await back(browser, await browser.post('/me', openPr(claimId, { description: '' })));
    const spaces = await back(browser, await browser.post('/me', openPr(claimId, { description: ' \r\n\t ' })));

    for (const answer of [left, blank, spaces]) {
      expect(shown(answer)).toContain('No PR opened. This project asks you to write the PR description yourself.');
    }
    expect(pulls()).toEqual([]);
    expect(await stateOf(issue, claimId)).toBe('awaiting_review');
  });

  test("written, it clears the PR with the donor's words in place of the agent's summary, as they wrote them", async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed', personWrittenDescription: true });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claimId = await submitted(priya, issue);
    const browser = await site('priya');
    // A browser sends each line break in a form as CR LF.
    const words = 'Rewrites keep the *trailing* slash now.\r\n\r\nI read the diff <b>twice</b>, and ran the tests.';

    await back(browser, await browser.post('/me', openPr(claimId, { description: `  ${words}\r\n` })));

    const body = (await clearance(claimId))?.body;
    const number = issue.slice(issue.indexOf('#') + 1);
    expect(body).toBe(
      `Rewrites keep the *trailing* slash now.\n\nI read the diff <b>twice</b>, and ran the tests.\n\nCloses #${number}\n\nWritten with a coding agent through [Good First Token](https://goodfirsttoken.org).`,
    );
    expect(body).not.toContain(NOTES.summary);
  });

  test("a key or token in the words reaches the PR's body only as [redacted]", async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed', personWrittenDescription: true });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claimId = await submitted(priya, issue);
    const browser = await site('priya');
    // Made up here, in the shape of a GitHub token.
    const token = ['ghp', '_', 'A1b2'.repeat(9)].join('');

    await back(browser, await browser.post('/me', openPr(claimId, { description: `It works with ${token} set.` })));

    const body = (await clearance(claimId))?.body;
    expect(body).toMatch(/^It works with \[redacted\] set\./);
    expect(body).not.toContain(token);
  });

  test('longer than open_pr takes is refused, and opens nothing', async () => {
    await project({ tags: ['help wanted'], prMode: 'reviewed', personWrittenDescription: true });
    const issue = await tagged();
    const priya = await agentOf('priya');
    const claimId = await submitted(priya, issue);
    const browser = await site('priya');

    const answer = await back(browser, await browser.post('/me', openPr(claimId, { description: 'x'.repeat(60_001) })));

    expect(shown(answer)).toContain('No PR opened. description: must be at most 60,000 characters.');
    expect(pulls()).toEqual([]);
  });
});

describe('interests on /me', () => {
  test("save through set_interests' schema, show on the page, and reach start_session", async () => {
    const browser = await site('lena');

    const page = await back(
      browser,
      await browser.post('/me', { action: 'interests', languages: 'rust, typescript', projects: APP, kinds: 'docs, , tests' }),
    );
    const lena = await agentOf('lena');
    const started = await tool(lena, 'start_session', { agent: 'claude-code', budget: { kind: 'issues', count: 1 } });

    const saved = { languages: ['rust', 'typescript'], projects: [APP], kinds: ['docs', 'tests'] };
    expect((await getPerson(env.DB, PEOPLE.lena))?.interests).toEqual(saved);
    expect(started.structuredContent?.interests).toEqual(saved);
    expect(shown(page)).toContain('Saved your interests.');
    expect(page).toContain('value="rust, typescript"');
  });

  test('a list longer than set_interests takes saves nothing, and says why', async () => {
    const browser = await site('lena');
    await browser.post('/me', { action: 'interests', languages: 'rust', projects: '', kinds: '' });
    const many = Array.from({ length: 21 }, (_, i) => `lang${String(i)}`).join(', ');

    const page = await back(browser, await browser.post('/me', { action: 'interests', languages: many, projects: '', kinds: '' }));

    expect(shown(page)).toContain('Nothing saved. languages: must list at most 20.');
    expect((await getPerson(env.DB, PEOPLE.lena))?.interests).toEqual({ languages: ['rust'], projects: [], kinds: [] });
  });

  test('from another site, the form saves nothing', async () => {
    const browser = await site('lena');

    const answer = await browser.post('/me', { action: 'interests', languages: 'rust' }, 'https://elsewhere.example');

    expect(answer.status).toBe(403);
    expect((await getPerson(env.DB, PEOPLE.lena))?.interests).toBeNull();
  });
});

describe("the page's notice", () => {
  test("shows only a notice the page signed for the person reading it", async () => {
    const browser = await site('priya');
    const forPriya = await signNotice(`me-notice:${String(PEOPLE.priya)}`, 'Saved your interests.');
    const forKenji = await signNotice(`me-notice:${String(PEOPLE.kenji)}`, 'Opened PR #1 on the wrong repo.');
    const forAdmin = await signNotice('admin-notice', 'Removed a repo.');
    const at = (notice: string, sig: string) => `/me?${new URLSearchParams({ notice, sig }).toString()}`;

    const signed = await (await browser.fetch(at('Saved your interests.', forPriya))).text();
    const kenjis = await (await browser.fetch(at('Opened PR #1 on the wrong repo.', forKenji))).text();
    const admins = await (await browser.fetch(at('Removed a repo.', forAdmin))).text();
    const forged = await (await browser.fetch(at('Opened PR #9.', 'not-a-signature'))).text();

    expect(shown(signed)).toContain('Saved your interests.');
    expect(shown(kenjis)).toBeNull();
    expect(shown(admins)).toBeNull();
    expect(shown(forged)).toBeNull();
  });
});

describe("the page's server function", () => {
  test('reads nothing for someone signed out', async () => {
    const reads = vi.spyOn(env.DB, 'prepare');

    const { result } = await loadMePage(new Request(`${ORIGIN}/me`), {});

    expect(result).toEqual({ state: 'signed_out' });
    expect(reads).not.toHaveBeenCalled();
    expect(github.calls).toEqual([]);
  });
});
