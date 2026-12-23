import type { GitHubFake } from '@goodfirsttoken/github-fake';
import type { ProjectSettingsInput } from '@goodfirsttoken/core';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createProject, getProject, getSettingsSave, savePerson, setDelisted, setProjectStatus } from '../../src/db';
import { Browser, signIn, startGitHub, storedToken } from '../auth/helpers';
import { emptyDatabase } from '../db/helpers';
import { emptyKv } from '../mcp/helpers';

// A project's settings page. The people and repos are the GitHub fake's
// sample data: sample-maintainer is an admin of the sample-owner repos.

const repo = 'sample-owner/sample-app';
const path = `/${repo}/settings`;
const MAINTAINER = { githubId: 1009, login: 'sample-maintainer' };
const ADMIN = { githubId: 1010, login: 'sample-admin' };
const REASON = 'Please add notes for agents.';
// What a browser posts for a project whose settings are the defaults.
const fields = {
  choice: 'help wanted', tags: 'help wanted', otherTags: '', excludedTags: '', issueRepo: '', prMode: 'reviewed',
  trailer: 'Assisted-by', prBody: 'Written with a coding agent through Good First Token.', claUrl: '',
  whoCanClaim: 'anyone', claimsPerIssue: '3', openPrsPerDonor: '2', agentNotes: '',
};
let github: GitHubFake;

beforeEach(async () => {
  await emptyDatabase();
  await emptyKv();
  github = startGitHub();
  for (const person of [MAINTAINER, ADMIN]) await savePerson(env.DB, person, Date.now());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function project(
  status: 'approved' | 'pending' = 'approved',
  settings: ProjectSettingsInput = { tags: ['help wanted'] },
  source: 'registered' | 'policy' = 'registered',
) {
  const policy = source === 'policy'
    ? { quote: 'Agents are welcome.', url: `https://github.com/${repo}/blob/main/CONTRIBUTING.md`, tier: 'invites_agents' as const }
    : null;
  const addedBy = source === 'policy' ? ADMIN.githubId : MAINTAINER.githubId;
  await createProject(env.DB, { repo, status, source, policy, settings, addedBy }, Date.UTC(2026, 9, 12));
}

async function signedIn(login = MAINTAINER.login): Promise<Browser> {
  const browser = new Browser();
  await signIn(browser, github, login);
  return browser;
}

async function html(answer: Promise<Response>): Promise<string> {
  const response = await answer;
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return (await response.text()).replaceAll('<!-- -->', '').replaceAll('&#x27;', "'").replaceAll('&quot;', '"');
}

/** The settings the page's form carries from its load. */
function loaded(page: string): string {
  const value = /name="loaded" value="(\{.*?\})"/.exec(page)?.[1];
  if (value === undefined) throw new Error('The page has no form.');
  return value;
}

test('signed out, the page reads nothing and offers sign-in that comes back to it', async () => {
  await project('pending');
  const page = await html(new Browser().fetch(path));
  expect(page).toContain(`Sign in with GitHub to manage ${repo}.`);
  expect(page).toContain(`name="next" value="${path}"`);
  expect(page).not.toContain('Waiting for review.');
  expect(github.calls).toEqual([]);
});

test('someone who is not a maintainer gets one line and nothing about a pending project, on a load and on a post', async () => {
  await project('pending', { tags: ['help wanted'], agentNotes: 'Private until approved.' });
  const browser = await signedIn('priya');
  const missing = await html(browser.fetch('/sample-owner/sample-tools/settings'));
  for (const page of [
    await html(browser.fetch(path)),
    await html(browser.post(path, { ...fields, claimsPerIssue: '9', loaded: '{"tags":["help wanted"]}' })),
  ]) {
    expect(page).toContain(`GitHub doesn't show you as an admin or maintainer of ${repo}.`);
    for (const secret of ['pending', 'Waiting for review', 'Private until approved', 'sample-maintainer', 'name="loaded"']) {
      expect(page).not.toContain(secret);
    }
  }
  // A repo that isn't a project says the same, so the line tells them nothing.
  expect(missing).toContain("GitHub doesn't show you as an admin or maintainer of sample-owner/sample-tools.");
  expect((await getProject(env.DB, repo))?.settings.claimsPerIssue).toBe(3);
});

test('two saves of different settings from pages loaded at the same time both keep their change', async () => {
  await project();
  const [one, two] = [await signedIn(), await signedIn()];
  const [first, second] = [loaded(await html(one.fetch(path))), loaded(await html(two.fetch(path)))];
  expect(await html(one.post(path, { ...fields, claimsPerIssue: '5', loaded: first }))).toContain('Saved.');
  // The second page still shows 3 claims per issue.
  expect(await html(two.post(path, { ...fields, agentNotes: 'Run the tests.', loaded: second }))).toContain('Saved.');
  const saved = await getProject(env.DB, repo);
  expect(saved?.settings).toMatchObject({ claimsPerIssue: 5, agentNotes: 'Run the tests.' });
  expect(await getSettingsSave(env.DB, repo, 3)).toMatchObject({ changedBy: MAINTAINER.githubId });
});

test('a save after a refused one keeps what someone else saved meanwhile', async () => {
  await project();
  const browser = await signedIn();
  const first = loaded(await html(browser.fetch(path)));
  // Someone else saves meanwhile.
  await html((await signedIn()).post(path, { ...fields, openPrsPerDonor: '7', loaded: first }));
  const refused = await html(browser.post(path, { ...fields, claimsPerIssue: '11', loaded: first }));
  expect(refused).toContain('id="claimsPerIssue-error">must be a whole number from 1 to 10');
  expect(refused).toMatch(/name="claimsPerIssue"[^>]*value="11"/);
  expect(refused).toMatch(/name="openPrsPerDonor"[^>]*value="7"/);
  await html(browser.post(path, { ...fields, claimsPerIssue: '4', openPrsPerDonor: '7', loaded: loaded(refused) }));
  expect((await getProject(env.DB, repo))?.settings).toMatchObject({ claimsPerIssue: 4, openPrsPerDonor: 7 });
});

test('a form sent back as it loaded saves nothing, whatever line breaks the settings hold', async () => {
  await project('approved', {
    tags: ['help wanted', 'ready, set'], excludedTags: ['private', 'assigned'], agentNotes: 'Run tests.\r\nUse Node 24.\rThanks.',
  });
  const browser = await signedIn();
  const page = loaded(await html(browser.fetch(path)));
  await html((await signedIn()).post(path, { ...fields, tags: 'ready, set', agentNotes: 'New notes.', excludedTags: 'later', loaded: page }));
  const form = new URLSearchParams({
    ...fields, excludedTags: 'private,  assigned', agentNotes: 'Run tests.\r\nUse Node 24.\r\nThanks.', loaded: page,
  });
  form.append('tags', 'ready, set');
  const answer = await html(browser.fetch(path, {
    method: 'POST', headers: { origin: 'https://primary.example', 'content-type': 'application/x-www-form-urlencoded' }, body: form,
  }));
  expect(answer).toContain('No settings changed.');
  expect((await getProject(env.DB, repo))?.settings).toMatchObject({
    tags: ['ready, set'], excludedTags: ['later'], agentNotes: 'New notes.',
  });
});

test('a post without the settings the page loaded saves nothing and shows the form again', async () => {
  await project();
  const browser = await signedIn();
  for (const sent of [{}, { loaded: 'not JSON' }, { loaded: '{"tags":[]}' }] as Record<string, string>[]) {
    const page = await html(browser.post(path, { ...fields, claimsPerIssue: '9', ...sent }));
    expect(page).toContain('Nothing was saved.');
    expect(page).toMatch(/name="claimsPerIssue"[^>]*value="3"/);
  }
  expect((await getProject(env.DB, repo))?.settingsVersion).toBe(1);
});

test('another origin and a missing Origin are refused with 403 before any call to GitHub', async () => {
  await project();
  const browser = await signedIn();
  const page = loaded(await html(browser.fetch(path)));
  github.calls.length = 0;
  for (const origin of ['https://elsewhere.test', null]) {
    const response = await browser.post(path, { ...fields, claimsPerIssue: '9', loaded: page }, origin);
    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('no-store');
  }
  expect(github.calls).toEqual([]);
  expect((await getProject(env.DB, repo))?.settings.claimsPerIssue).toBe(3);
});

test('a maintainer who lost access after the page loaded cannot save', async () => {
  await project();
  const browser = await signedIn();
  const page = loaded(await html(browser.fetch(path)));
  const record = github.state.repos[repo];
  if (!record) throw new Error('Missing sample repo');
  delete record.collaborators['sample-maintainer'];
  const answer = await html(browser.post(path, { ...fields, claimsPerIssue: '9', loaded: page }));
  expect(answer).toContain("GitHub doesn't show you as an admin or maintainer");
  expect(answer).not.toContain('name="loaded"');
  expect((await getProject(env.DB, repo))?.settings.claimsPerIssue).toBe(3);
});

test('the status panel shows who registered the project and when, the counts, and the sync, read with the site token', async () => {
  await project();
  const browser = await signedIn();
  const token = await storedToken();
  github.calls.length = 0;
  const page = await html(browser.fetch(path));
  expect(page).toContain('approved · registered by @sample-maintainer · added <time dateTime="2026-10-12T00:00:00.000Z">Oct 12, 2026</time>');
  expect(page).toContain('0 tagged issues · 0 claims holding a slot · 0 open PRs · 0 merged');
  expect(page).toContain("The sync hasn't read every tagged issue yet.");
  expect(github.calls.length).toBeGreaterThan(0);
  expect(github.calls.every((call) => call.token === token)).toBe(true);
});

test('a listing made from a policy shows its settings to read, names no admin, and a post changes nothing', async () => {
  await project('approved', { tags: ['help wanted'], agentNotes: 'Run the tests.' }, 'policy');
  const browser = await signedIn();
  for (const [posted, page] of [
    [false, await html(browser.fetch(path))],
    [true, await html(browser.post(path, { ...fields, claimsPerIssue: '9', loaded: '{"tags":["help wanted"]}' }))],
  ] as const) {
    expect(page).toContain('An admin listed this repo from its AI policy.');
    expect(page).toContain(`href="/maintainers/add?repo=${repo}"`);
    expect(page).toContain('Run the tests.');
    expect(page).not.toContain('Save changes');
    expect(page).not.toContain('sample-admin');
    expect(page.includes('Nothing was saved.')).toBe(posted);
  }
  expect((await getProject(env.DB, repo))?.settings.claimsPerIssue).toBe(3);
});

test('a rejected project shows the reason and how to register again, with no form', async () => {
  await project('pending');
  await setProjectStatus(env.DB, repo, { status: 'rejected', reason: REASON, changedBy: ADMIN.githubId }, Date.now());
  const page = await html((await signedIn()).fetch(path));
  expect(page).toContain(`Reason: ${REASON}`);
  expect(page).toContain(`<a href="/maintainers/add?repo=${repo}">Register it again</a>`);
  expect(page).not.toContain('Save changes');
});

test('a delisted project says why, and a save there points to no project page', async () => {
  await project();
  await setDelisted(env.DB, repo, `${repo} is archived on GitHub.`, Date.now());
  const browser = await signedIn();
  const page = await html(browser.fetch(path));
  expect(page).toContain(`${repo} is archived on GitHub.`);
  expect(page).toContain('The project has no page');
  expect(page).not.toContain('tagged issues ·');
  const saved = await html(browser.post(path, { ...fields, claimsPerIssue: '5', loaded: loaded(page) }));
  expect(saved).toContain('Saved.');
  expect(saved).not.toContain('Your project page shows the change');
});

test('when GitHub stops answering during a save, the page keeps what the person typed', async () => {
  await project();
  const browser = await signedIn();
  const page = loaded(await html(browser.fetch(path)));
  for (const [status, words] of [[503, 'Try again in a minute.'], [401, 'Sign out and in again.']] as const) {
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ message: 'Sample upstream error' }, { status })));
    const answer = await html(browser.post(path, { ...fields, agentNotes: 'Long notes.', loaded: page }));
    expect(answer).toContain(words);
    expect(answer).toContain('Long notes.</textarea>');
    expect(answer).not.toContain('Sample upstream error');
    expect(await html(browser.fetch(path))).toContain(words);
  }
  expect((await getProject(env.DB, repo))?.settings.agentNotes).toBe('');
});

test('a label with a comma in it stays one label when the person adds another', async () => {
  await project('approved', { tags: ['help wanted'], excludedTags: ['wip', 'needs design, blocked'] });
  const browser = await signedIn();
  const page = loaded(await html(browser.fetch(path)));
  await html(browser.post(path, { ...fields, excludedTags: 'wip, needs design, blocked, later', loaded: page }));
  expect((await getProject(env.DB, repo))?.settings.excludedTags).toEqual(['wip', 'needs design, blocked', 'later']);
});

test("a refused save shows someone else's newer settings in the fields the person left alone", async () => {
  await project();
  const browser = await signedIn();
  const first = loaded(await html(browser.fetch(path)));
  await html((await signedIn()).post(path, { ...fields, excludedTags: 'wip', openPrsPerDonor: '7', loaded: first }));
  // The space after the number of PRs is no change, so the newer 7 shows there.
  const refused = await html(browser.post(path, { ...fields, otherTags: 'wip', openPrsPerDonor: '2 ', loaded: first }));
  expect(refused).toContain('id="excludedTags-error">lists "wip", which is also a tag');
  expect(refused).toMatch(/name="excludedTags"[^>]*value="wip"/);
  expect(refused).toMatch(/name="otherTags"[^>]*value="wip"/);
  expect(refused).toMatch(/name="openPrsPerDonor"[^>]*value="7"/);
  github.state.repos[repo]?.labels.push({ id: 1, name: 'wip', color: 'ededed', description: null, default: false });
  await html(browser.post(path, { ...fields, otherTags: 'wip', excludedTags: '', openPrsPerDonor: '7', loaded: loaded(refused) }));
  expect((await getProject(env.DB, repo))?.settings).toMatchObject({ tags: ['help wanted', 'wip'], excludedTags: [], openPrsPerDonor: 7 });
});

test('a save after an admin rejected the project says nothing was saved, whether or not the values are right', async () => {
  await project('pending');
  const browser = await signedIn();
  const page = loaded(await html(browser.fetch(path)));
  await setProjectStatus(env.DB, repo, { status: 'rejected', reason: REASON, changedBy: ADMIN.githubId }, Date.now());
  for (const claimsPerIssue of ['9', '11']) {
    const answer = await html(browser.post(path, { ...fields, claimsPerIssue, loaded: page }));
    expect(answer).toContain('Nothing was saved.');
    expect(answer).toContain(`Reason: ${REASON}`);
    expect(answer).not.toContain('Saved.');
  }
  expect((await getProject(env.DB, repo))?.settings.claimsPerIssue).toBe(3);
});

test('a rejected listing links to register it again, and offers no takeover', async () => {
  await project('approved', { tags: ['help wanted'] }, 'policy');
  await setProjectStatus(env.DB, repo, { status: 'rejected', reason: REASON, changedBy: ADMIN.githubId }, Date.now());
  const page = await html((await signedIn()).fetch(path));
  expect(page).toContain(`Reason: ${REASON}`);
  expect(page).toContain('Register it again</a>');
  expect(page).not.toContain('Take it over');
});

test('when GitHub stops answering after a save, the page says the change is saved', async () => {
  await project();
  const browser = await signedIn();
  const page = loaded(await html(browser.fetch(path)));
  const answers = globalThis.fetch;
  // The save asks for the person's role. Everything GitHub is asked once it is stored fails.
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) =>
    (await getProject(env.DB, repo))?.settings.claimsPerIssue === 5
      ? Response.json({ message: 'Sample upstream error' }, { status: 503 })
      : answers(...args));
  const answer = await html(browser.post(path, { ...fields, claimsPerIssue: '5', loaded: page }));
  expect(answer).toContain("Your change is saved, but the project's status didn't load. Open this page again in a minute.");
  expect(answer).not.toContain('Try again');
});

test('a path that names no repo has no settings page', async () => {
  const browser = await signedIn();
  for (const wrong of ['/admin/anything/settings', '/sample-owner/bad%20name/settings']) {
    expect((await browser.fetch(wrong)).status).toBe(404);
    expect((await browser.post(wrong, fields)).status).toBe(404);
  }
});
