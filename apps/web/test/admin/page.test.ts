import type { GitHubFake } from '@goodfirsttoken/github-fake';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { loadAdminPage } from '../../src/admin/page';
import { adminSeedRepo } from '../../src/admin/actions';
import { priorityEvidence } from '../priority-evidence';
import { signNotice } from '../../src/auth/notice';
import {
  addCandidate,
  holdCandidate,
  addToDoNotList,
  askRemoval,
  closeRemoval,
  createProject,
  getBlock,
  getDoNotListEntry,
  getIssueSync,
  getProject,
  getWaitingRemoval,
  keepModelReading,
  listIssues,
  addPolicyChange,
  savePerson,
  setProjectStatus,
} from '../../src/db';
import { Browser, ORIGIN, location, signIn, startGitHub } from '../auth/helpers';
import { emptyDatabase } from '../db/helpers';
import { knowServiceToken } from '../sync/helpers';

// The admin pages at /admin, fetched through the whole Worker by a browser
// signed in with the GitHub fake, and the function behind the page's server
// function, called on its own. sample-admin is the admin here, and priya
// and octo-maintainer are not. The repos are the fake's made-up ones.

let github: GitHubFake;
const configuredAdmins = env.ADMIN_GITHUB_IDS;
const HARBOR = 'sample-owner/sample-harbor';
const BUNDLER = 'sample-owner/sample-bundler';

beforeEach(async () => {
  await emptyDatabase();
  github = startGitHub();
  env.ADMIN_GITHUB_IDS = '1010';
  await savePerson(env.DB, { githubId: 1008, login: 'octo-maintainer' }, Date.now());
  await createProject(
    env.DB,
    {
      repo: HARBOR,
      status: 'pending',
      source: 'registered',
      policy: null,
      settings: { tags: ['help wanted'], agentNotes: 'Run just test before submitting.' },
      addedBy: 1008,
    },
    Date.now(),
  );
});

afterEach(() => {
  env.ADMIN_GITHUB_IDS = configuredAdmins;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function signedIn(login: string): Promise<Browser> {
  const browser = new Browser();
  await signIn(browser, github, login);
  return browser;
}

/** Follows the form's redirect back to the page, and returns the page's HTML. */
async function back(browser: Browser, answer: Response): Promise<string> {
  expect(answer.status).toBe(303);
  const to = location(answer);
  expect(to.pathname).toBe('/admin');
  const page = await browser.fetch(`${to.pathname}${to.search}`);
  expect(page.status).toBe(200);
  return page.text();
}

/**
 * The notice the page shows, as HTML, or null when it shows none. The
 * page's address, which holds any notice, also rides in the page's own
 * data, so a test reads the notice where the page shows it.
 */
function shownNotice(html: string): string | null {
  return /<p class="admin__notice" role="status">(.*?)<a /s.exec(html)?.[1] ?? null;
}

/** The queue item ID of HARBOR's registration, from the page's form. */
function harborId(html: string): string {
  const id = /name="id" value="(reg_\d+)"/.exec(html)?.[1];
  if (!id) throw new Error('the registration has no form');
  return id;
}

describe('who sees /admin', () => {
  test('candidate detail shows safe evidence links and recomputed freshness, with escaped notes and no public evidence', async () => {
    const now = Date.now();
    await addCandidate(env.DB, { repo: BUNDLER,
      facts: { stars: 10000, createdAt: now - 86400000, pushedAt: now, ownerCreatedAt: now - 86400000 },
      policy: { quote: 'Agents are welcome.', url: `https://github.com/${BUNDLER}/blob/main/AGENTS.md`, tier: 'invites_agents' },
      settings: {}, suggestedTags: [], }, now);
    const browser = await signedIn('sample-admin');
    const evidence = priorityEvidence(now, { note: '<script>alert("evidence")</script>', publishedAt: new Date(now - 89 * 86400000).toISOString() });
    await adminSeedRepo({ githubId: 1010, login: 'sample-admin', gitHubToken: () => Promise.resolve(null) }, { repo: BUNDLER, evidence }, now);
    const html = await (await browser.fetch('/admin')).text();
    expect(html).toContain('Discovery priority qualifies.');
    expect(html).toContain(`href="${evidence.roleSourceUrl}"`);
    expect(html).toContain(`href="${evidence.identitySourceUrl}"`);
    expect(html).toContain(`href="${evidence.postUrl}"`);
    expect(html).toContain('sample_person');
    expect(html).toContain('exact UTC');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>alert("evidence")</script>');
    vi.spyOn(Date, 'now').mockReturnValue(now + 2 * 86400000);
    const expired = await (await browser.fetch('/admin')).text();
    expect(expired).toContain('Discovery priority does not qualify.');
    expect(expired).toContain('The authored post is older than 90 days.');
    // Listing decisions expose policy, while operational evidence stays in admin detail.
    await createProject(env.DB, { repo: BUNDLER, addedBy: 1010, status: 'approved', source: 'policy',
      policy: { quote: 'Agents are welcome.', url: `https://github.com/${BUNDLER}/blob/main/AGENTS.md`, tier: 'invites_agents' }, settings: { tags: ['help wanted'] } }, now);
    for (const path of ['/', '/projects', `/${BUNDLER}`, `/${BUNDLER}.md`]) {
      const response = await new Browser().fetch(path);
      expect(response.status).toBe(200);
      const publicHtml = await response.text();
      expect(publicHtml).not.toContain(evidence.postUrl);
      expect(publicHtml).not.toContain('sample_person');
      expect(publicHtml).not.toContain(evidence.identitySourceUrl);
      if (path.includes(BUNDLER)) expect(publicHtml).toContain('Agents are welcome.');
    }
  });
  test('someone signed out is sent to sign in', async () => {
    const page = await new Browser().fetch('/admin');

    expect(location(page).pathname).toBe('/sign-in');
  });

  test("someone signed in who isn't an admin gets a 404 with none of the queue in it, and no admin link in the nav", async () => {
    const browser = await signedIn('priya');

    const page = await browser.fetch('/admin');
    const html = await page.text();
    const home = await (await browser.fetch('/')).text();

    expect(page.status).toBe(404);
    expect(html).toContain('Not found');
    expect(html).not.toContain(HARBOR);
    expect(html).not.toContain('Run just test');
    expect(home).not.toContain('href="/admin"');
  });

  test("an admin sees the registration with its repo's facts from GitHub, the maintainer, the settings, and the notes, and the nav links the page", async () => {
    const browser = await signedIn('sample-admin');
    const reads = github.calls.length;

    const page = await browser.fetch('/admin');
    const html = await page.text();

    expect(page.status).toBe(200);
    expect(html).toContain(HARBOR);
    expect(html).toContain('@<!-- -->octo-maintainer');
    expect(html).toContain('4,200');
    expect(html).toContain('Run just test before submitting.');
    expect(html).toContain('href="/admin"');
    expect(github.calls.slice(reads).map((c) => [new URL(c.url).pathname, c.login])).toEqual(
      expect.arrayContaining([
        [`/repos/${HARBOR}`, 'sample-admin'],
        ['/users/sample-owner', 'sample-admin'],
      ]),
    );
  });

  test('the page an admin sees is never stored, by a browser or anyone else', async () => {
    const browser = await signedIn('sample-admin');

    const page = await browser.fetch('/admin');

    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toMatch(/^text\/html/);
    expect(page.headers.get('cache-control')).toBe('no-store');
  });

  test("an admin sees a crawler find's sentences that name AI, each with the rest of its paragraph, and where a paragraph was cut", async () => {
    const now = Date.now();
    await addCandidate(
      env.DB,
      {
        repo: BUNDLER,
        facts: { stars: 12000, createdAt: now - 6 * 365 * 86_400_000, pushedAt: now - 7_200_000, ownerCreatedAt: now - 9 * 365 * 86_400_000 },
        policy: {
          quote: 'AI tools are fine for questions.',
          url: `https://github.com/${BUNDLER}/blob/main/CONTRIBUTING.md`,
          tier: 'allows_with_conditions',
        },
        settings: {},
        suggestedTags: [],
        aiSentences: [
          { path: 'CONTRIBUTING.md', text: 'AI tools are fine for questions. Any code from a machine gets closed right away.', cutBefore: false, cutAfter: false },
          { path: 'docs/AI.md', text: 'Step 9 runs here. Claude may help.', cutBefore: true, cutAfter: true },
        ],
        moreAiSentences: 2,
      },
      now,
    );
    const browser = await signedIn('sample-admin');

    const html = await (await browser.fetch('/admin')).text();

    expect(html).toContain('every sentence in its docs that names AI, with the rest of its paragraph. Read them before you decide');
    expect(html).toContain('AI tools are fine for questions. Any code from a machine gets closed right away.');
    expect(html).toContain('Step 9 runs here. Claude may help.');
    // Only the cut paragraph says so, once each way.
    expect(html.split('The paragraph starts earlier in the file.')).toHaveLength(2);
    expect(html.split('The paragraph goes on in the file.')).toHaveLength(2);
    expect(html.indexOf('The paragraph starts earlier in the file.')).toBeLessThan(html.indexOf('Step 9 runs here.'));
    expect(html.indexOf('The paragraph goes on in the file.')).toBeGreaterThan(html.indexOf('Claude may help.'));
    expect(html).toContain(' more in the files. Read them there.');
  });

  test('a find held out of the queue leaves the page, which says how many are held', async () => {
    const now = Date.now();
    const find = (repo: string) =>
      addCandidate(
        env.DB,
        {
          repo,
          facts: { stars: 12000, createdAt: now - 6 * 365 * 86_400_000, pushedAt: now - 7_200_000, ownerCreatedAt: now - 9 * 365 * 86_400_000 },
          policy: { quote: 'AI tools are fine for questions.', url: `https://github.com/${repo}/blob/main/CONTRIBUTING.md`, tier: 'allows_with_conditions' },
          settings: {},
          suggestedTags: [],
        },
        now,
      );
    const held = await find(BUNDLER);
    await find('sample-owner/sample-still-waiting');
    if (!held) throw new Error('the find was not added');
    await holdCandidate(env.DB, held.id, 'it has no tags', now);
    const browser = await signedIn('sample-admin');

    const html = await (await browser.fetch('/admin')).text();

    expect(html).toContain('sample-owner/sample-still-waiting');
    expect(html).not.toContain(BUNDLER);
    expect(html).toContain('1 find is held out of the queue for failing a check.');
  });

  test("an admin sees the model reader's suggested tags on a find, with open counts, beside the rules'", async () => {
    const now = Date.now();
    const docsHash = `docs-v1:${'a'.repeat(64)}`;
    await addCandidate(
      env.DB,
      {
        repo: BUNDLER,
        facts: { stars: 12000, createdAt: now - 6 * 365 * 86_400_000, pushedAt: now - 7_200_000, ownerCreatedAt: now - 9 * 365 * 86_400_000 },
        policy: { quote: 'Agents are welcome.', url: `https://github.com/${BUNDLER}/blob/main/AGENTS.md`, tier: 'invites_agents' },
        settings: {},
        suggestedTags: [{ name: 'help wanted', openIssues: 4 }],
        docsHash,
      },
      now,
    );
    await keepModelReading(
      env.DB,
      {
        repo: BUNDLER,
        fingerprint: `v1:${'b'.repeat(64)}`,
        reading: {
          readerVersion: 'claude-opus-5-5/p1/s1',
          docsHash,
          tier: 'invites_agents',
          modelTier: 'invites_agents',
          agree: true,
          statements: [],
          dropped: 0,
          steering: [],
          droppedSteering: 0,
          summary: '',
          labels: {
            tags: ['up-for-grabs'],
            suggestedTags: [
              { name: 'up-for-grabs', openIssues: 7 },
              { name: 'good first issue', openIssues: 3 },
            ],
            dropped: 2,
          },
        },
      },
      now,
    );
    const browser = await signedIn('sample-admin');

    const html = await (await browser.fetch('/admin')).text();

    expect(html).toContain('labels that could mean ready for help');
    expect(html).toContain("the model reader&#x27;s suggested tags from the same labels, in shadow");
    expect(html).toMatch(/up-for-grabs<\/[a-z]+>(<!-- -->)?\s*<span class="mono small muted">7(<!-- -->)? open/);
    expect(html).toMatch(/good first issue<\/[a-z]+>(<!-- -->)?\s*<span class="mono small muted">3(<!-- -->)? open/);
    expect(html).toMatch(/the tags it would set: (<!-- -->)?up-for-grabs/);
    expect(html).toMatch(/2(<!-- -->)? of the labels the model named weren(&#x27;|')t ones it was sent, or rested on a statement it\s+wasn(&#x27;|')t sent, and were dropped\./);
  });

  test("the page's server function gives someone who isn't an admin nothing, and asks GitHub nothing", async () => {
    const browser = await signedIn('priya');
    const cookie = [...browser.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const fetch = vi.spyOn(globalThis, 'fetch');

    const { result } = await loadAdminPage(new Request(`${ORIGIN}/admin`, { headers: { cookie } }), {});
    const signedOut = await loadAdminPage(new Request(`${ORIGIN}/admin`), {});

    expect(result).toEqual({ state: 'not_found' });
    expect(signedOut.result).toEqual({ state: 'signed_out' });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("the admin page's forms", () => {
  test('a form sent from another site is refused, and nothing changes', async () => {
    const browser = await signedIn('sample-admin');
    const id = harborId(await (await browser.fetch('/admin')).text());

    const answer = await browser.post('/admin', { action: 'decide', id, decision: 'approve' }, 'https://elsewhere.example');
    const none = await browser.post('/admin', { action: 'decide', id, decision: 'approve' }, null);

    expect(answer.status).toBe(403);
    expect(none.status).toBe(403);
    expect(await getProject(env.DB, HARBOR)).toMatchObject({ status: 'pending' });
  });

  test("a form from someone who isn't an admin gets a 404, and nothing changes", async () => {
    const admin = await signedIn('sample-admin');
    const id = harborId(await (await admin.fetch('/admin')).text());
    const maintainer = await signedIn('octo-maintainer');

    const answer = await maintainer.post('/admin', { action: 'decide', id, decision: 'approve' });

    expect(answer.status).toBe(404);
    expect(await getProject(env.DB, HARBOR)).toMatchObject({ status: 'pending' });
  });

  test('rejecting needs a reason: the form without one changes nothing and says so, and with one the maintainer gets the reason', async () => {
    const browser = await signedIn('sample-admin');
    const id = harborId(await (await browser.fetch('/admin')).text());

    const refused = await back(browser, await browser.post('/admin', { action: 'decide', id, decision: 'reject', reason: '  ' }));
    const pending = await getProject(env.DB, HARBOR);
    const rejected = await back(
      browser,
      await browser.post('/admin', { action: 'decide', id, decision: 'reject', reason: 'The notes ask agents to skip the tests.' }),
    );

    expect(refused).toContain('Nothing changed. A rejection needs a reason.');
    expect(pending).toMatchObject({ status: 'pending' });
    expect(rejected).toContain(`Rejected ${HARBOR}.`);
    expect(rejected).toContain('No registrations waiting.');
    expect(await getProject(env.DB, HARBOR)).toMatchObject({
      status: 'rejected',
      statusReason: 'The notes ask agents to skip the tests.',
      statusChangedBy: 1010,
    });
  });

  test('a reason of several lines that fills the field is kept, with each line break as LF', async () => {
    const browser = await signedIn('sample-admin');
    const id = harborId(await (await browser.fetch('/admin')).text());
    // The field takes 500 characters and counts a line break as one. A browser sends it as CR LF.
    const first = 'The notes ask agents to skip the tests.\n\n';
    const reason = first + 'x'.repeat(500 - first.length);

    const html = await back(
      browser,
      await browser.post('/admin', { action: 'decide', id, decision: 'reject', reason: reason.replaceAll('\n', '\r\n') }),
    );

    expect(html).toContain(`Rejected ${HARBOR}.`);
    expect(await getProject(env.DB, HARBOR)).toMatchObject({ status: 'rejected', statusReason: reason });
  });

  test('approving lists the registration, and the page says so', async () => {
    const browser = await signedIn('sample-admin');
    const id = harborId(await (await browser.fetch('/admin')).text());

    const html = await back(browser, await browser.post('/admin', { action: 'decide', id, decision: 'approve' }));

    expect(html).toContain(`Approved ${HARBOR}. It is listed now.`);
    expect(await getProject(env.DB, HARBOR)).toMatchObject({ status: 'approved', statusChangedBy: 1010 });
  });

  test('approving a registration on the page reads its tagged issues from GitHub, with no cron run', async () => {
    knowServiceToken(github);
    const browser = await signedIn('sample-admin');
    const id = harborId(await (await browser.fetch('/admin')).text());

    await back(browser, await browser.post('/admin', { action: 'decide', id, decision: 'approve' }));

    expect((await listIssues(env.DB, HARBOR)).length).toBeGreaterThan(0);
    expect((await getIssueSync(env.DB, HARBOR))?.readAt).not.toBeNull();
  });

  test('when GitHub no longer takes the admin\'s token, the queue shows no facts, a form changes nothing, and each says to sign in again', async () => {
    const browser = await signedIn('sample-admin');
    for (const [token, grant] of Object.entries(github.state.tokens)) {
      if (grant.login === 'sample-admin') Reflect.deleteProperty(github.state.tokens, token);
    }

    const page = await (await browser.fetch('/admin')).text();
    const answer = await back(
      browser,
      await browser.post('/admin', {
        action: 'add',
        repo: BUNDLER,
        url: `https://github.com/${BUNDLER}/blob/main/CONTRIBUTING.md`,
        quote: 'AI help is fine. Write the PR description yourself.',
        tier: 'allows_with_conditions',
        tags: 'contribution welcome',
      }),
    );

    expect(page).toContain(HARBOR);
    // The banner says what to do. No item says to load the page again, or
    // that its repo isn't public.
    expect(page).not.toContain('Load the page again for its facts.');
    expect(page).not.toContain('no public repo');
    expect(page).toContain('GitHub rejected your saved token.');
    expect(answer).toContain('GitHub no longer takes the token this site holds for you.');
    expect(await getProject(env.DB, BUNDLER)).toBeNull();
  });

  test("a registration of a repo its maintainers asked to be removed says so, and approving it takes the repo off the do-not-list", async () => {
    const browser = await signedIn('sample-admin');
    await addToDoNotList(env.DB, { repo: HARBOR, reason: null, addedBy: 1010 }, Date.now());

    const page = await (await browser.fetch('/admin')).text();
    const answer = await back(browser, await browser.post('/admin', { action: 'decide', id: harborId(page), decision: 'approve' }));

    expect(page).toContain(
      'Its maintainers asked to be removed, so it is on the do-not-list. Approving this registration takes it off.',
    );
    expect(answer).toContain(`Approved ${HARBOR}.`);
    expect(await getDoNotListEntry(env.DB, HARBOR)).toBeNull();
  });

  test("a notice in a link the page's own form didn't make shows nothing", async () => {
    const browser = await signedIn('sample-admin');

    // A signature as long as a real one, so the page has to compare it.
    const forged = 'A'.repeat(43);
    const html = await (await browser.fetch(`/admin?notice=Approve+sample-owner%2Fevil+now.&sig=${forged}`)).text();

    expect(html).not.toContain('Approve sample-owner/evil now.');
  });

  test("a notice signed for the admin's own /me shows nothing on /admin", async () => {
    const browser = await signedIn('sample-admin');
    const notice = 'Approved sample-owner/evil. It is listed now.';
    const sig = await signNotice('me-notice:1010', notice);

    const html = await (await browser.fetch(`/admin?${new URLSearchParams({ notice, sig }).toString()}`)).text();

    expect(shownNotice(html)).toBeNull();
  });

  test('a notice signed the way /admin has always signed them still shows, so links made before keep working', async () => {
    const browser = await signedIn('sample-admin');
    const notice = `Approved ${HARBOR}. It is listed now.`;
    // HMAC-SHA256 of "admin-notice:" and the notice, keyed with AUTH_SECRET,
    // in base64url: the signature /admin's forms have always sent.
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(env.AUTH_SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`admin-notice:${notice}`)));
    const sig = btoa(String.fromCharCode(...mac)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

    const html = await (await browser.fetch(`/admin?${new URLSearchParams({ notice, sig }).toString()}`)).text();

    expect(shownNotice(html)).toContain(notice);
  });

  test('listing one by hand lists it from its policy, and the list shows it', async () => {
    const browser = await signedIn('sample-admin');

    const html = await back(
      browser,
      await browser.post('/admin', {
        action: 'add',
        repo: BUNDLER,
        url: `https://github.com/${BUNDLER}/blob/main/CONTRIBUTING.md`,
        quote: 'AI help is fine. Write the PR description yourself.',
        tier: 'allows_with_conditions',
        tags: 'contribution welcome, help wanted',
      }),
    );

    expect(html).toContain(`Listed ${BUNDLER} from its AI policy.`);
    expect(await getProject(env.DB, BUNDLER)).toMatchObject({
      status: 'approved',
      source: 'policy',
      settings: { tags: ['contribution welcome', 'help wanted'] },
    });
  });

  test('a policy of several lines listed by hand is kept with each line break as LF', async () => {
    const browser = await signedIn('sample-admin');

    const html = await back(
      browser,
      await browser.post('/admin', {
        action: 'add',
        repo: BUNDLER,
        url: `https://github.com/${BUNDLER}/blob/main/CONTRIBUTING.md`,
        quote: 'AI help is fine.\r\n\r\nWrite the PR description yourself.',
        tier: 'allows_with_conditions',
        tags: 'help wanted',
      }),
    );

    expect(html).toContain(`Listed ${BUNDLER} from its AI policy.`);
    expect(await getProject(env.DB, BUNDLER)).toMatchObject({
      policy: { quote: 'AI help is fine.\n\nWrite the PR description yourself.' },
    });
  });

  test('listing a listed repo again by hand changes its policy and tags, and keeps the settings the form has no field for', async () => {
    const browser = await signedIn('sample-admin');
    await createProject(
      env.DB,
      {
        repo: BUNDLER,
        status: 'approved',
        source: 'policy',
        policy: { quote: 'AI help is fine.', url: `https://github.com/${BUNDLER}/blob/main/CONTRIBUTING.md`, tier: 'allows_with_conditions' },
        settings: { tags: ['contribution welcome'], prMode: 'automatic', agentNotes: 'Write the description yourself.' },
        addedBy: 1010,
      },
      Date.now(),
    );

    const html = await back(
      browser,
      await browser.post('/admin', {
        action: 'add',
        repo: BUNDLER,
        url: `https://github.com/${BUNDLER}/blob/main/AGENTS.md`,
        quote: 'Agents are welcome.',
        tier: 'invites_agents',
        tags: 'help wanted',
      }),
    );

    expect(html).toContain(`Updated the listing of ${BUNDLER}.`);
    expect(await getProject(env.DB, BUNDLER)).toMatchObject({
      policy: { quote: 'Agents are welcome.', tier: 'invites_agents' },
      settings: { tags: ['help wanted'], prMode: 'automatic', agentNotes: 'Write the description yourself.' },
    });
  });

  test('blocking a donor by login, and unblocking them', async () => {
    const browser = await signedIn('sample-admin');
    await savePerson(env.DB, { githubId: 1001, login: 'priya' }, Date.now());

    const blocked = await back(browser, await browser.post('/admin', { action: 'block', login: '@priya', reason: 'Spam.' }));
    const block = await getBlock(env.DB, 1001);
    const unblocked = await back(browser, await browser.post('/admin', { action: 'unblock', login: 'priya' }));

    expect(blocked).toContain('Blocked @priya.');
    expect(block).toMatchObject({ reason: 'Spam.', blockedBy: 1010 });
    expect(unblocked).toContain('Unblocked @priya.');
    expect(await getBlock(env.DB, 1001)).toBeNull();
  });
});

describe("maintainers' requests to be removed on /admin", () => {
  const reason = 'We review every pull request by hand now, so please take us off.';

  test("an admin sees who asked, when, and their reason, and removing the repo closes the request, with who asked in the do-not-list's note", async () => {
    const askedAt = Date.now() - 3 * 60 * 60 * 1000;
    await askRemoval(env.DB, { repo: HARBOR, reason, requestedBy: 1008 }, askedAt);
    const browser = await signedIn('sample-admin');

    const page = await (await browser.fetch('/admin')).text();
    const answer = await back(browser, await browser.post('/admin', { action: 'remove', repo: HARBOR }));

    expect(page).toContain('removal requests');
    expect(page).toContain('@<!-- -->octo-maintainer<!-- --> · <!-- -->3 hours<!-- --> ago');
    expect(page).toContain(reason);
    expect(page).toContain('Its project is pending, registered by its maintainers.');
    expect(answer).toContain(`Removed ${HARBOR} at its maintainers&#x27; request.`);
    expect(answer).toContain('No requests to be removed.');
    expect(await getWaitingRemoval(env.DB, HARBOR)).toBeNull();
    expect(await getProject(env.DB, HARBOR)).toMatchObject({ status: 'rejected', statusReason: "Removed at its maintainers' request." });
    expect(await getDoNotListEntry(env.DB, HARBOR)).toMatchObject({
      addedBy: 1010,
      reason: `Asked by @octo-maintainer on ${new Date(askedAt).toISOString()}.`,
    });
  });

  test('a registration of a repo whose request to be removed waits says so, and its approval changes nothing', async () => {
    await askRemoval(env.DB, { repo: HARBOR, reason, requestedBy: 1008 }, Date.now());
    const browser = await signedIn('sample-admin');

    const page = await (await browser.fetch('/admin')).text();
    const answer = await back(browser, await browser.post('/admin', { action: 'decide', id: harborId(page), decision: 'approve' }));

    expect(page).toContain('A request to be removed waits for this repo too, so it can&#x27;t be approved while that waits.');
    expect(answer).toContain(`A maintainer of ${HARBOR} asked to have it removed, and that request waits in the admin queue.`);
    expect(await getProject(env.DB, HARBOR)).toMatchObject({ status: 'pending' });
  });

  test('a registration whose repo had a request withdrawn by someone other than its asker says who asked and who withdrew it', async () => {
    await savePerson(env.DB, { githubId: 1002, login: 'kenji' }, Date.now());
    await askRemoval(env.DB, { repo: HARBOR, reason, requestedBy: 1002 }, Date.now() - 60_000);
    await closeRemoval(env.DB, HARBOR, { status: 'withdrawn', by: 1008 }, Date.now());
    const browser = await signedIn('sample-admin');

    const page = await (await browser.fetch('/admin')).text();

    expect(page).toContain('@kenji asked to remove this repo, and @octo-maintainer withdrew the request on ');
  });

  test('a registration shows the first five requests withdrawn by someone other than their asker, and counts the rest', async () => {
    await savePerson(env.DB, { githubId: 1002, login: 'kenji' }, Date.now());
    const t0 = Date.now() - 60 * 60_000;
    for (let i = 0; i < 6; i++) {
      await askRemoval(env.DB, { repo: HARBOR, reason, requestedBy: 1002 }, t0 + 2 * i * 60_000);
      await closeRemoval(env.DB, HARBOR, { status: 'withdrawn', by: 1008 }, t0 + (2 * i + 1) * 60_000);
    }
    const browser = await signedIn('sample-admin');

    const page = await (await browser.fetch('/admin')).text();

    expect(page.match(/@kenji asked to remove this repo, and @octo-maintainer withdrew the request on /g)).toHaveLength(5);
    expect(page).toContain('Someone other than the one who asked withdrew 1 more request to remove this repo.');
  });

  test("someone who isn't an admin sees no request, and their form removes nothing", async () => {
    await askRemoval(env.DB, { repo: HARBOR, reason, requestedBy: 1008 }, Date.now());
    const maintainer = await signedIn('octo-maintainer');

    const page = await maintainer.fetch('/admin');
    const html = await page.text();
    const answer = await maintainer.post('/admin', { action: 'remove', repo: HARBOR });

    expect(page.status).toBe(404);
    expect(html).not.toContain(reason);
    expect(answer.status).toBe(404);
    expect(await getWaitingRemoval(env.DB, HARBOR)).toMatchObject({ reason });
    expect(await getDoNotListEntry(env.DB, HARBOR)).toBeNull();
  });
});

describe('pauses and policy changes on /admin', () => {
  const OLD = {
    quote: 'Agents are welcome on every issue.',
    url: `https://github.com/${BUNDLER}/blob/main/AGENTS.md`,
    tier: 'invites_agents',
  } as const;
  const NEW = {
    quote: 'Agents may take issues that a maintainer labeled.',
    url: `https://github.com/${BUNDLER}/blob/main/CONTRIBUTING.md`,
    tier: 'allows_with_conditions',
  } as const;
  const BAN_REASON = 'Its docs now say agent pull requests are not welcome.';
  const facts = () => ({ stars: 10, createdAt: Date.now() - 86_400_000, pushedAt: Date.now(), ownerCreatedAt: Date.now() - 86_400_000 });

  /** BUNDLER listed from its policy, as the crawler lists a find. */
  async function listed(): Promise<void> {
    await savePerson(env.DB, { githubId: 1010, login: 'sample-admin' }, Date.now());
    await createProject(
      env.DB,
      { repo: BUNDLER, status: 'approved', source: 'policy', policy: OLD, settings: { tags: ['help wanted'] }, addedBy: 1010 },
      Date.now(),
    );
  }

  /** BUNDLER paused by Good First Token, as the sync or the crawler pauses it. */
  async function pausedByUs(): Promise<void> {
    await listed();
    await setProjectStatus(env.DB, BUNDLER, { status: 'paused', reason: BAN_REASON, changedBy: null }, Date.now());
  }

  /** The queue item ID in the form of BUNDLER's item, whose ID starts with `prefix`. */
  function idOf(html: string, prefix: string): string {
    const id = new RegExp(`name="id" value="(${prefix}_[\\w-]+)"`).exec(html)?.[1];
    if (!id) throw new Error(`the page has no ${prefix} form`);
    return id;
  }

  /** The HTML of one section of the queue, by its label. */
  function sectionOf(html: string, label: string): string {
    const start = html.indexOf(`aria-label="${label}"`);
    if (start < 0) throw new Error(`the page has no ${label} section`);
    return html.slice(start, html.indexOf('</section>', start));
  }

  /** What the sync leaves when GitHub shows the repo archived. */
  async function delist(): Promise<void> {
    await env.DB.prepare(
      'INSERT INTO issue_syncs (project, delisted, delisted_at, repos_read_at) VALUES (?, ?, ?, ?)',
    )
      .bind(BUNDLER, `${BUNDLER} is archived on GitHub.`, Date.now() - 3_600_000, Date.now() - 60_000)
      .run();
  }

  test('a pause Good First Token made shows with its reason, and resuming it makes the project approved again', async () => {
    await pausedByUs();
    const browser = await signedIn('sample-admin');

    const html = await (await browser.fetch('/admin')).text();
    const answer = await back(browser, await browser.post('/admin', { action: 'decide', id: idOf(html, 'pause'), decision: 'approve' }));

    expect(html).toContain('aria-label="paused by Good First Token"');
    expect(html).toContain(BAN_REASON);
    expect(answer).toContain(`Resumed ${BUNDLER}. Status: approved.`);
    expect(answer).toContain('No pauses waiting.');
    expect(await getProject(env.DB, BUNDLER)).toMatchObject({ status: 'approved' });
  });

  test('resuming the pause of a delisted project says the page stays gone', async () => {
    await pausedByUs();
    await delist();
    const browser = await signedIn('sample-admin');
    const id = idOf(await (await browser.fetch('/admin')).text(), 'pause');

    const answer = await back(browser, await browser.post('/admin', { action: 'decide', id, decision: 'approve' }));

    expect(answer).toContain(`Resumed ${BUNDLER}. ${BUNDLER} is archived on GitHub. It stays off the site while GitHub shows it this way, and the next sync pauses it again.`);
    expect(answer).not.toContain('Status: approved.');
  });

  test('keeping a pause needs a reason, and with one the project stays paused as the admin\'s own pause', async () => {
    await pausedByUs();
    const browser = await signedIn('sample-admin');
    const id = idOf(await (await browser.fetch('/admin')).text(), 'pause');

    const refused = await back(browser, await browser.post('/admin', { action: 'decide', id, decision: 'reject' }));
    const kept = await back(browser, await browser.post('/admin', { action: 'decide', id, decision: 'reject', reason: 'The ban stands.' }));

    expect(refused).toContain('Nothing changed. Keeping it paused needs a reason.');
    expect(refused).toContain(BAN_REASON);
    expect(kept).toContain(`Kept ${BUNDLER} paused, as your pause.`);
    expect(kept).toContain('No pauses waiting.');
    expect(await getProject(env.DB, BUNDLER)).toMatchObject({ status: 'paused', statusReason: 'The ban stands.', statusChangedBy: 1010 });
  });

  test('a pause of a project the sync delisted shows why, and nothing read from its repo', async () => {
    await pausedByUs();
    await delist();
    const browser = await signedIn('sample-admin');

    const html = await (await browser.fetch('/admin')).text();

    expect(html).toContain(`${BUNDLER} is archived on GitHub.`);
    expect(html).toContain('Nothing read from its repo shows here.');
    expect(sectionOf(html, 'paused by Good First Token')).not.toContain(OLD.quote);
  });

  test('a policy change shows the listed policy beside the new one, and approving lists the project from the new policy with the tier confirmed', async () => {
    await listed();
    await addPolicyChange(env.DB, { repo: BUNDLER, facts: facts(), policy: NEW, sources: [], aiSentences: [], moreAiSentences: 0 }, Date.now());
    const browser = await signedIn('sample-admin');

    const html = await (await browser.fetch('/admin')).text();
    const answer = await back(
      browser,
      await browser.post('/admin', { action: 'decide', id: idOf(html, 'pchg'), decision: 'approve', tier: 'invites_agents' }),
    );

    expect(html).toContain('aria-label="policy changes"');
    expect(html).toContain(OLD.quote);
    expect(html).toContain(NEW.quote);
    expect(answer).toContain(`Listed ${BUNDLER} from its new policy.`);
    expect(answer).toContain('No policy changes waiting.');
    expect(await getProject(env.DB, BUNDLER)).toMatchObject({
      status: 'approved',
      policy: { quote: NEW.quote, url: NEW.url, tier: 'invites_agents' },
    });
  });

  test('rejecting a policy change needs a reason, and with one the listing stays as it was', async () => {
    await listed();
    await addPolicyChange(env.DB, { repo: BUNDLER, facts: facts(), policy: NEW, sources: [], aiSentences: [], moreAiSentences: 0 }, Date.now());
    const browser = await signedIn('sample-admin');
    const id = idOf(await (await browser.fetch('/admin')).text(), 'pchg');

    const refused = await back(browser, await browser.post('/admin', { action: 'decide', id, decision: 'reject' }));
    const kept = await back(browser, await browser.post('/admin', { action: 'decide', id, decision: 'reject', reason: 'Not a change.' }));

    expect(refused).toContain('Nothing changed. Keeping the listing needs a reason.');
    expect(kept).toContain(`Kept the listing of ${BUNDLER} as it was.`);
    expect(kept).toContain('No policy changes waiting.');
    expect(await getProject(env.DB, BUNDLER)).toMatchObject({ policy: { quote: OLD.quote, tier: 'invites_agents' } });
  });

  test('a policy change whose docs give no policy can only be rejected', async () => {
    await listed();
    await addPolicyChange(env.DB, { repo: BUNDLER, facts: facts(), policy: null, sources: [], aiSentences: [], moreAiSentences: 0 }, Date.now());
    const browser = await signedIn('sample-admin');

    const html = await (await browser.fetch('/admin')).text();
    const approved = await back(browser, await browser.post('/admin', { action: 'decide', id: idOf(html, 'pchg'), decision: 'approve' }));

    expect(html).toContain('read no policy in its docs now that welcomes AI help.');
    expect(html).not.toContain('List from its new policy');
    expect(approved).toContain('so there is none to list it from.');
    expect(await getProject(env.DB, BUNDLER)).toMatchObject({ policy: { quote: OLD.quote } });
  });

  test('a policy change of a project the sync delisted shows why, and neither policy', async () => {
    await listed();
    await addPolicyChange(env.DB, { repo: BUNDLER, facts: facts(), policy: NEW, sources: [], aiSentences: [], moreAiSentences: 0 }, Date.now());
    await delist();
    const browser = await signedIn('sample-admin');

    const html = await (await browser.fetch('/admin')).text();

    expect(sectionOf(html, 'policy changes')).toContain(`${BUNDLER} is archived on GitHub.`);
    expect(sectionOf(html, 'policy changes')).not.toContain(OLD.quote);
    expect(html).not.toContain(NEW.quote);
  });

  test("someone who isn't an admin can't decide a pause or a policy change", async () => {
    await pausedByUs();
    const admin = await signedIn('sample-admin');
    const id = idOf(await (await admin.fetch('/admin')).text(), 'pause');
    const maintainer = await signedIn('octo-maintainer');

    const answer = await maintainer.post('/admin', { action: 'decide', id, decision: 'approve' });

    expect(answer.status).toBe(404);
    expect(await getProject(env.DB, BUNDLER)).toMatchObject({ status: 'paused' });
  });
});
