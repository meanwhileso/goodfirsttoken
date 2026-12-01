// The small words /request and /request.md share, with no imports, so the
// page can use them in the browser.

/** The date a request was made, as the page says it: `Nov 3`, in UTC. */
export function askedOn(time: number): string {
  return new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const DAY = 86_400_000;

/** How long before `now` a repo was last pushed, like `pushed 2 days ago`. */
export function pushedAgo(now: number, pushedAt: number): string {
  const days = Math.max(0, Math.floor((now - pushedAt) / DAY));
  if (days < 1) return 'pushed today';
  if (days < 60) return `pushed ${String(days)} ${days === 1 ? 'day' : 'days'} ago`;
  const months = Math.floor(days / 30);
  if (months < 24) return `pushed ${String(months)} months ago`;
  return `pushed ${String(Math.floor(days / 365))} years ago`;
}

/** A repo's stars and last push, like `★ 312 · pushed 2 days ago`. */
export function repoFacts(now: number, stars: number, pushedAt: number | null): string {
  const starred = `★ ${stars.toLocaleString('en-US')}`;
  return pushedAt === null ? starred : `${starred} · ${pushedAgo(now, pushedAt)}`;
}
