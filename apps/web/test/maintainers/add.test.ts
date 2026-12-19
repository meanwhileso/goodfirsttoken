import type { GitHubFake } from '@goodfirsttoken/github-fake';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { getProject } from '../../src/db';
import { startAnthropic } from '../anthropic';
import { Browser, signIn, startGitHub, storedToken } from '../auth/helpers';
import { emptyDatabase } from '../db/helpers';
import { connectAgent, emptyKv } from '../mcp/helpers';

const repo = 'sample-owner/sample-app';
const path = '/maintainers/add';
const fields = {
  repo, tags: 'help wanted', prMode: 'reviewed', whoCanClaim: 'anyone',
  trailer: 'Assisted-by', claimsPerIssue: '3', openPrsPerDonor: '2',
};
let github: GitHubFake;

beforeEach(async () => {
  await emptyDatabase();
  await emptyKv();
  github = startGitHub();
  startAnthropic(github);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('signed out, the page reads nothing from GitHub and comes back to the repo after sign-in', async () => {
  const page = await new Browser().fetch(`${path}?repo=${encodeURIComponent(repo)}`);
  expect(page.status).toBe(200);
  expect(page.headers.get('cache-control')).toBe('no-store');
  expect(page.headers.getSetCookie()).toEqual([]);
  expect(await page.text()).toContain(`name="next" value="${path}?repo=${repo}"`);
  expect(github.calls).toEqual([]);
});

test('another origin and a missing Origin both stop a registration before any call to GitHub', async () => {
  const browser = new Browser();
  await signIn(browser, github, 'sample-maintainer');
  github.calls.length = 0;
  for (const origin of ['https://elsewhere.test', null]) {
    const response = await browser.post(path, fields, origin);
    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('no-store');
  }
  expect(github.calls).toEqual([]);
  expect(await getProject(env.DB, repo)).toBeNull();
});

test('the form and register_project refuse the same field in the same words before checking GitHub', async () => {
  const agent = await connectAgent(github, 'sample-maintainer');
  const browser = new Browser();
  await signIn(browser, github, 'sample-maintainer');
  github.calls.length = 0;
  const result = await agent.client.callTool({
    name: 'register_project',
    arguments: { repo, settings: { tags: [fields.tags], claimsPerIssue: 11 } },
  });
  expect(result.isError).toBe(true);
  const message = 'must be a whole number from 1 to 10';
  const refusal = (result.content as { text: string }[]).map((part) => part.text).join('\n');
  expect(refusal).toContain('claimsPerIssue');
  expect(refusal).toContain(message);

  const response = await browser.post(path, { ...fields, claimsPerIssue: '11' });
  expect(response.status, response.headers.get('location') ?? '').toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const html = await response.text();
  expect(html).toContain(`id="claimsPerIssue-error">${message}`);
  expect(github.calls).toEqual([]);
  expect(await getProject(env.DB, repo)).toBeNull();
});

test('the proposal, permission checks and label creation use the site token and save every setting', async () => {
  const browser = new Browser();
  await signIn(browser, github, 'sample-maintainer');
  const token = await storedToken();
  expect(token !== null).toBe(true);
  github.calls.length = 0;
  const proposal = await browser.fetch(`${path}?repo=${encodeURIComponent(repo)}`);
  expect(proposal.headers.get('cache-control')).toBe('no-store');
  expect((await proposal.text()).replaceAll('<!-- -->', '')).toContain(`Register ${repo}`);
  expect(await getProject(env.DB, repo)).toBeNull();
  expect(github.calls.some((call) => call.operation.startsWith('query'))).toBe(true);
  const issueRepo = 'sample-owner/sample-tools';
  const saved = await browser.post(path, {
    repo, tags: 'goodfirsttoken', otherTags: 'bug, help wanted', excludedTags: 'private, assigned', issueRepo,
    prMode: 'automatic', trailer: 'Generated-by', prBody: 'I used an agent.', personWrittenDescription: 'on',
    claUrl: 'https://cla.example/', whoCanClaim: 'vouched', claimsPerIssue: '4', openPrsPerDonor: '1',
    agentNotes: 'Run tests.\r\nUse Node 24.',
  });
  expect(saved.headers.get('cache-control')).toBe('no-store');
  expect(await saved.text()).toContain(`added the goodfirsttoken label to ${issueRepo}`);
  expect(github.calls.some((call) => call.operation === 'POST /repos/{owner}/{repo}/labels')).toBe(true);
  expect(github.calls.every((call) => call.token === token)).toBe(true);
  expect(await getProject(env.DB, repo)).toMatchObject({
    source: 'registered', status: 'pending', addedBy: 1009,
    settings: {
      tags: ['goodfirsttoken', 'bug', 'help wanted'], excludedTags: ['private', 'assigned'], issueRepo,
      prMode: 'automatic', disclosure: { trailer: 'Generated-by', prBody: 'I used an agent.' },
      personWrittenDescription: true, claUrl: 'https://cla.example/', whoCanClaim: 'vouched',
      claimsPerIssue: 4, openPrsPerDonor: 1, agentNotes: 'Run tests.\nUse Node 24.',
    },
  });
});

test('a maintainer who lost access after the proposal cannot save', async () => {
  const browser = new Browser();
  await signIn(browser, github, 'sample-maintainer');
  const proposal = await browser.fetch(`${path}?repo=${encodeURIComponent(repo)}`);
  expect(await proposal.text()).toContain('name="claimsPerIssue"');
  const project = github.state.repos[repo];
  if (!project) throw new Error('Missing sample repo');
  delete project.collaborators['sample-maintainer'];
  const response = await browser.post(path, fields);
  expect(await response.text()).toContain('Ask someone who is to add it.');
  expect(await getProject(env.DB, repo)).toBeNull();
});

test('a failed GraphQL read shows the retry advice without exposing the upstream error', async () => {
  const browser = new Browser();
  await signIn(browser, github, 'sample-maintainer');
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (new URL(url).pathname === '/graphql') {
      return Promise.resolve(Response.json({ errors: [{ message: 'Sample upstream error' }] }));
    }
    return github.fetch(input, init);
  });
  const response = await browser.fetch(`${path}?repo=${encodeURIComponent(repo)}`);
  const html = await response.text();
  expect(response.status).toBe(200);
  expect(html).toContain('Try again in a minute.');
  expect(html).not.toContain('Sample upstream error');
  expect(await getProject(env.DB, repo)).toBeNull();
});

test('an invalid trailer and a repeated tag keep their own field errors and the unchecked choices', async () => {
  const browser = new Browser();
  await signIn(browser, github, 'sample-maintainer');
  const response = await browser.post(path, { ...fields, choice: 'goodfirsttoken', otherTags: 'Help wanted', trailer: 'Not valid!' });
  const html = await response.text();
  expect(html).toContain('aria-describedby="disclosure.trailer-error"');
  expect(html).toContain('must be a trailer name like Assisted-by');
  expect(html).toContain('value="Not valid!"');
  expect(html).toContain('aria-describedby="tags-error"');
  expect(html).toContain('lists &quot;Help wanted&quot; twice');
  expect(html).toMatch(/<input type="checkbox"[^>]*name="tags" value="goodfirsttoken"/);
  expect(await getProject(env.DB, repo)).toBeNull();
});
