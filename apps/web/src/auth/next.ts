// Where a sign-in comes back to, with no imports, so pages can use it.
//
// `POST /auth/sign-in` and `/sign-in` take an optional `next`. It is used
// only when, as sent, it is exactly one of three paths, each for a repo.
// Anything else is dropped, and sign-in lands on /me as it always did, so
// `next` can never send someone to another site or to a page of ours it
// wasn't made for.

const OWNER = '[A-Za-z0-9-]{1,39}';
const REPO = '[A-Za-z0-9._-]{1,100}';

const REQUEST = new RegExp(`^/request\\?repo=(${OWNER})/(${REPO})$`);
const ADD = new RegExp(`^/maintainers/add\\?repo=(${OWNER})/(${REPO})$`);
const SETTINGS = new RegExp(`^/(${OWNER})/(${REPO})/settings$`);

/** The longest `next` that can be valid, so a longer value isn't even matched. */
const MAX_LENGTH = 200;

/** The pages sign-in can come back to. */
export type NextPage = 'request' | 'add' | 'settings';

const VERBS: Record<NextPage, string> = { request: 'request', add: 'add', settings: 'manage' };

const PATTERNS: readonly (readonly [NextPage, RegExp])[] = [
  ['request', REQUEST],
  ['add', ADD],
  ['settings', SETTINGS],
];

function parse(next: string): { page: NextPage; repo: string } | null {
  if (next.length > MAX_LENGTH) return null;
  for (const [page, pattern] of PATTERNS) {
    const match = pattern.exec(next);
    const [, owner, repo] = match ?? [];
    if (owner !== undefined && repo !== undefined && repo !== '.' && repo !== '..') {
      return { page, repo: `${owner}/${repo}` };
    }
  }
  return null;
}

/**
 * The `next` a form or a link sent, when it is one of the paths sign-in can
 * come back to, and null otherwise. It is checked as sent, never decoded.
 */
export function checkNext(value: unknown): string | null {
  return typeof value === 'string' && parse(value) !== null ? value : null;
}

/**
 * The `next` for a page and the repo it already checked, as `owner/repo`
 * with a plain slash. Pages that offer sign-in call it, so they never send
 * a form's own spelling of the repo.
 */
export function nextFor(page: NextPage, repo: string): string {
  if (page === 'request') return `/request?repo=${repo}`;
  if (page === 'add') return `/maintainers/add?repo=${repo}`;
  return `/${repo}/settings`;
}

/** The line /sign-in shows for a checked `next`, like "You'll come back to request acme/widgets." */
export function comeBackLine(next: string): string | null {
  const parsed = parse(next);
  return parsed === null ? null : `You'll come back to ${VERBS[parsed.page]} ${parsed.repo}.`;
}

/** /sign-in, with `next` when it is valid, so a failed sign-in can be tried again. */
export function signInPath(next: string | null): string {
  return next === null ? '/sign-in' : `/sign-in?next=${encodeURIComponent(next)}`;
}
