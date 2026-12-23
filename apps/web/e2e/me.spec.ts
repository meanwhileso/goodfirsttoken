import type { APIRequestContext, Page } from '@playwright/test';
import { LOCAL_API_URL, LOCAL_WEB_URL } from '@goodfirsttoken/github-fake/local';
import type { Client } from '@modelcontextprotocol/client';
import { ADMIN, connectAgent, MAINTAINER, runAddress } from '../scripts/skill-run';
import { expect, test } from './fixtures';
import { SITE } from './hosts';

// /me and /maintainers in the browser, against the MCP server, the issue
// rooms, and the GitHub fake. priya's own agent, connected through the MCP
// client SDK the way a harness connects, claims two of the sample issues.
// For each, it pushes the claim's branch to her fork, as her own git would,
// and submits the branch. Both projects review agent PRs, so the work waits
// in her review queue, and one of them asks her to write the PR
// description. Signed in on the site, she clears the work from /me, which
// links GitHub's form for its PR, opens one PR there with her own GitHub
// token, records it through her agent, and disconnects the agent. arjun,
// whose open PRs the sample work gives an agent that follows them, sees
// where each stands on /me, and changes how one is followed. priya's agent
// saves a wake for her open PR, and she sets her mode on /me. The
// sample work gives the site its sample projects, and this opens a PR on
// them, so it runs last, in the `me` project, once the other tests are
// done. The projects, people, and files are made up.

const DESKTOP = 'sample-owner/sample-desktop#1431';
const BUNDLER = 'sample-owner/sample-bundler#120';
const REQUESTED = 'sample-owner/sample-cli';
const REGISTERED = 'sample-owner/sample-notes';
const REASON = 'No tagged issues yet.';
const AGENT = 'Good First Token skill run (priya)';
const SUMMARY = 'Adds a note on the second resume.';
const WIDTHS = [390, 1280];
const PULLS = 'POST /repos/{owner}/{repo}/pulls';

test.describe.configure({ mode: 'serial' });

let agent: Client;
const claims = new Map<string, string>();

// The site counts sign-ins by client address, and the other specs' browser
// sign-ins all come from one, some within the same minute as these. So this
// file's come from an address of its own. Only the sign-in carries it: a
// header on every request would make the browser ask the static host first
// for each font, which it refuses.
const ADDRESS = runAddress();

async function devSignIn(page: Page, login: string) {
  // The sign-ins this route gave the file's own address, so the test knows
  // the sign-in didn't come from the address the other specs share.
  let routed = 0;
  await page.route(`${SITE}/auth/dev/sign-in`, (route) => {
    if (route.request().method() === 'POST') routed++;
    return route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': ADDRESS } });
  });
  await page.goto('/');
  await page.evaluate((person) => {
    const form = document.createElement('form');
    form.method = 'post';
    form.action = '/auth/dev/sign-in';
    const field = document.createElement('input');
    field.name = 'login';
    field.value = person;
    form.append(field);
    document.body.append(form);
    form.submit();
  }, login);
  await page.waitForURL((url) => url.pathname === '/me');
  expect(routed, 'the sign-in went through the route that gives it its own address').toBe(1);
}

async function scrollsSideways(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
}

/** The structured answer of a tool call, which has to succeed. */
async function call(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = await agent.callTool({ name, arguments: args });
  const text = (result.content as { type: string; text?: string }[]).map((part) => part.text ?? '').join('\n');
  expect(result.isError, text).toBeFalsy();
  return (result.structuredContent ?? {}) as Record<string, unknown>;
}

interface Pull {
  number: number;
  state: string;
  body: string;
  user: { login: string };
  head: { ref: string };
}

/** The PR on the GitHub fake, read as anyone reads a public repo. */
async function pullOf(repo: string, number: number, request: APIRequestContext): Promise<Pull> {
  return (await (await request.get(`${LOCAL_API_URL}/repos/${repo}/pulls/${String(number)}`)).json()) as Pull;
}

/** The queue item for an issue on /me. */
function item(page: Page, issue: string) {
  return page.locator('.queue-item').filter({ hasText: issue });
}

interface FakeCall {
  operation: string;
  url: string;
  token: string | null;
  login: string | null;
}

async function fakeCalls(request: APIRequestContext): Promise<FakeCall[]> {
  return (await (await request.get(`${LOCAL_WEB_URL}/_fake/calls`)).json()) as FakeCall[];
}

/** A GitHub token of priya's own, from no OAuth app, as her git and GitHub CLI hold. */
async function ownToken(request: APIRequestContext): Promise<string> {
  const given = await request.post(`${LOCAL_WEB_URL}/_fake/token`, { data: { login: 'priya' } });
  expect(given.ok()).toBe(true);
  return ((await given.json()) as { token: string }).token;
}

/**
 * Pushes the claim's branch to priya's fork of the repo on the GitHub fake,
 * as her own git would: a fork, made when she has none, the branch from the
 * start commit, and one commit on it with the project's trailer, with a
 * token of her own. Returns the fork and the branch's head.
 */
async function push(
  request: APIRequestContext,
  repo: string,
  branch: string,
  start: string,
  file: { path: string; text: string },
): Promise<{ fork: string; head: string }> {
  const headers = { authorization: `Bearer ${await ownToken(request)}` };
  const forked = await request.post(`${LOCAL_API_URL}/repos/${repo}/forks`, { headers, data: {} });
  expect(forked.ok(), await forked.text()).toBe(true);
  const fork = ((await forked.json()) as { full_name: string }).full_name;
  // GitHub makes a new fork in the background, and its git data answers 409 until it's ready.
  await expect
    .poll(async () => (await request.post(`${LOCAL_API_URL}/repos/${fork}/git/refs`, { headers, data: { ref: `refs/heads/${branch}`, sha: start } })).status(), {
      timeout: 10_000,
    })
    .toBe(201);
  const query = `mutation ($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }`;
  const input = {
    branch: { repositoryNameWithOwner: fork, branchName: branch },
    expectedHeadOid: start,
    message: { headline: 'Read the layout before the session restores it', body: 'Assisted-by: claude-code (e2e-model)' },
    fileChanges: { additions: [{ path: file.path, contents: Buffer.from(file.text).toString('base64') }] },
  };
  const answer = (await (await request.post(`${LOCAL_API_URL}/graphql`, { headers, data: { query, variables: { input } } })).json()) as {
    data?: { createCommitOnBranch?: { commit?: { oid?: string } } };
    errors?: unknown;
  };
  const oid = answer.data?.createCommitOnBranch?.commit?.oid;
  if (!oid) throw new Error(`the push failed: ${JSON.stringify(answer.errors)}`);
  return { fork, head: oid };
}

test.beforeAll(async ({ request }) => {
  expect((await request.post('/dev/seed')).status()).toBe(200);
  agent = await connectAgent(SITE, runAddress(), 'priya');
  // Earlier specs leave work in progress for priya. Start her queue here
  // with the claims this file makes, so the screenshots have the same rows.
  const { working } = await call('my_work', {});
  for (const { claimId } of working as { claimId: string }[]) {
    await call('release_claim', { claimId, reason: 'The next browser test starts with its own claims.' });
  }
  const { sessionId } = await call('start_session', { agent: 'claude-code', budget: { kind: 'until_limit' } });
  const bundler = await call('claim_issue', { sessionId, issue: BUNDLER });
  const bundlerBranch = (bundler.branch as { name: string }).name;
  claims.set(BUNDLER, (bundler.claim as { claimId: string }).claimId);
  const onBundler = await push(request, 'sample-owner/sample-bundler', bundlerBranch, (bundler.clone as { commit: string }).commit, {
    path: 'docs/e2e-note.md',
    text: 'A note from the browser test of /me.\n',
  });
  const waiting = await call('submit_work', {
    claimId: claims.get(BUNDLER),
    branch: { repo: onBundler.fork, name: bundlerBranch, head: onBundler.head },
    summary: 'Warns when two plugins claim a file type.',
    checks: 'Read it twice.',
    agent: 'claude-code',
    model: 'e2e-model',
  });
  expect(waiting.reviewReason).toBe('reviewed_mode');

  const desktop = await call('claim_issue', { sessionId, issue: DESKTOP });
  const { claimId } = desktop.claim as { claimId: string };
  const branch = (desktop.branch as { name: string }).name;
  claims.set(DESKTOP, claimId);
  const { fork, head } = await push(request, 'sample-owner/sample-desktop', branch, (desktop.clone as { commit: string }).commit, {
    path: 'docs/e2e-lock.md',
    text: 'A note from the browser test of /me.\n',
  });
  const pushed = await call('submit_work', {
    claimId,
    branch: { repo: fork, name: branch, head },
    summary: SUMMARY,
    checks: 'Suspended and resumed twice.',
    agent: 'claude-code',
    model: 'e2e-model',
  });
  expect(pushed).toMatchObject({ reviewReason: 'reviewed_mode', toOpen: null });
});

test.afterAll(async () => {
  await agent.close();
});

test('the donor sees a working claim and a paused claim on /me and can release each with a public reason', async ({ page, request }, testInfo) => {
  const active = 'sample-owner/sample-app#1952';
  const paused = 'sample-owner/sample-desktop#1952';
  for (const [issue, idle, title] of [
    [active, false, 'Keep the query string when a rewrite runs'],
    [paused, true, 'Restore the keyboard layout after sleep'],
  ] as const) {
    const seeded = await request.post('/dev/work', { data: { login: 'priya', issue, action: 'claim', paused: idle, title } });
    expect(seeded.ok()).toBe(true);
    expect(await seeded.json()).toMatchObject({ ok: true, created: true });
  }

  await devSignIn(page, 'priya');
  const claims = page.locator('.claim-item');
  const working = claims.filter({ hasText: active });
  const waiting = claims.filter({ hasText: paused });
  await expect(claims).toHaveCount(2);
  await expect(claims.first()).toContainText(paused);
  await expect(waiting.locator('.chip')).toHaveText('paused');
  await expect(working.locator('.chip')).toHaveText('working');

  await waiting.getByText('Release', { exact: true }).click();
  await expect(waiting.getByLabel('Reason')).toBeVisible();
  await expect(waiting.getByText('Your reason may appear in the public feed.')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => document.fonts.ready);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    expect(await scrollsSideways(page), `${String(width)}px`).toBe(false);
    const path = testInfo.outputPath(`claims-${String(width)}.png`);
    await page.screenshot({ path, fullPage: true });
    await testInfo.attach(`claims on /me at ${String(width)}px`, { path, contentType: 'image/png' });
  }

  await waiting.getByLabel('Reason').fill('I need more time on another issue.');
  await waiting.getByRole('button', { name: 'Release claim' }).click();
  await expect(page.getByRole('status')).toContainText(`Released your claim on ${paused}`);
  await expect(waiting).toHaveCount(0);
  await expect(working).toBeVisible();

  await working.getByText('Release', { exact: true }).click();
  await working.getByLabel('Reason').fill('My agent ran out of time.');
  await working.getByRole('button', { name: 'Release claim' }).click();
  await expect(page.getByRole('status')).toContainText(`Released your claim on ${active}`);
  await expect(claims).toHaveCount(0);
  expect(await call('my_work', {})).toMatchObject({ working: [] });
});

test("Open PR on /me clears the pushed work, opens nothing on GitHub, and links GitHub's form for its PR", async ({ page, request }) => {
  await devSignIn(page, 'priya');
  const work = item(page, DESKTOP);
  await expect(work.getByText(SUMMARY)).toBeVisible();
  const before = (await fakeCalls(request)).length;

  await work.getByRole('button', { name: `Open PR for ${DESKTOP}` }).click();

  await expect(page.getByRole('status')).toContainText(`The PR for ${DESKTOP} is ready to open. Open it on GitHub from your queue.`);
  const open = item(page, DESKTOP).getByRole('link', { name: `Open the PR on GitHub for ${DESKTOP}` });
  const href = (await open.getAttribute('href')) ?? '';
  const form = new URL(href);
  const branch = `goodfirsttoken/issue-1431-${claims.get(DESKTOP) ?? ''}`;
  expect(`${form.origin}${form.pathname}`).toBe(`${LOCAL_WEB_URL}/sample-owner/sample-desktop/compare/main...priya:${branch}`);
  expect(form.searchParams.get('quick_pull')).toBe('1');
  expect(form.searchParams.get('body')).toContain(SUMMARY);
  expect(form.searchParams.get('body')).toContain('Closes #1431');
  await expect(item(page, DESKTOP)).toContainText('Good First Token records the PR once it is open.');
  await expect(item(page, DESKTOP).getByRole('button', { name: `Open PR for ${DESKTOP}` })).toHaveCount(0);
  // The donor opens the PR on GitHub. The server opened none, and wrote nothing.
  const made = (await fakeCalls(request)).slice(before);
  expect(made.filter((c) => c.operation === PULLS || c.operation.startsWith('mutation'))).toEqual([]);
  // The link stays when the page loads again.
  await page.goto('/me');
  await expect(item(page, DESKTOP).getByRole('link', { name: `Open the PR on GitHub for ${DESKTOP}` })).toHaveAttribute('href', href);
});

for (const width of WIDTHS) {
  test(`/me fits the screen at ${String(width)}px with cleared work and work to open in the queue, and an agent connected, and matches its screenshot`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 900 });
    await devSignIn(page, 'priya');
    await expect(page.locator('.queue-item')).toHaveCount(2);
    await expect(item(page, DESKTOP).getByRole('link', { name: `Open the PR on GitHub for ${DESKTOP}` })).toBeVisible();
    await expect(item(page, BUNDLER).getByLabel('your PR description')).toBeVisible();
    await expect(page.getByRole('button', { name: `Disconnect ${AGENT}` })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    expect(await scrollsSideways(page)).toBe(false);

    // As for the homepage: up to 2% of pixels may differ, for antialiasing,
    // and a change in page height always fails. When the agent connected and
    // last called a tool changes each run, so it is masked in the brand's
    // hairline gray.
    await expect(page).toHaveScreenshot(`me-${String(width)}.png`, {
      fullPage: true,
      animations: 'disabled',
      caret: 'hide',
      mask: [page.locator('.account__agent .mono')],
      maskColor: '#D8DEE4',
      maxDiffPixelRatio: 0.02,
    });
  });

  test(`/maintainers fits the screen at ${String(width)}px and matches its screenshot`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/maintainers');
    await page.evaluate(() => document.fonts.ready);

    expect(await scrollsSideways(page)).toBe(false);
    await expect(page).toHaveScreenshot(`maintainers-${String(width)}.png`, {
      fullPage: true,
      animations: 'disabled',
      caret: 'hide',
      maxDiffPixelRatio: 0.02,
    });
  });
}

test("a project that asks for the donor's own description starts the form empty, refuses it empty, and clears the PR with exactly her words, which she opens on GitHub's form with her own token", async ({
  page,
  request,
}) => {
  await devSignIn(page, 'priya');
  const work = item(page, BUNDLER);
  const description = work.getByLabel('your PR description');
  await expect(description).toHaveValue('');
  const open = work.getByRole('button', { name: `Open PR for ${BUNDLER}` });

  // The browser won't send it empty.
  await open.click();
  expect(await description.evaluate((field: HTMLTextAreaElement) => field.validity.valueMissing)).toBe(true);
  await expect(page).toHaveURL(`${SITE}/me`);
  // Sent empty all the same, the server refuses it.
  await work.locator('form').evaluate((form: HTMLFormElement) => {
    form.noValidate = true;
  });
  await open.click();
  await expect(page.getByRole('status')).toContainText(
    'No PR opened. This project asks you to write the PR description yourself.',
  );
  await expect(item(page, BUNDLER).getByLabel('your PR description')).toHaveValue('');

  const words = 'Two plugins that claim .md files now get a warning.\nI read the diff <b>twice</b>, and ran the tests.';
  await item(page, BUNDLER).getByLabel('your PR description').fill(words);
  await item(page, BUNDLER).getByRole('button', { name: `Open PR for ${BUNDLER}` }).click();

  await expect(page.getByRole('status')).toContainText(`The PR for ${BUNDLER} is ready to open.`);
  const link = item(page, BUNDLER).getByRole('link', { name: `Open the PR on GitHub for ${BUNDLER}` });
  const form = new URL((await link.getAttribute('href')) ?? '');
  const branch = `goodfirsttoken/issue-120-${claims.get(BUNDLER) ?? ''}`;
  expect(`${form.origin}${form.pathname}`).toBe(`${LOCAL_WEB_URL}/sample-owner/sample-bundler/compare/main...priya:${branch}`);
  const body = form.searchParams.get('body');
  expect(body).toBe(`${words}\n\nCloses #120\n\nWritten with a coding agent through [Good First Token](https://goodfirsttoken.org).`);
  // priya opens the PR on GitHub's form, with her own token, and her agent
  // records it. The site's tokens open no PR.
  const opened = await request.post(`${LOCAL_API_URL}/repos/sample-owner/sample-bundler/pulls`, {
    headers: { authorization: `Bearer ${await ownToken(request)}` },
    data: { title: form.searchParams.get('title'), body, head: `priya:${branch}`, base: 'main' },
  });
  expect(opened.ok(), await opened.text()).toBe(true);
  const { number, html_url: url } = (await opened.json()) as { number: number; html_url: string };
  const recorded = await call('record_pr', { claimId: claims.get(BUNDLER), pr: url });
  expect(recorded).toMatchObject({ state: 'pr_opened', pr: { number } });
  await page.goto('/me');
  await expect(item(page, BUNDLER)).toHaveCount(0);
  await expect(item(page, DESKTOP)).toHaveCount(1);
  const pr = await pullOf('sample-owner/sample-bundler', number, request);
  expect(pr).toMatchObject({ state: 'open', user: { login: 'priya' }, head: { ref: branch } });
  // The fake's log is the whole run's, so it holds other tests' PRs too.
  // This test's opened with priya's own token, from no OAuth app.
  const calls = await fakeCalls(request);
  const made = calls.filter((c) => c.operation === PULLS && c.url.includes('/sample-bundler/') && c.login === 'priya');
  expect(made).toHaveLength(1);
});

test("a project's page shows priya her open PRs there against its cap, with their links, and shows no one signed out", async ({ page }, testInfo) => {
  await page.goto('/sample-owner/sample-bundler');
  await expect(page.getByTestId('own-open-prs')).toHaveCount(0);

  await devSignIn(page, 'priya');
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/sample-owner/sample-bundler');
    const own = page.getByTestId('own-open-prs');
    await expect(own).toContainText(/you have 1 of \d+ open PRs? here\./);
    await expect(own.getByRole('link')).toHaveCount(1);
    await expect(own.getByRole('link')).toHaveAttribute('href', /\/sample-owner\/sample-bundler\/pull\/\d+$/);
    expect(await scrollsSideways(page)).toBe(false);
    await testInfo.attach(`project page at ${String(width)}px`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  }
});

/** One of the signed-in person's open PRs on /me, by its number. */
function followedPr(page: Page, number: number) {
  return page.locator('.follow-pr').filter({ hasText: `PR #${String(number)}` });
}

test("arjun's /me shows his stalled PR first with the step to take, the PR that waits for him with his agent's question, his wakes, and his feed, and fits the screen", async ({
  page,
}, testInfo) => {
  await devSignIn(page, 'arjun');
  const prs = page.locator('.follow-pr');
  await expect(prs).toHaveCount(2);
  await expect(prs.nth(0)).toContainText('PR #294');
  await expect(prs.nth(0).locator('.chip')).toHaveText('stalled');
  await expect(prs.nth(0)).toContainText('A follow-up has waited a day with no run to sort it.');
  await expect(prs.nth(1)).toContainText('PR #1312');
  await expect(prs.nth(1).locator('.chip')).toHaveText('waiting for you');
  const reviewerWords = 'Could this also cover the greeter on the second monitor?';
  await expect(prs.nth(1).locator('blockquote').filter({ hasText: reviewerWords })).toHaveText(reviewerWords);
  await expect(prs.nth(1)).toContainText('Your agent asks: The issue names the lock screen only.');
  await expect(prs.nth(1)).toContainText('checked again once you answer');
  const follow = page.getByRole('region', { name: 'follow-through' });
  const stopped = follow.locator('.follow-wake').filter({ hasText: 'Cursor Automations' });
  await expect(stopped).toContainText('No run since');
  await expect(follow.locator('.follow-wake').filter({ hasText: "Cursor's editor and CLI" })).not.toContainText('No run since');
  await expect(follow.getByRole('link', { name: '/@arjun/live.ndjson' })).toHaveAttribute('href', '/@arjun/live.ndjson');
  // The open PRs come before the review queue.
  const open = await page.getByRole('heading', { name: /Open PRs/ }).boundingBox();
  const queue = await page.getByRole('heading', { name: /Submitted work/ }).boundingBox();
  expect(open?.y ?? Infinity).toBeLessThan(queue?.y ?? 0);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    expect(await scrollsSideways(page), `${String(width)}px`).toBe(false);
    await testInfo.attach(`follow-through on /me at ${String(width)}px`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  }
});

test('arjun stops following a PR, and removes the wake that stopped, from /me', async ({ page }) => {
  await devSignIn(page, 'arjun');
  const pr = followedPr(page, 1312);
  await pr.getByLabel('follow', { exact: true }).selectOption('off');
  await pr.getByRole('button', { name: 'Save how PR #1312 is followed' }).click();

  await expect(page.getByRole('status')).toContainText('Your agent stops following PR #1312.');
  await expect(followedPr(page, 1312).locator('.chip')).toHaveText('not followed');
  await expect(followedPr(page, 1312)).toContainText('You stopped following this PR.');
  await expect(followedPr(page, 294).locator('.chip')).toHaveText('stalled');

  await page.getByRole('button', { name: 'Remove the Cursor Automations wake' }).click();

  await expect(page.getByRole('status')).toContainText('Removed the Cursor Automations wake. Turn its schedule off in the harness too.');
  const follow = page.getByRole('region', { name: 'follow-through' });
  await expect(follow.locator('.follow-wake')).toHaveCount(1);
  await expect(follow.locator('.follow-wake')).toContainText("Cursor's editor and CLI");
});

test("priya's agent saves a wake for her open PR, /me shows it, and the mode she saves on /me is the one her agent's my_work gives", async ({
  page,
}) => {
  const saved = await call('set_follow_through', { wake: { harness: 'claude-code-desktop', level: 'full', intervalMinutes: 15 } });
  expect(saved.savedWake).toMatchObject({ harness: 'claude-code-desktop' });
  await devSignIn(page, 'priya');
  await expect(page.locator('.follow-pr')).toHaveCount(1);
  await expect(page.locator('.follow-pr').locator('.chip')).toHaveText('waiting for a reviewer');
  const follow = page.getByRole('region', { name: 'follow-through' });
  await expect(follow.locator('.follow-wake')).toContainText('Claude Code desktop app');
  await expect(follow.locator('.follow-wake')).toContainText('no run yet');
  await expect(follow).toContainText("You haven't chosen, so your PRs follow go ahead.");

  await follow.getByLabel(/^ask first/).check();
  await follow.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(page.getByRole('status')).toContainText('Your PRs follow ask first now.');
  const work = await call('my_work', {});
  expect(work.followMode).toEqual({ mode: 'ask_first', chosen: true });
  expect((work.openPrs as { followMode: string }[]).map((open) => open.followMode)).toEqual(['ask_first']);
});

test("priya's request shows on /me as not listed yet, shows as listed once an admin approves a registration of the repo, and she withdraws it", async ({ page }) => {
  expect(await call('request_repo', { repo: REQUESTED })).toMatchObject({ status: 'not_listed', requested: true });
  await devSignIn(page, 'priya');
  const requests = page.locator('section').filter({ has: page.getByRole('heading', { name: /Your requests/ }) });
  const row = requests.locator('.request-item').filter({ hasText: REQUESTED });
  await expect(row).toContainText('not listed yet');
  await expect(row).toContainText('Its maintainers can register it at /maintainers.');
  await expect(row.getByRole('link')).toHaveCount(0);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await expect(row.getByRole('button', { name: `Withdraw your request for ${REQUESTED}` })).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);
  }

  // The repo's maintainer registers it, and a sample admin approves it, each from their own agent.
  const maintainer = await connectAgent(SITE, runAddress(), MAINTAINER);
  const admin = await connectAgent(SITE, runAddress(), ADMIN);
  try {
    const answerOf = async (client: Client, name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      const text = (result.content as { type: string; text?: string }[]).map((part) => part.text ?? '').join('\n');
      expect(result.isError, text).toBeFalsy();
      return (result.structuredContent ?? {}) as Record<string, unknown>;
    };
    const proposal = await answerOf(maintainer, 'register_project', { repo: REQUESTED });
    await answerOf(maintainer, 'register_project', { repo: REQUESTED, settings: proposal.settings });
    const queue = await answerOf(admin, 'admin_queue', { kind: 'registration' });
    const waiting = (queue.items as { id: string; repo: string }[]).find((one) => one.repo === REQUESTED);
    expect(waiting, 'the registration waits for an admin').toBeDefined();
    expect(await answerOf(admin, 'admin_decide', { id: waiting?.id, decision: 'approve' })).toMatchObject({ status: 'approved' });
  } finally {
    await maintainer.close();
    await admin.close();
  }

  await page.reload();
  await expect(row).toContainText('listed');
  await expect(row).not.toContainText('not listed yet');
  await expect(row).toContainText('Find its issues on its project page.');
  await expect(row.getByRole('link', { name: new RegExp(REQUESTED) })).toHaveAttribute('href', `${SITE}/${REQUESTED}`);

  await row.getByRole('button', { name: `Withdraw your request for ${REQUESTED}` }).click();

  await page.waitForURL((url) => url.pathname === '/me');
  await expect(page.getByRole('status')).toContainText(`Withdrew your request for ${REQUESTED}.`);
  await expect(row).toHaveCount(0);
  expect(await call('request_repo', { repo: REQUESTED })).toMatchObject({ status: 'listed', requested: false });
});

test("a maintainer's registration shows on /me as waiting for review, then as rejected with its reason after a sample admin rejects it", async ({ page }) => {
  const maintainer = await connectAgent(SITE, runAddress(), MAINTAINER);
  const admin = await connectAgent(SITE, runAddress(), ADMIN);
  try {
    const answerOf = async (client: Client, name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      const text = (result.content as { type: string; text?: string }[]).map((part) => part.text ?? '').join('\n');
      expect(result.isError, text).toBeFalsy();
      return (result.structuredContent ?? {}) as Record<string, unknown>;
    };
    // Earlier specs and runs may have left the repo registered, so an admin removes any such project first.
    await admin.callTool({ name: 'admin_remove_project', arguments: { repo: REGISTERED, note: 'The spec registers it again from nothing.' } });
    const proposal = await answerOf(maintainer, 'register_project', { repo: REGISTERED });
    await answerOf(maintainer, 'register_project', { repo: REGISTERED, settings: proposal.settings });

    await devSignIn(page, MAINTAINER);
    const projects = page.locator('section').filter({ has: page.getByRole('heading', { name: /Your projects/ }) });
    const row = projects.locator('.request-item').filter({ hasText: REGISTERED });
    await expect(row).toContainText('waiting for review');
    await expect(row).toContainText('registered');
    // A pending project has no page, so the row links only its settings.
    await expect(row.getByRole('link')).toHaveCount(1);
    await expect(row.getByRole('link', { name: `Settings for ${REGISTERED}` })).toHaveAttribute('href', `/${REGISTERED}/settings`);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await expect(row).toBeVisible();
      expect(await scrollsSideways(page)).toBe(false);
    }

    const queue = await answerOf(admin, 'admin_queue', { kind: 'registration' });
    const waiting = (queue.items as { id: string; repo: string }[]).find((one) => one.repo === REGISTERED);
    expect(waiting, 'the registration waits for an admin').toBeDefined();
    expect(await answerOf(admin, 'admin_decide', { id: waiting?.id, decision: 'reject', reason: REASON })).toMatchObject({ status: 'rejected' });

    await page.reload();
    await expect(row).toContainText('rejected');
    await expect(row).not.toContainText('waiting for review');
    await expect(row).toContainText(REASON);
    await expect(row.getByRole('link', { name: /Register it again/ })).toHaveAttribute('href', '/maintainers');
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      expect(await scrollsSideways(page)).toBe(false);
    }
  } finally {
    await maintainer.close();
    await admin.close();
  }
});

test('Disconnect on /me cuts the agent off, and its next tool call fails', async ({ page }) => {
  await devSignIn(page, 'priya');
  const disconnect = page.getByRole('button', { name: `Disconnect ${AGENT}` });
  await expect(disconnect).toBeVisible();

  await disconnect.click();

  await page.waitForURL((url) => url.pathname === '/me');
  await expect(page.getByRole('button', { name: `Disconnect ${AGENT}` })).toHaveCount(0);
  await expect(agent.callTool({ name: 'my_work', arguments: {} })).rejects.toThrow();
});
