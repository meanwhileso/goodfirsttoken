import type { GitHubFake } from '@goodfirsttoken/github-fake';
import type { ProjectStatus } from '@goodfirsttoken/core';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  addToDoNotList,
  createProject,
  getProject,
  holdProject,
  listIssues,
  savePerson,
  setProjectStatus,
  statusHistory,
  takeRefresh,
} from '../../src/db';
import { Browser, ORIGIN, signIn, startGitHub } from '../auth/helpers';
import { emptyDatabase } from '../db/helpers';
import { emptyKv } from '../mcp/helpers';
import { freshNumbers, knowServiceToken, SERVICE_LOGIN } from '../sync/helpers';

// Pause, Resume, and read issues now on a project's settings page. The
// people and repos are the GitHub fake's sample data. sample-maintainer is
// an admin of sample-app, and sample-admin is one of Good First Token's.

const repo = 'sample-owner/sample-app';
const path = `/${repo}/settings`;
const MAINTAINER = { githubId: 1009, login: 'sample-maintainer' };
const ADMIN = { githubId: 1010, login: 'sample-admin' };
const MINUTE = 60_000;
const NOV_5 = Date.UTC(2026, 10, 5, 12);
const RESUME = '>resume</button>';
const PAUSE = '>pause</button>';
const READ = '>read issues now</button>';
const vars = env as unknown as Record<string, string>;
const configuredAdmins = vars.ADMIN_GITHUB_IDS ?? '';
let github: GitHubFake;

beforeEach(async () => {
  await emptyDatabase();
  await emptyKv();
  github = startGitHub();
  freshNumbers(github, repo);
  knowServiceToken(github);
  vars.ADMIN_GITHUB_IDS = String(ADMIN.githubId);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  for (const person of [MAINTAINER, ADMIN]) await savePerson(env.DB, person, Date.now());
});

afterEach(() => {
  vars.ADMIN_GITHUB_IDS = configuredAdmins;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function project(status: 'approved' | 'pending' = 'approved', issueRepo: string | null = null) {
  await createProject(
    env.DB,
    { repo, status, source: 'registered', policy: null, settings: { tags: ['help wanted'], issueRepo }, addedBy: MAINTAINER.githubId },
    Date.UTC(2026, 9, 12),
  );
}

const setStatus = (status: ProjectStatus, reason: string | null, changedBy: number | null) =>
  setProjectStatus(env.DB, repo, { status, reason, changedBy }, NOV_5);

async function signedIn(login = MAINTAINER.login): Promise<Browser> {
  const browser = new Browser();
  await signIn(browser, github, login);
  return browser;
}

async function read(browser: Browser, address = path): Promise<string> {
  const response = await browser.fetch(address);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return (await response.text())
    .replaceAll('<!-- -->', '').replaceAll('&#x27;', "'").replaceAll('&quot;', '"').replace(/<\/?time[^>]*>/g, '');
}

/** The notice where the page shows it, since the address that holds it rides in the page's data too. */
function noticeOf(page: string): string | null {
  return /<p class="account__notice" role="status">(.*?) <a [^>]*>dismiss<\/a><\/p>/s.exec(page)?.[1] ?? null;
}

/** Posts one of the panel's forms, and the page it sends the person back to. */
async function send(browser: Browser, fields: Record<string, string>): Promise<{ page: string; address: string }> {
  const response = await browser.post(path, fields);
  expect(response.status).toBe(303);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const to = new URL(response.headers.get('location') ?? '', ORIGIN);
  expect(to.origin + to.pathname).toBe(ORIGIN + path);
  const address = to.pathname + to.search;
  return { page: await read(browser, address), address };
}

const said = async (browser: Browser, fields: Record<string, string>) => noticeOf((await send(browser, fields)).page);
const serviceCalls = () => github.calls.filter((call) => call.login === SERVICE_LOGIN).length;

test('a maintainer pauses an approved project with a reason, and resumes it to approved', async () => {
  await project();
  const browser = await signedIn();
  const before = await read(browser);
  expect(before).toContain(PAUSE);
  expect(before).not.toContain(RESUME);

  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  const paused = await send(browser, { action: 'pause', reason: 'Taking a break.' });
  const day = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  expect(noticeOf(paused.page)).toBe(`Paused ${repo}. Agents get no new claims on it until a maintainer resumes it.`);
  expect(paused.page).toContain(`paused by @sample-maintainer on ${day} · “Taking a break.”`);
  expect(paused.page).toContain(RESUME);
  expect(paused.page).not.toContain(PAUSE);
  expect(paused.page).not.toContain(READ);
  expect(await getProject(env.DB, repo)).toMatchObject({
    status: 'paused', statusReason: 'Taking a break.', statusChangedBy: MAINTAINER.githubId,
  });

  const resumed = await send(browser, { action: 'resume' });
  expect(noticeOf(resumed.page)).toBe(`Resumed ${repo}. Status: approved.`);
  expect(resumed.page).toContain(PAUSE);
  expect(await getProject(env.DB, repo)).toMatchObject({ status: 'approved', statusReason: null });
});

test('a pause with a blank reason saves none, and one with a reason over 500 characters pauses nothing', async () => {
  await project();
  const browser = await signedIn();
  expect(await said(browser, { action: 'pause', reason: 'x'.repeat(501) })).toBe(
    'Nothing changed. The reason must be at most 500 characters.',
  );
  expect((await getProject(env.DB, repo))?.status).toBe('approved');

  const { page } = await send(browser, { action: 'pause', reason: '  ' });
  expect(page).toContain('paused by @sample-maintainer on');
  expect(page).not.toContain('“');
  expect(await getProject(env.DB, repo)).toMatchObject({ status: 'paused', statusReason: null });
});

test("a pause by an admin or by Good First Token shows who paused it and why, and its maintainer can't resume it", async () => {
  await project();
  const browser = await signedIn();
  for (const [by, name, reason] of [
    [ADMIN.githubId, '@sample-admin', 'Checking a report.'],
    [null, 'Good First Token', 'The repo is archived.'],
  ] as const) {
    await setStatus('paused', reason, by);
    const page = await read(browser);
    expect(page).toContain(`paused by ${name} on Nov 5, 2026 · “${reason}”`);
    expect(page).toContain('Only an admin can resume it.');
    expect(page).not.toContain(RESUME);
    expect(await said(browser, { action: 'resume' })).toBe('Nothing changed. Only an admin can resume it.');
    expect(await getProject(env.DB, repo)).toMatchObject({ status: 'paused', statusChangedBy: by });
  }
});

test("a pause made after the page loaded keeps its maker and reason when someone else's pause comes in", async () => {
  await project();
  const browser = await signedIn();
  await setStatus('paused', 'Checking a report.', ADMIN.githubId);
  expect(await said(browser, { action: 'pause', reason: 'Mine.' })).toBe('Nothing changed. The project was already paused.');
  expect(await getProject(env.DB, repo)).toMatchObject({ statusReason: 'Checking a report.', statusChangedBy: ADMIN.githubId });
});

test('a pending or rejected project has no Pause and no read, and a post of either changes nothing', async () => {
  await project('pending');
  const browser = await signedIn();
  for (const status of ['pending', 'rejected'] as const) {
    if (status === 'rejected') await setStatus('rejected', 'Please add notes for agents.', ADMIN.githubId);
    const page = await read(browser);
    for (const button of [PAUSE, RESUME, READ]) expect(page).not.toContain(button);
    expect(await said(browser, { action: 'pause' })).toBe('Nothing changed. Only an approved project can be paused.');
    expect(await said(browser, { action: 'refresh' })).toContain("Only an approved project's tagged issues are read");
    expect((await getProject(env.DB, repo))?.status).toBe(status);
  }
  expect(serviceCalls()).toBe(0);
});

test('resuming needs the repo where the issues live, and pausing does not', async () => {
  const issueRepo = 'sample-owner/sample-harbor';
  await project('approved', issueRepo);
  const browser = await signedIn();
  expect(await said(browser, { action: 'pause' })).toContain(`Paused ${repo}.`);
  expect(await said(browser, { action: 'resume' })).toBe(
    `Nothing changed. This project's issues are in ${issueRepo}. Only an admin or maintainer of that repo can resume the project.`,
  );
  expect((await getProject(env.DB, repo))?.status).toBe('paused');
});

test('a project whose issue repo is archived says why it stays paused', async () => {
  const issueRepo = 'sample-owner/sample-notes';
  await project('approved', issueRepo);
  const browser = await signedIn();
  await send(browser, { action: 'pause' });
  const record = github.state.repos[issueRepo];
  if (record) record.archived = true;
  const notice = await said(browser, { action: 'resume' });
  expect(notice).toContain(`Nothing changed. This project's issues are in ${issueRepo}.`);
  expect(notice).toContain('archived');
  expect((await getProject(env.DB, repo))?.status).toBe('paused');
});

test("a post to the page under another casing of the repo's name still shows its notice", async () => {
  await project();
  const browser = await signedIn();
  const response = await browser.post('/Sample-Owner/Sample-App/settings', { action: 'pause' });
  const to = new URL(response.headers.get('location') ?? '', ORIGIN);
  expect(noticeOf(await read(browser, path + to.search))).toContain(`Paused ${repo}.`);
});

test('read issues now reads the tagged issues, and a second read within 10 minutes reads nothing and says when to try again', async () => {
  await project();
  github.openIssue(repo, { title: 'Keep the hash in rewrites', labels: ['help wanted'], by: MAINTAINER.login });
  const browser = await signedIn();
  expect(await read(browser)).toContain('0 tagged issues ·');
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });

  const first = await send(browser, { action: 'refresh' });
  expect(noticeOf(first.page)).toBe('Read its tagged issues from GitHub just now.');
  expect(first.page).toContain('2 tagged issues ·');

  github.openIssue(repo, { title: 'Another', labels: ['help wanted'], by: MAINTAINER.login });
  const calls = serviceCalls();
  vi.setSystemTime(Date.now() + 4 * MINUTE);
  expect(await said(browser, { action: 'refresh' })).toBe('Issues were read 4 minutes ago. Try again in 6 minutes.');
  vi.setSystemTime(Date.now() + 5.5 * MINUTE);
  expect(await said(browser, { action: 'refresh' })).toBe('Issues were read 9 minutes ago. Try again in 1 minute.');
  expect(serviceCalls()).toBe(calls);
  expect(await listIssues(env.DB, repo)).toHaveLength(2);

  vi.setSystemTime(Date.now() + MINUTE);
  expect((await send(browser, { action: 'refresh' })).page).toContain('3 tagged issues ·');
});

test("a read that stopped early says so on the next one, until the sync has read every issue", async () => {
  await project();
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  const browser = await signedIn();
  github.spendRateLimit(SERVICE_LOGIN, 'core', 2600);
  expect(await said(browser, { action: 'refresh' })).toContain('Read none of its tagged issues from GitHub');
  expect(await said(browser, { action: 'refresh' })).toBe(
    "The last read started under a minute ago and hasn't read every issue. Try again in 10 minutes.",
  );

  // The sync finishes the read 6 minutes on.
  vi.setSystemTime(Date.now() + 6 * MINUTE);
  await env.DB.prepare('UPDATE issue_syncs SET read_at = ? WHERE project = ?').bind(Date.now(), repo).run();
  vi.setSystemTime(Date.now() + 2 * MINUTE);
  expect(await said(browser, { action: 'refresh' })).toBe('Issues were read 2 minutes ago. Try again in 2 minutes.');
});

test("someone else's read that starts while GitHub is asked for the role still names a wait of 10 minutes", async () => {
  await project();
  const browser = await signedIn();
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  let started = false;
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    if (!started) {
      started = true;
      vi.setSystemTime(Date.now() + 300);
      expect(await takeRefresh(env.DB, repo, Date.now(), 10 * MINUTE, Date.now() + MINUTE)).toBe('taken');
    }
    return github.fetch(...args);
  });
  expect(await said(browser, { action: 'refresh' })).toContain('Try again in 10 minutes.');
  expect(started).toBe(true);
});

test('while the sync reads the project, read issues now reads nothing and says so', async () => {
  await project();
  const browser = await signedIn();
  await holdProject(env.DB, repo, Date.now(), Date.now() + MINUTE);
  expect(await said(browser, { action: 'refresh' })).toBe('The sync is reading this project now. Try again in a minute.');
  expect(serviceCalls()).toBe(0);
});

test('a read that finds the repo archived pauses the project, and the page says so', async () => {
  await project();
  const browser = await signedIn();
  const record = github.state.repos[repo];
  if (record) record.archived = true;
  const { page } = await send(browser, { action: 'refresh' });
  expect(noticeOf(page)).toContain('so Good First Token paused it.');
  expect(page).toContain('paused by Good First Token on');
  expect(page).toContain('Only an admin can resume it.');
});

test('a project whose repo or issue repo is on the do-not-list has no read issues now', async () => {
  const issueRepo = 'sample-owner/sample-notes';
  await project('approved', issueRepo);
  const browser = await signedIn();
  expect(await read(browser)).toContain(READ);
  await addToDoNotList(env.DB, { repo: issueRepo, reason: 'Its maintainers asked.', addedBy: ADMIN.githubId }, Date.now());
  const page = await read(browser);
  expect(page).not.toContain(READ);
  expect(page).toContain(PAUSE);
});

test('a form posted from another origin, or with none, is refused with 403 before any call to GitHub', async () => {
  await project();
  const browser = await signedIn();
  github.calls.length = 0;
  for (const action of ['pause', 'resume', 'refresh']) {
    for (const origin of ['https://elsewhere.test', null]) {
      expect((await browser.post(path, { action }, origin)).status).toBe(403);
    }
  }
  expect(github.calls).toEqual([]);
  expect((await getProject(env.DB, repo))?.status).toBe('approved');
});

test('someone who is not a maintainer, or is signed out, changes nothing and learns nothing', async () => {
  await project();
  await setStatus('paused', 'Private words.', MAINTAINER.githubId);
  for (const [browser, words] of [
    [await signedIn('priya'), "GitHub doesn't show you as an admin or maintainer"],
    [new Browser(), `Sign in with GitHub to manage ${repo}.`],
  ] as const) {
    for (const action of ['pause', 'resume', 'refresh', 'other']) {
      const { page } = await send(browser, { action });
      expect(page).toContain(words);
      expect(page).not.toContain('Private words.');
      expect(page).not.toContain('sample-maintainer');
    }
  }
  expect((await statusHistory(env.DB, repo))[0]).toMatchObject({ status: 'paused', changedBy: MAINTAINER.githubId });
  expect(serviceCalls()).toBe(0);
});

test('a notice shows only to the person it was signed for, on the project it was signed for', async () => {
  await project();
  const browser = await signedIn();
  const { address } = await send(browser, { action: 'pause' });
  expect(noticeOf(await read(browser, address))).toContain('Paused');
  const record = github.state.repos[repo];
  if (record) record.collaborators.kenji = 'admin';
  expect(noticeOf(await read(await signedIn('kenji'), address))).toBeNull();
  expect(noticeOf(await read(browser, address.replace('Paused', 'Deleted')))).toBeNull();
  expect(noticeOf(await read(browser, address.replace(repo, 'sample-owner/sample-notes')))).toBeNull();
});

test('when GitHub stops answering, a pause that was stored still says so, and one that was not says nothing changed', async () => {
  await project();
  const browser = await signedIn();
  const answers = globalThis.fetch;
  const down = () => Promise.resolve(Response.json({ message: 'Sample upstream error' }, { status: 503 }));
  vi.stubGlobal('fetch', down);
  expect(await said(browser, { action: 'pause' })).toBe("Nothing changed. GitHub didn't answer. Try again in a minute.");
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) =>
    (await getProject(env.DB, repo))?.status === 'paused' ? down() : answers(...args));
  expect(await said(browser, { action: 'pause' })).toContain(`Paused ${repo}.`);
});
