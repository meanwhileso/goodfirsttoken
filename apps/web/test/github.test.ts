import { createGitHubFake, type GitHubFake } from '@goodfirsttoken/github-fake';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { GitHubError, gitHubGraphQL, gitHubRest, GitHubUnreachable, gitHubUrls } from '../src/github';

// The GitHub fake answers the URLs the config names. It stands in for the
// global fetch, and throws for any other URL, so nothing reaches the network.
let github: GitHubFake;

beforeEach(() => {
  github = createGitHubFake({ apiUrl: env.GH_API_URL, webUrl: env.GH_WEB_URL });
  vi.stubGlobal('fetch', github.fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

interface Repo {
  full_name: string;
  permissions: { admin: boolean; maintain: boolean; push: boolean; pull: boolean };
}

test('a REST call reaches the configured GitHub as the person whose token it carries', async () => {
  const priya = github.tokenFor('priya');
  const maintainer = github.tokenFor('octo-maintainer');

  const asDonor = await gitHubRest<Repo>(priya, 'GET', '/repos/meanwhileso/goodfirsttoken');
  const asMaintainer = await gitHubRest<Repo>(maintainer, 'GET', '/repos/meanwhileso/goodfirsttoken');

  expect(asDonor.permissions).toMatchObject({ admin: false, maintain: false, push: false, pull: true });
  expect(asMaintainer.permissions).toMatchObject({ admin: true, maintain: true, push: true });
  expect(github.calls.map((call) => [call.operation, call.login])).toEqual([
    ['GET /repos/{owner}/{repo}', 'priya'],
    ['GET /repos/{owner}/{repo}', 'octo-maintainer'],
  ]);
});

test('a GraphQL call reaches the configured GitHub as the person whose token it carries', async () => {
  const kenji = github.tokenFor('kenji');

  const result = await gitHubGraphQL<{ repository: { file: { text: string } | null } }>(
    kenji,
    `query ($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        file: object(expression: "HEAD:CONTRIBUTING.md") { ... on Blob { text } }
      }
    }`,
    { owner: 'sample-owner', name: 'sample-harbor' },
  );

  expect(result.errors).toEqual([]);
  expect(result.data?.repository.file?.text).toContain('AI help is welcome');
  expect(github.calls).toEqual([expect.objectContaining({ operation: 'query repository', login: 'kenji' })]);
});

// A deploy that leaves a setting unset passes an empty string, or nothing.
test.each([
  ['empty', (name: 'GH_API_URL' | 'GH_WEB_URL') => void (env[name] = '')],
  ['missing', (name: 'GH_API_URL' | 'GH_WEB_URL') => void Reflect.deleteProperty(env, name)],
])('with the GitHub URLs %s, calls go to GitHub itself', async (_, unset) => {
  const configured = { api: env.GH_API_URL, web: env.GH_WEB_URL };
  unset('GH_API_URL');
  unset('GH_WEB_URL');
  try {
    const real = createGitHubFake({ apiUrl: 'https://api.github.com', webUrl: 'https://github.com' });
    vi.stubGlobal('fetch', real.fetch);

    await gitHubRest(real.tokenFor('priya'), 'GET', '/repos/meanwhileso/goodfirsttoken');

    expect(real.calls.map((call) => call.url)).toEqual(['https://api.github.com/repos/meanwhileso/goodfirsttoken']);
    expect(gitHubUrls()).toEqual({ api: 'https://api.github.com', web: 'https://github.com' });
  } finally {
    env.GH_API_URL = configured.api;
    env.GH_WEB_URL = configured.web;
  }
});

test("GitHub's refusal comes back as an error with its status and message", async () => {
  const priya = github.tokenFor('priya');

  const call = gitHubRest(priya, 'POST', '/repos/meanwhileso/goodfirsttoken/labels', { name: 'mine' });

  await expect(call).rejects.toThrow(GitHubError);
  await expect(call).rejects.toMatchObject({ status: 404, message: 'Not Found' });
});

test('a call that gets no answer, like the Workers runtime\'s plain "Network connection lost.", comes back as GitHubUnreachable with the failure as its cause', async () => {
  const lost = new Error('Network connection lost.');
  vi.stubGlobal('fetch', () => Promise.reject(lost));
  const priya = github.tokenFor('priya');

  for (const call of [
    gitHubRest(priya, 'GET', '/repos/meanwhileso/goodfirsttoken'),
    gitHubGraphQL(priya, 'query { viewer { login } }'),
  ]) {
    await expect(call).rejects.toThrow(GitHubUnreachable);
    await expect(call).rejects.toMatchObject({ cause: lost });
    await expect(call).rejects.not.toBeInstanceOf(GitHubError);
  }
});
