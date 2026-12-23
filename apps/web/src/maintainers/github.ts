import { siteOrigin } from '../auth/settings';
import { RepoFailed } from '../crawl/reads';
import { GitHubError, GitHubUnreachable } from '../github';

// What the maintainers' forms, /maintainers/add and a project's settings
// page, say when GitHub can't answer, and the check each post starts with.

/** What the page says when a call to GitHub failed. Any other error is thrown again. */
export function gitHubFailure(error: unknown): string {
  if (error instanceof GitHubError && error.status === 401) {
    return 'GitHub no longer takes the token this site holds for you. Sign out and in again.';
  }
  if (error instanceof GitHubError || error instanceof GitHubUnreachable || error instanceof RepoFailed) {
    return "GitHub didn't answer. Try again in a minute.";
  }
  throw error;
}

/** What the page says when GitHub wouldn't create the goodfirsttoken label, after GitHub's own message. */
export function labelRefused(gitHubMessage: string): string {
  return `${gitHubMessage} Create the goodfirsttoken label on GitHub, or pick another tag.`;
}

/** The refusal for a form sent from another site, or null when it came from this one. */
export function refuseOtherOrigin(request: Request): Response | null {
  if (request.headers.get('origin') === siteOrigin(request)) return null;
  return new Response('Refused: this form was sent from another site.\n', {
    status: 403, headers: { 'cache-control': 'no-store' },
  });
}
