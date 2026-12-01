import type { RequestStatus } from '@goodfirsttoken/core';

// The words for a person's requests on /me, which the page and /me.md share
// (docs/specs/add-a-repo.md, under Requesting a repo). The longer words for
// each status are core's REQUEST_STATUS_WORDS, as request_repo says them. It
// imports no server code, so the page can use it.

/** Each status as the page names it. */
export const REQUEST_STATUS_NAMES: Record<RequestStatus, string> = {
  listed: 'listed',
  paused: 'paused',
  not_listed: 'not listed yet',
};

/** What a blocked donor's requests say in place of Withdraw. */
export const BLOCKED_REQUESTS = "Your account can't make requests.";

/** What the section says, on /me and in /me.md, when the requests can't be read. */
export const REQUESTS_UNREADABLE = "Your requests can't be read right now. Load the page again in a minute.";

/** How an agent takes a request back, in /me.md. */
export const WITHDRAW_BY_AGENT = 'To take one back, call `request_repo` with the repo and `withdraw: true`.';

/** A day in UTC, like `Nov 3`, as the request's row shows when it was asked. */
export function askedOn(time: number): string {
  return new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
