import type { GitHubFake } from './index.ts';

// The browser tests can share a running dev server. Give each run its own
// repos and failures, without resetting the server or changing a user's repo.
export function registrationFixtures() {
  const runs = new Map<string, Map<string, number>>();
  return {
    start(fake: GitHubFake) {
      const prefix = `sample-owner/${crypto.randomUUID().slice(0, 8)}-`;
      const repos = new Map<string, number>();
      for (const name of ['tiny-lib', 'no-pulls', 'no-label', 'try-again', 'try-layout']) {
        const repo = prefix + name;
        repos.set(repo, fake.createRepo(repo, { admins: ['sample-maintainer'] }));
      }
      fake.commitFiles(prefix + 'tiny-lib', {
        'CONTRIBUTING.md': 'Disclose AI help with an Assisted-by: trailer. Write the PR description yourself.',
      }, 'sample-maintainer');
      const closed = fake.state.repos[prefix + 'no-pulls'];
      if (closed) closed.hasPullRequests = false;
      runs.set(prefix, repos);
      return { prefix };
    },
    stop(fake: GitHubFake, prefix: string) {
      for (const [repo, id] of runs.get(prefix) ?? []) {
        if (fake.state.repos[repo]?.id === id) fake.deleteRepo(repo);
      }
      runs.delete(prefix);
    },
    refusal(method: string, path: string) {
      for (const prefix of runs.keys()) {
        const base = '/api/repos/' + prefix;
        if (path === base + 'unavailable') return new Response(null, { status: 503 });
        if (path === base + 'expired') return new Response(null, { status: 401 });
        if (method === 'POST' && path === base + 'no-label/labels') {
          return Response.json({ message: 'The organization restricts OAuth apps.' }, { status: 403 });
        }
      }
      return null;
    },
  };
}
