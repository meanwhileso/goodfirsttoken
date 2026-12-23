import type { GitHubFake } from '@goodfirsttoken/github-fake';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createProject, savePerson, setProjectStatus } from '../../src/db';
import { Browser, ORIGIN, signIn, startGitHub } from '../auth/helpers';
import { emptyDatabase } from '../db/helpers';
import { emptyKv } from '../mcp/helpers';

// The projects a person registered, on /me and /me.md (docs/specs/add-a-repo.md,
// under /me). The people and repos are the GitHub fake's sample data.
// sample-maintainer and kenji each register projects, and priya has
// registered none.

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

/** Registers the repo for the person, as a project waiting for review, at `now`. */
async function register(person: { githubId: number }, repo: string, now: number, source: 'registered' | 'policy' = 'registered'): Promise<void> {
  await createProject(
    env.DB,
    {
      repo,
      status: 'pending',
      source,
      policy: source === 'policy' ? { quote: 'Pull requests written with coding agents are welcome.', url: `https://github.com/${repo}/blob/main/CONTRIBUTING.md`, tier: 'allows_with_conditions' as const } : null,
      settings: { tags: ['help wanted'] },
      addedBy: person.githubId,
    },
    now,
  );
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

async function site(person: typeof PRIYA): Promise<Browser> {
  const browser = new Browser();
  await signIn(browser, github, person.login);
  return browser;
}

/** The section's HTML, from its heading to the end of its section, or null when the page has none. */
function projectsOf(html: string): string | null {
  const start = html.indexOf('Your projects');
  return start === -1 ? null : html.slice(start, html.indexOf('</section>', start));
}

describe('your projects on /me', () => {
  test('a registration shows as waiting for review with the day it was registered, then as rejected with its reason once an admin rejects it', async () => {
    await register(MAINTAINER, NOTES, NOON);
    const browser = await site(MAINTAINER);

    const waiting = projectsOf(await page(browser)) ?? '';
    expect(waiting).toContain(NOTES);
    expect(waiting).toContain('waiting for review');
    expect(waiting).toContain('registered Oct 14');
    expect(waiting).not.toContain('Register it again');
    expect(await markdown(browser)).toContain(`${NOTES}: waiting for review, registered Oct 14`);

    await setProjectStatus(env.DB, NOTES, { status: 'rejected', reason: 'No tagged issues yet.', changedBy: ADMIN.githubId }, NOON + 2 * DAY);

    const rejected = projectsOf(await page(browser)) ?? '';
    expect(rejected).toContain('rejected');
    expect(rejected).not.toContain('waiting for review');
    expect(rejected).toContain('No tagged issues yet.');
    expect(rejected).toContain('Oct 16');
    expect(rejected).toContain('Register it again');
    expect(rejected).toContain('href="/maintainers"');
    expect(await markdown(browser)).toContain(`${NOTES}: rejected, "No tagged issues yet.", Oct 16, [settings](${ORIGIN}/${NOTES}/settings). [Register it again](${ORIGIN}/maintainers)`);
  });

  test("a project someone else registered doesn't show, and neither does one an admin listed from its policy", async () => {
    await register(MAINTAINER, NOTES, NOON);
    await register(KENJI, PARSER, NOON);
    await register(MAINTAINER, APP, NOON, 'policy');

    const browser = await site(KENJI);
    const section = projectsOf(await page(browser)) ?? '';
    expect(section).toContain(PARSER);
    expect(section).not.toContain(NOTES);
    expect(section).not.toContain(APP);
    const text = await markdown(browser);
    expect(text).toContain(PARSER);
    expect(text).not.toContain(NOTES);

    const other = await site(MAINTAINER);
    const mine = projectsOf(await page(other)) ?? '';
    expect(mine).toContain(NOTES);
    expect(mine).not.toContain(PARSER);
    expect(mine).not.toContain(APP);
  });

  test('with no registration the section is left out, on the page and in /me.md', async () => {
    await register(MAINTAINER, NOTES, NOON);
    const browser = await site(PRIYA);

    expect(projectsOf(await page(browser))).toBeNull();
    expect(await markdown(browser)).not.toContain('Your projects');
  });

  test('the newest registration is first', async () => {
    await register(MAINTAINER, NOTES, NOON);
    await register(MAINTAINER, PARSER, NOON + DAY);
    await register(MAINTAINER, APP, NOON + 2 * DAY);
    const browser = await site(MAINTAINER);

    const section = projectsOf(await page(browser)) ?? '';
    expect(section.indexOf(APP)).toBeLessThan(section.indexOf(PARSER));
    expect(section.indexOf(PARSER)).toBeLessThan(section.indexOf(NOTES));
    const text = await markdown(browser);
    expect(text.indexOf(APP)).toBeLessThan(text.indexOf(NOTES));
  });

  test('they are newest first by the day shown: when a project got its status, not when it was registered', async () => {
    await register(MAINTAINER, NOTES, NOON);
    await register(MAINTAINER, PARSER, NOON + 4 * DAY);
    await setProjectStatus(env.DB, NOTES, { status: 'rejected', reason: 'No tagged issues yet.', changedBy: ADMIN.githubId }, NOON + 10 * DAY);
    const browser = await site(MAINTAINER);

    const section = projectsOf(await page(browser)) ?? '';

    expect(section.indexOf(NOTES)).toBeLessThan(section.indexOf(PARSER));
    const text = await markdown(browser);
    expect(text.indexOf(NOTES)).toBeLessThan(text.indexOf(PARSER));
  });

  test("when the projects can't be read, the section says so in a line and the rest of /me shows", async () => {
    await register(MAINTAINER, NOTES, NOON);
    const browser = await site(MAINTAINER);
    const prepare = env.DB.prepare.bind(env.DB);
    vi.spyOn(env.DB, 'prepare').mockImplementation((sql: string) => {
      if (sql.includes('p.added_by')) throw new Error('D1 is down.');
      return prepare(sql);
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const html = await page(browser);

    expect(projectsOf(html)).toContain('Your projects can&#x27;t be read right now. Load the page again in a minute.');
    expect(html).toContain('connected agents');
    expect(html).toContain('interests');
    expect(await markdown(browser)).toContain("Your projects can't be read right now. Load the page again in a minute.");
  });

  test("an approved or paused project links to its project page, with who paused it and why, and one waiting for review has no link", async () => {
    await register(MAINTAINER, NOTES, NOON);
    await register(MAINTAINER, PARSER, NOON + DAY);
    await register(MAINTAINER, APP, NOON + 2 * DAY);
    await setProjectStatus(env.DB, PARSER, { status: 'approved', reason: null, changedBy: ADMIN.githubId }, NOON + 3 * DAY);
    await setProjectStatus(env.DB, APP, { status: 'approved', reason: null, changedBy: ADMIN.githubId }, NOON + 3 * DAY);
    await setProjectStatus(env.DB, APP, { status: 'paused', reason: 'Taking a break.', changedBy: MAINTAINER.githubId }, NOON + 4 * DAY);
    const browser = await site(MAINTAINER);

    const section = projectsOf(await page(browser)) ?? '';

    expect(section).toContain(`href="${ORIGIN}/${PARSER}"`);
    expect(section).toContain(`href="${ORIGIN}/${APP}"`);
    expect(section).not.toContain(`href="${ORIGIN}/${NOTES}"`);
    expect(section).toContain('Taking a break.');
    expect(section).toContain('by @sample-maintainer');
    const text = await markdown(browser);
    expect(text).toContain(`[${APP}](${ORIGIN}/${APP}): paused, "Taking a break." by @sample-maintainer, Oct 18`);
    expect(text).toContain(`[${PARSER}](${ORIGIN}/${PARSER}): approved, Oct 17`);
  });
});
