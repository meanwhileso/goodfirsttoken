import type { GitHubFake } from '@goodfirsttoken/github-fake';
import type { ProjectStatus } from '@goodfirsttoken/core';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  addToDoNotList,
  askRemoval,
  closeRemoval,
  createProject,
  getProject,
  getWaitingRemoval,
  savePerson,
  setDelisted,
  setProjectStatus,
} from '../../src/db';
import { Browser, ORIGIN, signIn, startGitHub } from '../auth/helpers';
import { emptyDatabase } from '../db/helpers';
import { connectAgent, emptyKv } from '../mcp/helpers';

// Asking to be removed on a project's settings page. The people and repos
// are the GitHub fake's sample data. sample-maintainer is an admin of
// sample-app, and the tests that need a second maintainer make priya one.

const repo = 'sample-owner/sample-app';
const path = `/${repo}/settings`;
const MAINTAINER = { githubId: 1009, login: 'sample-maintainer' };
const PRIYA = { githubId: 1001, login: 'priya' };
const NOV_5 = Date.UTC(2026, 10, 5, 12);
const ASK = '>Ask to be removed</button>';
const WITHDRAW = '>withdraw</button>';
const PAUSE_NOW = '>pause it now</button>';
let github: GitHubFake;

beforeEach(async () => {
  await emptyDatabase();
  await emptyKv();
  github = startGitHub();
  await savePerson(env.DB, MAINTAINER, Date.now());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function project() {
  await createProject(
    env.DB,
    { repo, status: 'approved', source: 'registered', policy: null, settings: { tags: ['help wanted'] }, addedBy: MAINTAINER.githubId },
    Date.UTC(2026, 9, 12),
  );
}

async function signedIn(login = MAINTAINER.login): Promise<Browser> {
  const browser = new Browser();
  await signIn(browser, github, login);
  return browser;
}

const plain = (html: string) =>
  html.replaceAll('<!-- -->', '').replaceAll('&#x27;', "'").replaceAll('&quot;', '"').replace(/<\/?time[^>]*>/g, '');

async function read(browser: Browser, address = path): Promise<string> {
  const response = await browser.fetch(address);
  expect(response.status).toBe(200);
  return plain(await response.text());
}

/** Posts a form that sends the person back, and what the page then says it did. */
async function said(browser: Browser, fields: Record<string, string>): Promise<string | undefined> {
  const response = await browser.post(path, fields);
  expect(response.status).toBe(303);
  const to = new URL(response.headers.get('location') ?? '', ORIGIN);
  const page = await read(browser, to.pathname + to.search);
  return /<p class="account__notice" role="status">(.*?) <a [^>]*>dismiss<\/a><\/p>/s.exec(page)?.[1];
}

/** Makes priya a maintainer of the repo too. */
function secondMaintainer() {
  const record = github.state.repos[repo];
  if (!record) throw new Error('The sample data changed.');
  record.collaborators.priya = 'maintain';
}

test('the page and request_removal fold the same reason the same way', async () => {
  await project();
  const reason = '  We review\r\n every\u00a0\u00a0pull\u200b request \u202eby hand\tnow.  ';
  const browser = await signedIn();
  expect(await said(browser, { action: 'ask_removal', reason })).toBe(
    `Asked Good First Token's admins to remove ${repo}. The request waits for an admin.`,
  );
  const fromPage = (await getWaitingRemoval(env.DB, repo))?.reason;
  await closeRemoval(env.DB, repo, { status: 'withdrawn', by: MAINTAINER.githubId }, Date.now());

  const agent = await connectAgent(github, MAINTAINER.login);
  await agent.client.callTool({ name: 'request_removal', arguments: { repo, reason } });
  const fromTool = (await getWaitingRemoval(env.DB, repo))?.reason;
  expect(fromPage).toBe('We review every pull request by hand now.');
  expect(fromTool).toBe(fromPage);
});

test('a reason that is empty or too long asks for nothing, says why under the field, and keeps the text', async () => {
  await project();
  const browser = await signedIn();
  for (const [reason, problem] of [
    ['x'.repeat(501), 'The reason must be at most 500 characters.'],
    ['x'.repeat(2001), 'The reason must be at most 2,000 characters before its spaces and line breaks fold.'],
    ['   ', 'The reason must not be empty.'],
  ] as const) {
    const response = await browser.post(path, { action: 'ask_removal', reason });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const page = plain(await response.text());
    expect(page).toContain(`<p class="account__error" role="alert">Nothing changed. ${problem}</p>`);
    expect(page).toContain(`id="removal-reason-error">${problem}</p>`);
    expect(/<input[^>]*id="removal-reason"[^>]*>/.exec(page)?.[0]).toContain(`value="${reason}"`);
  }
  // 600 characters with their spaces, and 301 once those fold.
  expect(await said(browser, { action: 'ask_removal', reason: `${'x '.repeat(100)}${' '.repeat(300)}${'x'.repeat(100)}` })).toContain('Asked');
});

test('while a request waits, the page shows who asked and when, and any maintainer withdraws it', async () => {
  await project();
  await askRemoval(env.DB, { repo, reason: 'By hand now.', requestedBy: MAINTAINER.githubId }, NOV_5);
  secondMaintainer();
  const other = await signedIn('priya');
  const page = await read(other);
  expect(page).toContain('@sample-maintainer asked to remove it on Nov 5. It waits for an admin.');
  expect(page).toContain(WITHDRAW);
  expect(page).not.toContain(ASK);
  // Only admins read the reason.
  expect(page).not.toContain('By hand now.');

  expect(await said(other, { action: 'ask_removal', reason: 'Mine.' })).toBe(
    'Nothing changed. @sample-maintainer asked to remove it on Nov 5, and that request still waits.',
  );
  expect((await getWaitingRemoval(env.DB, repo))?.reason).toBe('By hand now.');
  expect(await said(other, { action: 'withdraw_removal' })).toBe(
    `Withdrew the request @sample-maintainer made on Nov 5 to remove ${repo}.`,
  );
  expect(await getWaitingRemoval(env.DB, repo)).toBeNull();
  expect(await said(other, { action: 'withdraw_removal' })).toBe(`Nothing changed. No request to remove ${repo} waits.`);
});

test('someone whose request another maintainer withdrew sees who did and when, until they ask again', async () => {
  await project();
  secondMaintainer();
  const other = await signedIn('priya');
  await askRemoval(env.DB, { repo, reason: 'By hand now.', requestedBy: MAINTAINER.githubId }, NOV_5);
  await closeRemoval(env.DB, repo, { status: 'withdrawn', by: PRIYA.githubId }, NOV_5 + 86_400_000);

  const browser = await signedIn();
  const page = await read(browser);
  expect(page).toContain('@priya withdrew your request on Nov 6.');
  expect(page).toContain(ASK);
  expect(await read(other)).not.toContain('withdrew your request');
  await said(browser, { action: 'ask_removal', reason: 'Asking again.' });
  expect(await read(browser)).not.toContain('withdrew your request');
});

test('while a request waits, an approved project can be paused from the section, and no other has the offer', async () => {
  await project();
  await askRemoval(env.DB, { repo, reason: 'By hand now.', requestedBy: MAINTAINER.githubId }, NOV_5);
  const browser = await signedIn();
  expect(await read(browser)).toContain(PAUSE_NOW);
  expect(await said(browser, { action: 'pause' })).toContain(`Paused ${repo}.`);
  const paused = await read(browser);
  expect(paused).toContain('asked to remove it on Nov 5');
  expect(paused).not.toContain(PAUSE_NOW);
  expect(paused).not.toContain('Agents can still claim');
  expect((await getProject(env.DB, repo))?.status).toBe('paused');
});

test("a request on an approved project the sync delisted doesn't say agents can claim its issues", async () => {
  await project();
  await askRemoval(env.DB, { repo, reason: 'By hand now.', requestedBy: MAINTAINER.githubId }, NOV_5);
  const browser = await signedIn();
  expect(await read(browser)).toContain('Agents can still claim its issues until then.');
  await setDelisted(env.DB, repo, `${repo} is archived on GitHub.`, Date.now());
  const page = await read(browser);
  expect(page).toContain('asked to remove it on Nov 5');
  expect(page).toContain(PAUSE_NOW);
  expect(page).not.toContain('Agents can still claim');
});

test('a refused reason keeps its text when GitHub stops answering, and says nothing changed when a request waits by then', async () => {
  await project();
  const browser = await signedIn();
  const reason = 'x'.repeat(501);
  const post = async () => plain(await (await browser.post(path, { action: 'ask_removal', reason })).text());
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status: 502 })));
  const unread = await post();
  expect(unread).toContain('Nothing changed. GitHub');
  expect(unread).toContain(`value="${reason}"`);

  vi.stubGlobal('fetch', github.fetch);
  await askRemoval(env.DB, { repo, reason: 'By hand now.', requestedBy: MAINTAINER.githubId }, NOV_5);
  const late = await post();
  expect(late).toContain('Nothing changed. The reason must be at most 500 characters.');
  expect(late).toContain('asked to remove it on Nov 5');
});

test('a repo removed before has nothing to ask for, and one whose registration waits does', async () => {
  await project();
  const setStatus = (status: ProjectStatus, reason: string | null) =>
    setProjectStatus(env.DB, repo, { status, reason, changedBy: MAINTAINER.githubId }, NOV_5);
  await setStatus('rejected', "Removed at its maintainers' request.");
  await addToDoNotList(env.DB, { repo, reason: 'Its maintainers asked.', addedBy: MAINTAINER.githubId }, Date.now());
  const browser = await signedIn();
  const page = await read(browser);
  expect(page).toContain('This repo is on the do-not-list.');
  expect(page).not.toContain(ASK);
  expect(await said(browser, { action: 'ask_removal', reason: 'Again.' })).toBe(
    `Nothing changed. ${repo} is on the do-not-list already.`,
  );
  expect(await getWaitingRemoval(env.DB, repo)).toBeNull();

  await setStatus('pending', null);
  expect(await read(browser)).toContain(ASK);
  expect(await said(browser, { action: 'ask_removal', reason: 'Again.' })).toContain('Asked');
});

test('a post from another origin is refused with 403, and one from someone who maintains nothing changes nothing', async () => {
  await project();
  await askRemoval(env.DB, { repo, reason: 'By hand now.', requestedBy: MAINTAINER.githubId }, NOV_5);
  const browser = await signedIn();
  const outsider = await signedIn('priya');
  const posts: Record<string, string>[] = [{ action: 'ask_removal', reason: 'Not mine.' }, { action: 'withdraw_removal' }];
  for (const fields of posts) {
    for (const origin of ['https://elsewhere.test', null]) {
      expect((await browser.post(path, fields, origin)).status).toBe(403);
    }
    expect(await said(outsider, fields)).toBe('Nothing changed.');
    expect(await read(outsider)).not.toContain('asked to remove it');
  }
  // A refused reason shows them no more than the page does.
  const refused = plain(await (await outsider.post(path, { action: 'ask_removal', reason: '' })).text());
  expect(refused).toContain("GitHub doesn't show you as an admin or maintainer");
  expect(refused).not.toContain('remove from');
  expect(await getWaitingRemoval(env.DB, repo)).toMatchObject({ reason: 'By hand now.', status: 'waiting' });
});
