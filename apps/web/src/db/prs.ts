import {
  agentName,
  commitSha,
  count,
  githubId,
  githubLogin,
  id,
  issueRef,
  mustParse,
  prRecordSchema,
  prRefSchema,
  prStateSchema,
  repoName,
  type PrRecord,
  type PrRef,
  type PrState,
} from '@goodfirsttoken/core';
import { tally, type TallyScope } from './leaderboard';
import { checkTime, joinIssue, prFromColumns, splitIssue } from './shared';
import { SHOWN } from './shown';
import { HAS_PAGE } from './waiting';

// The prs table: the PR opened for each claim, followed until it merges or
// closes.

interface PrRow {
  claim_id: string;
  repo: string;
  number: number;
  url: string;
  state: string;
  opened_at: number;
  merged_at: number | null;
  closed_at: number | null;
}

function toPr(row: PrRow): PrRecord {
  return mustParse(
    prRecordSchema,
    {
      claimId: row.claim_id,
      pr: prFromColumns(row.repo, row.number, row.url),
      state: row.state,
      openedAt: row.opened_at,
      mergedAt: row.merged_at,
      closedAt: row.closed_at,
    },
    'PR',
  );
}

function samePr(repo: string, number: number, pr: PrRef): boolean {
  return repo.toLowerCase() === pr.repo.toLowerCase() && number === pr.number;
}

function name(repo: string, number: number): string {
  return `${repo}#${String(number)}`;
}

/**
 * Records the PR opened for a claim, as open. The PR must be the one the
 * claim records, once it records one. A claim has one PR, so recording the
 * same PR again keeps the first record, and a different one is refused. A PR
 * recorded for another claim is refused too.
 */
export async function addPr(
  db: D1Database,
  added: { claimId: string; pr: PrRef; openedAt: number },
): Promise<PrRecord> {
  const record = mustParse(
    prRecordSchema,
    { ...added, state: 'open', mergedAt: null, closedAt: null },
    'PR',
  );
  const { claimId, pr } = record;
  // The claim's own PR is checked in the same statement as the insert, and
  // saveClaim checks this table the same way, so the two always agree.
  const inserted = await db
    .prepare(
      `INSERT INTO prs (claim_id, repo, number, url, state, opened_at, merged_at, closed_at)
       SELECT ?1, ?2, ?3, ?4, 'open', ?5, NULL, NULL
       WHERE EXISTS (SELECT 1 FROM claims WHERE id = ?1
         AND (pr_number IS NULL OR (pr_repo = ?2 AND pr_number = ?3)))
       ON CONFLICT DO NOTHING
       RETURNING *`,
    )
    .bind(claimId, pr.repo, pr.number, pr.url, record.openedAt)
    .first<PrRow>();
  if (inserted !== null) return toPr(inserted);

  // Nothing was inserted. Find out why.
  const claim = await db
    .prepare('SELECT pr_repo, pr_number FROM claims WHERE id = ?')
    .bind(claimId)
    .first<{ pr_repo: string | null; pr_number: number | null }>();
  if (claim === null) throw new Error(`There is no claim ${claimId}.`);
  if (claim.pr_repo !== null && claim.pr_number !== null && !samePr(claim.pr_repo, claim.pr_number, pr)) {
    throw new Error(
      `Claim ${claimId} records ${name(claim.pr_repo, claim.pr_number)}. It can't take ${name(pr.repo, pr.number)}.`,
    );
  }
  const stored = await getPr(db, claimId);
  if (stored === null) {
    const owner = await db
      .prepare('SELECT claim_id FROM prs WHERE repo = ? AND number = ?')
      .bind(pr.repo, pr.number)
      .first<{ claim_id: string }>();
    throw new Error(`${name(pr.repo, pr.number)} is already recorded for claim ${owner?.claim_id ?? 'another claim'}.`);
  }
  if (!samePr(stored.pr.repo, stored.pr.number, pr)) {
    throw new Error(
      `Claim ${claimId} already has ${name(stored.pr.repo, stored.pr.number)}. It can't take ${name(pr.repo, pr.number)}.`,
    );
  }
  return stored;
}

/** The claim's PR, or null when it has none. */
export async function getPr(db: D1Database, claimId: string): Promise<PrRecord | null> {
  const row = await db
    .prepare('SELECT * FROM prs WHERE claim_id = ?')
    .bind(mustParse(id, claimId, 'claimId'))
    .first<PrRow>();
  return row === null ? null : toPr(row);
}

/**
 * Records the state GitHub shows for a claim's PR at `at`. Its times change
 * only when its state does, and a merged PR stays merged. Reopening a closed
 * PR clears its close time, and its offer, so a session offers how it ends
 * next. GitHub's clock and ours can differ, so a time before the PR opened
 * counts as the time it opened. A PR recorded closed without merging has
 * its issue due to be read again, until rereadDone says it was. Null when
 * the claim has no PR.
 */
export async function setPrState(
  db: D1Database,
  claimId: string,
  state: PrState,
  at: number,
): Promise<PrRecord | null> {
  const next = mustParse(prStateSchema, state, 'state');
  const time = checkTime(at, 'at');
  const current = await getPr(db, claimId);
  if (current === null || current.state === next || current.state === 'merged') return current;
  const when = Math.max(time, current.openedAt);
  const updated = mustParse(
    prRecordSchema,
    {
      ...current,
      state: next,
      mergedAt: next === 'merged' ? when : null,
      closedAt: next === 'open' ? null : when,
    },
    'PR',
  );
  // Only from the state just read, so a change that landed since then wins.
  const row = await db
    .prepare(
      `UPDATE prs SET state = ?1, merged_at = ?2, closed_at = ?3, reread_due = CASE WHEN ?1 = 'closed' THEN 1 ELSE 0 END,
         reread_failed_at = NULL, offered_at = CASE WHEN ?1 = 'open' THEN NULL ELSE offered_at END
       WHERE claim_id = ?4 AND state = ?5 RETURNING *`,
    )
    .bind(updated.state, updated.mergedAt, updated.closedAt, current.claimId, current.state)
    .first<PrRow>();
  return row === null ? getPr(db, current.claimId) : toPr(row);
}

/**
 * Whether `pr` is the PR of a claim on `issue`, like `owner/name#12`, and
 * still open here, so the PR job follows it and tells that issue's room
 * when it closes. A claim's PR is followed in its own issue's room only.
 */
export async function isOpenClaimPr(db: D1Database, pr: PrRef, issue: string): Promise<boolean> {
  const { repo, number } = splitIssue(issue);
  const row = await db
    .prepare(
      `SELECT 1 AS found FROM prs p JOIN claims c ON c.id = p.claim_id
       WHERE p.repo = ? AND p.number = ? AND p.state = 'open' AND c.issue_repo = ? AND c.issue_number = ?`,
    )
    .bind(mustParse(repoName, pr.repo, 'pr.repo'), pr.number, repo, number)
    .first<{ found: number }>();
  return row !== null;
}

/**
 * The claims on `issue`, like `owner/name#12`, whose own PR is among `prs`
 * and recorded closed without merging, each with its PR, for a read that
 * found those PRs open on GitHub.
 */
export async function listReopenedClaimPrs(
  db: D1Database,
  prs: readonly PrRef[],
  issue: string,
): Promise<{ claimId: string; pr: PrRef }[]> {
  if (prs.length === 0) return [];
  const { repo, number } = splitIssue(issue);
  const found = prs.map((pr) => ({ repo: mustParse(repoName, pr.repo, 'pr.repo'), number: pr.number }));
  const { results } = await db
    .prepare(
      `SELECT p.claim_id, p.repo, p.number, p.url FROM json_each(?1) j
       JOIN prs p ON p.repo = json_extract(j.value, '$.repo') AND p.number = json_extract(j.value, '$.number')
       JOIN claims c ON c.id = p.claim_id
       WHERE p.state = 'closed' AND c.issue_repo = ?2 AND c.issue_number = ?3
       ORDER BY p.claim_id`,
    )
    .bind(JSON.stringify(found), repo, number)
    .all<{ claim_id: string; repo: string; number: number; url: string }>();
  return results.map((row) => ({
    claimId: mustParse(id, row.claim_id, 'claimId'),
    pr: mustParse(prRefSchema, prFromColumns(row.repo, row.number, row.url), 'pr'),
  }));
}

/**
 * The own PRs, in any state, of the claims on `issue`, like
 * `owner/name#12`, each as it was recorded, whose project and number are
 * among `found`. A claim's PR is in its project's code repo, so the two
 * name one PR, whatever that repo was called when the PR was recorded.
 */
export async function listRecordedClaimPrs(
  db: D1Database,
  found: readonly { project: string; number: number }[],
  issue: string,
): Promise<{ project: string; pr: PrRef }[]> {
  if (found.length === 0) return [];
  const { repo, number } = splitIssue(issue);
  const among = found.map((pr) => ({ project: mustParse(repoName, pr.project, 'project'), number: pr.number }));
  const { results } = await db
    .prepare(
      `SELECT c.project, p.repo, p.number, p.url FROM claims c JOIN prs p ON p.claim_id = c.id
       JOIN json_each(?1) j ON c.project = json_extract(j.value, '$.project') AND p.number = json_extract(j.value, '$.number')
       WHERE c.issue_repo = ?2 AND c.issue_number = ?3
       ORDER BY p.claim_id`,
    )
    .bind(JSON.stringify(among), repo, number)
    .all<{ project: string; repo: string; number: number; url: string }>();
  return results.map((row) => ({
    project: mustParse(repoName, row.project, 'project'),
    pr: mustParse(prRefSchema, prFromColumns(row.repo, row.number, row.url), 'pr'),
  }));
}

/** What one read of a claim's open PR's reviews and conversation covered. */
export interface ReviewsRead {
  claimId: string;
  /** Every review GitHub counts on the PR now, pending and dismissed ones left out. */
  reviews: number;
  /**
   * For each review the read took, newest first, how many comments on its
   * lines the read left out: 0 for a review that is neither a maintainer's
   * nor a bot's.
   */
  leftOut: number[];
  /** Every comment GitHub counts in the PR's conversation now. Left out, the read counted none. */
  conversation?: number;
  /** How many of the newest of those the read took. */
  conversationTook?: number;
  /** When the read was made, before its query went to GitHub. */
  readAt: number;
}

/**
 * Adds what the PR job's read of each PR covered to what earlier reads
 * covered, in one statement. The reviews GitHub counts beyond the count the
 * last read kept are new, and are the newest. The new ones the read took
 * count as read, and the comments on lines it left out of those count as
 * left out. A new review the read didn't take is never read, since each
 * read takes the newest reviews. So `reviews_read` is how many of the PR's
 * reviews some read took, and `comments_left_out` how many comments on
 * lines of those no read took. The comments in the conversation count the
 * same way, in `conversation` and `conversation_read`.
 */
export async function setReviewsRead(db: D1Database, read: readonly ReviewsRead[]): Promise<void> {
  if (read.length === 0) return;
  const rows = read.map((row) => ({
    claimId: mustParse(id, row.claimId, 'claimId'),
    reviews: mustParse(count, row.reviews, 'reviews'),
    leftOut: row.leftOut.map((n) => mustParse(count, n, 'leftOut')),
    conversation: mustParse(count, row.conversation ?? 0, 'conversation'),
    conversationTook: mustParse(count, row.conversationTook ?? 0, 'conversationTook'),
    readAt: checkTime(row.readAt, 'readAt'),
  }));
  // SET reads the row as it was, so prs.reviews is the last read's count.
  // The PR job and a check can read the same PR at once, so a read made
  // before the one stored changes nothing.
  await db
    .prepare(
      `UPDATE prs SET
         reviews = r.reviews,
         reviews_read = MIN(r.reviews, prs.reviews_read + MIN(r.took, MAX(0, r.reviews - prs.reviews))),
         comments_left_out = prs.comments_left_out
           + COALESCE((SELECT SUM(e.value) FROM json_each(r.left_out) e WHERE e.key < MAX(0, r.reviews - prs.reviews)), 0),
         conversation = r.conversation,
         conversation_read = MIN(r.conversation,
           prs.conversation_read + MIN(r.conversation_took, MAX(0, r.conversation - prs.conversation))),
         reviews_read_at = r.read_at
       FROM (SELECT json_extract(j.value, '$.claimId') AS claim_id, json_extract(j.value, '$.reviews') AS reviews,
               json_array_length(j.value, '$.leftOut') AS took, json_extract(j.value, '$.leftOut') AS left_out,
               json_extract(j.value, '$.conversation') AS conversation,
               json_extract(j.value, '$.conversationTook') AS conversation_took,
               json_extract(j.value, '$.readAt') AS read_at
             FROM json_each(?) j) r
       WHERE prs.claim_id = r.claim_id AND (prs.reviews_read_at IS NULL OR prs.reviews_read_at <= r.read_at)`,
    )
    .bind(JSON.stringify(rows))
    .run();
}

/**
 * The claims whose PR closed without merging, and whose issue waits to be
 * read again, with the issue: those whose read never failed, oldest close
 * first, then the rest, oldest failure first. So a read that fails each
 * time goes behind the others.
 */
export async function listRereadsDue(db: D1Database): Promise<{ claimId: string; issue: string }[]> {
  // prs_reread_due gives this order, since SQLite puts nulls first.
  const { results } = await db
    .prepare(
      `SELECT p.claim_id, c.issue_repo, c.issue_number FROM prs p JOIN claims c ON c.id = p.claim_id
       WHERE p.reread_due = 1 ORDER BY p.reread_failed_at, p.closed_at, p.claim_id`,
    )
    .all<{ claim_id: string; issue_repo: string; issue_number: number }>();
  return results.map((row) => ({
    claimId: mustParse(id, row.claim_id, 'claimId'),
    issue: mustParse(issueRef, joinIssue(row.issue_repo, row.issue_number), 'issue'),
  }));
}

/**
 * Records that a run's read of the issue of the claim's closed PR didn't
 * land at `now`, so the read waits behind the others.
 */
export async function rereadFailed(db: D1Database, claimId: string, now: number): Promise<void> {
  await db
    .prepare('UPDATE prs SET reread_failed_at = ? WHERE claim_id = ?')
    .bind(checkTime(now), mustParse(id, claimId, 'claimId'))
    .run();
}

/** Records that the issue of the claim's closed PR was read again. */
export async function rereadDone(db: D1Database, claimId: string): Promise<void> {
  await db.prepare('UPDATE prs SET reread_due = 0 WHERE claim_id = ?').bind(mustParse(id, claimId, 'claimId')).run();
}

/**
 * Every PR recorded closed without merging at `since` or later, oldest
 * close first, for the job that reads whether one opened again, or merged.
 */
export async function listClosedPrsSince(db: D1Database, since: number): Promise<PrRecord[]> {
  // prs_by_closed gives the range and the order.
  const { results } = await db
    .prepare("SELECT * FROM prs WHERE closed_at >= ? AND state = 'closed' ORDER BY closed_at, claim_id")
    .bind(checkTime(Math.max(0, since), 'since'))
    .all<PrRow>();
  return results.map(toPr);
}

/** Every PR still open, oldest first, for the job that follows them. */
export async function listOpenPrs(db: D1Database): Promise<PrRecord[]> {
  const { results } = await db
    .prepare("SELECT * FROM prs WHERE state = 'open' ORDER BY opened_at, claim_id")
    .all<PrRow>();
  return results.map(toPr);
}

/** The most of a person's open PRs listOpenPrsOf gives. */
export const OPEN_PRS_LISTED = 50;

/** A person's PR that the prs table has open, with GitHub's count of its reviews at the last read. */
export interface OpenPrOf {
  claimId: string;
  issue: string;
  pr: PrRef;
  /** The reviews GitHub counted on the PR at the last read, pending and dismissed ones left out. */
  reviews: number;
  /** The comments GitHub counted in the PR's conversation at the last read, anyone's. */
  conversation: number;
  /** The head of the claim's newest checks follow-up, in any state, or null. */
  failedChecksHead: string | null;
  /** The head of the claim's newest conflict follow-up, in any state, or null. */
  conflictHead: string | null;
}

/** A head's SHA as a follow-up's ID gives it, or null for one that isn't. */
function headOf(value: string | null): string | null {
  const parsed = commitSha.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * The person's PRs the prs table has open, oldest first, up to 50, for
 * start_session and my_work to list, so the donor's agent can read each on
 * GitHub with the donor's own account and ask for a check only when one
 * changed. Left out, as for listEndedToOffer: a blocked donor's, one the
 * do-not-list names, and one on a project the sync delisted.
 */
export async function listOpenPrsOf(db: D1Database, person: number): Promise<OpenPrOf[]> {
  const { results } = await db
    .prepare(
      `SELECT p.claim_id, c.issue_repo, c.issue_number, p.repo, p.number, p.url, p.reviews, p.conversation,
         (SELECT f.comment_id FROM follow_ups f WHERE f.claim_id = p.claim_id AND f.kind = 'checks'
           ORDER BY f.read_at DESC, f.rowid DESC LIMIT 1) AS checks_head,
         (SELECT substr(f.comment_id, 1, instr(f.comment_id, ':') - 1) FROM follow_ups f WHERE f.claim_id = p.claim_id
           AND f.kind = 'conflict' ORDER BY f.read_at DESC, f.rowid DESC LIMIT 1) AS conflict_head
       FROM prs p JOIN claims c ON c.id = p.claim_id
       WHERE c.github_id = ? AND p.state = 'open' AND ${SHOWN}
         AND NOT EXISTS (SELECT 1 FROM issue_syncs u WHERE u.project = c.project AND u.delisted IS NOT NULL)
       ORDER BY p.opened_at, p.claim_id LIMIT ?`,
    )
    .bind(mustParse(githubId, person, 'githubId'), OPEN_PRS_LISTED)
    .all<{
      claim_id: string;
      issue_repo: string;
      issue_number: number;
      repo: string;
      number: number;
      url: string;
      reviews: number;
      conversation: number;
      checks_head: string | null;
      conflict_head: string | null;
    }>();
  return results.map((row) => ({
    claimId: mustParse(id, row.claim_id, 'claimId'),
    issue: mustParse(issueRef, joinIssue(row.issue_repo, row.issue_number), 'issue'),
    pr: mustParse(prRefSchema, prFromColumns(row.repo, row.number, row.url), 'pr'),
    reviews: mustParse(count, row.reviews, 'reviews'),
    conversation: mustParse(count, row.conversation, 'conversation'),
    failedChecksHead: headOf(row.checks_head),
    conflictHead: headOf(row.conflict_head),
  }));
}

/** How many PRs opened for a project's claims are open, and how many merged. */
export async function countProjectPrs(db: D1Database, project: string): Promise<{ open: number; merged: number }> {
  const { results } = await db
    .prepare(
      `SELECT prs.state AS state, COUNT(*) AS n FROM prs JOIN claims ON claims.id = prs.claim_id
       WHERE claims.project = ? GROUP BY prs.state`,
    )
    .bind(mustParse(repoName, project, 'project'))
    .all<{ state: string; n: number }>();
  const countOf = (state: PrState) => results.find((row) => row.state === state)?.n ?? 0;
  return { open: countOf('open'), merged: countOf('merged') };
}

/**
 * How many PRs opened for a person's claims are open, by each claim's
 * project, keyed by the project in lower case. A project with none is left
 * out.
 */
export async function countOpenPrsByProject(db: D1Database, person: number): Promise<Map<string, number>> {
  const { results } = await db
    .prepare(
      `SELECT c.project AS project, COUNT(*) AS n FROM prs p JOIN claims c ON c.id = p.claim_id
       WHERE c.github_id = ? AND p.state = 'open' GROUP BY c.project`,
    )
    .bind(mustParse(githubId, person, 'githubId'))
    .all<{ project: string; n: number }>();
  return new Map(results.map((row) => [row.project.toLowerCase(), mustParse(count, row.n, 'n')]));
}

/**
 * The links of a person's open PRs, oldest first, by each claim's project,
 * keyed by the project in lower case, as countOpenPrsByProject counts them.
 * A project with none is left out.
 */
export async function listOpenPrLinksByProject(db: D1Database, person: number): Promise<Map<string, string[]>> {
  const { results } = await db
    .prepare(
      `SELECT c.project AS project, p.url AS url FROM prs p JOIN claims c ON c.id = p.claim_id
       WHERE c.github_id = ? AND p.state = 'open' ORDER BY p.opened_at, p.repo, p.number`,
    )
    .bind(mustParse(githubId, person, 'githubId'))
    .all<{ project: string; url: string }>();
  const links = new Map<string, string[]>();
  for (const row of results) {
    const key = row.project.toLowerCase();
    links.set(key, [...(links.get(key) ?? []), row.url]);
  }
  return links;
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * When the week that holds `now` began: Monday at 00:00 UTC. The
 * leaderboard's week resets then, and so does the homepage's merged this
 * week.
 */
export function startOfWeek(now: number): number {
  const time = checkTime(now);
  const day = new Date(time);
  const midnight = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
  // getUTCDay is 0 on Sunday, so Monday is 1.
  return midnight - ((day.getUTCDay() + 6) % 7) * DAY;
}

/** One person's PRs merged in a time range, for the homepage's ranks. */
export interface Merger {
  githubId: number;
  /** Their login now, from people. */
  login: string;
  /** The agent that did their latest merged PR in the range. */
  agent: string;
  merged: number;
}

/**
 * The people with the most PRs merged that `scope` covers, most first, at
 * most `limit` of them, counted by the leaderboard's tally in
 * ./leaderboard.ts. A PR from a claim on the claimant's own project doesn't
 * count. Blocked donors are left out, and so are PRs the do-not-list names.
 * Ties go to whoever reached the count first, then by login.
 */
async function rankMergers(db: D1Database, scope: TallyScope, limit: number): Promise<Merger[]> {
  const { rows } = await tally(db, 'person', scope, { limit, onlyMerged: true });
  return rows.map((row) => ({
    githubId: mustParse(githubId, Number(row.key), 'githubId'),
    login: mustParse(githubLogin, row.login, 'login'),
    agent: mustParse(agentName, row.agent, 'agent'),
    merged: row.merged,
  }));
}

/**
 * The people with the most PRs merged from `from` up to `until`, most first,
 * at most `limit` of them. A PR counts when it merged in the range, from a
 * claim on someone else's project. Blocked donors are left out, and so is a
 * PR when the do-not-list names its repo, its claim's project or issue
 * repo, or the project's issue repo now. Ties go to whoever reached the
 * count first, then by login.
 */
export async function topMergers(
  db: D1Database,
  { from, until, limit }: { from: number; until: number; limit: number },
): Promise<Merger[]> {
  return rankMergers(db, { range: { from, until } }, limit);
}

/**
 * A project's top helpers: the people with the most PRs merged from claims
 * on it, of all time, most first, at most `limit` of them. The rest is as
 * for topMergers: a claim on the claimant's own project doesn't count,
 * blocked donors are left out, and so are PRs the do-not-list names.
 */
export async function topHelpers(db: D1Database, project: string, limit: number): Promise<Merger[]> {
  return rankMergers(db, { project }, limit);
}

/** A merged PR from a claim, as a project page lists it. */
export interface MergedPr {
  pr: { repo: string; number: number };
  /** The issue the claim was on, like `owner/name#12`. */
  issue: string;
  githubId: number;
  /** The claimant's login now, from people. */
  login: string;
  agent: string;
  mergedAt: number;
}

/**
 * The PRs merged from claims on a project, newest merge first, left out as
 * for topMergers: a blocked donor's, or one the do-not-list names. Work on
 * the claimant's own project is in. `total` is how many there are, and
 * `prs` the first `limit` of them.
 */
export async function listMergedPrs(
  db: D1Database,
  project: string,
  limit: number,
): Promise<{ total: number; prs: MergedPr[] }> {
  const { results } = await db
    .prepare(
      `SELECT p.repo, p.number, p.merged_at, p.claim_id, c.issue_repo, c.issue_number, c.github_id, c.agent,
         pe.login, COUNT(*) OVER () AS total
       FROM claims c
       JOIN prs p ON p.claim_id = c.id
       JOIN people pe ON pe.github_id = c.github_id
       WHERE c.project = ? AND p.state = 'merged' AND ${SHOWN}
       ORDER BY p.merged_at DESC, p.claim_id
       LIMIT ?`,
    )
    .bind(mustParse(repoName, project, 'project'), mustParse(count, limit, 'limit'))
    .all<{
      repo: string;
      number: number;
      merged_at: number;
      claim_id: string;
      issue_repo: string;
      issue_number: number;
      github_id: number;
      agent: string;
      login: string;
      total: number;
    }>();
  return {
    total: mustParse(count, results[0]?.total ?? 0, 'total'),
    prs: results.map((row) => ({
      pr: splitIssue(joinIssue(row.repo, row.number)),
      issue: mustParse(issueRef, joinIssue(row.issue_repo, row.issue_number), 'issue'),
      githubId: mustParse(githubId, row.github_id, 'githubId'),
      login: mustParse(githubLogin, row.login, 'login'),
      agent: mustParse(agentName, row.agent, 'agent'),
      mergedAt: checkTime(row.merged_at, 'mergedAt'),
    })),
  };
}

/** A merged PR as a share card shows it: the issue, the donor by their login now, and the agent. */
export interface MergedOnIssue {
  issue: string;
  login: string;
  agent: string;
}

/**
 * The PR that merged latest from a claim on `issue`, like `owner/name#12`,
 * or null when none did. Left out as for listMergedPrs: a blocked donor's,
 * and one the do-not-list names. So is one on a project without a page, as
 * HAS_PAGE says, so nothing shows from a delisted project's repos.
 */
export async function latestMergedOnIssue(db: D1Database, issue: string): Promise<MergedOnIssue | null> {
  const { repo, number } = splitIssue(issue);
  // The issue's claims through claims_by_issue, each one's PR, person, and
  // project by key. Inside the subquery, p is the project.
  const row = await db
    .prepare(
      `SELECT c.issue_repo, c.issue_number, c.agent, pe.login
       FROM claims c
       JOIN prs p ON p.claim_id = c.id
       JOIN people pe ON pe.github_id = c.github_id
       WHERE c.issue_repo = ? AND c.issue_number = ? AND p.state = 'merged' AND ${SHOWN}
         AND EXISTS (SELECT 1 FROM projects p WHERE p.repo = c.project AND ${HAS_PAGE})
       ORDER BY p.merged_at DESC, p.claim_id
       LIMIT 1`,
    )
    .bind(repo, number)
    .first<{ issue_repo: string; issue_number: number; agent: string; login: string }>();
  if (row === null) return null;
  return {
    issue: mustParse(issueRef, joinIssue(row.issue_repo, row.issue_number), 'issue'),
    login: mustParse(githubLogin, row.login, 'login'),
    agent: mustParse(agentName, row.agent, 'agent'),
  };
}

/** A donor's PR that merged or closed without merging, offered once. */
export interface EndedToOffer {
  claimId: string;
  issue: string;
  pr: PrRef;
  outcome: 'merged' | 'closed';
  /** The agent the claim's latest submit named, or the claim's when it has none. */
  agent: string;
  /** The title of the claim's latest submit, which its PR opened with, or null when it has none. */
  title: string | null;
  closedAt: number;
}

/**
 * The donor's PRs that merged or closed without merging and that no
 * session offered yet, oldest end first. Left out, and left unoffered, as
 * for listMergedPrs: a blocked donor's, and one the do-not-list names. So
 * is one on a project the sync delisted, since nothing cached from its
 * repos goes out. markEndedOffered marks the ones a session offers.
 */
export async function listEndedToOffer(db: D1Database, person: number): Promise<EndedToOffer[]> {
  // The donor's claims through claims_by_person, and each one's PR by key.
  const { results } = await db
    .prepare(
      `SELECT p.claim_id, p.repo, p.number, p.url, p.state, p.closed_at, c.issue_repo, c.issue_number,
         COALESCE(sub.agent, c.agent) AS agent, sub.title
       FROM claims c
       JOIN prs p ON p.claim_id = c.id
       LEFT JOIN submissions sub ON sub.claim_id = p.claim_id
       WHERE c.github_id = ? AND p.state IN ('merged', 'closed') AND p.offered_at IS NULL AND ${SHOWN}
         AND NOT EXISTS (SELECT 1 FROM issue_syncs u WHERE u.project = c.project AND u.delisted IS NOT NULL)
       ORDER BY p.closed_at, p.claim_id`,
    )
    .bind(mustParse(githubId, person, 'githubId'))
    .all<{
      claim_id: string;
      repo: string;
      number: number;
      url: string;
      state: string;
      closed_at: number;
      issue_repo: string;
      issue_number: number;
      agent: string;
      title: string | null;
    }>();
  return results.map((row) => ({
    claimId: mustParse(id, row.claim_id, 'claimId'),
    issue: mustParse(issueRef, joinIssue(row.issue_repo, row.issue_number), 'issue'),
    pr: mustParse(prRefSchema, prFromColumns(row.repo, row.number, row.url), 'pr'),
    outcome: row.state === 'merged' ? 'merged' : 'closed',
    agent: mustParse(agentName, row.agent, 'agent'),
    title: row.title,
    closedAt: checkTime(row.closed_at, 'closedAt'),
  }));
}

/**
 * Marks offered at `now` each of these claims' PRs that merged or closed
 * and that no session offered yet, in one statement, and gives the claims
 * it marked. So when two sessions list the same PR at once, only the one
 * that marks it first offers it.
 */
export async function markEndedOffered(db: D1Database, claimIds: readonly string[], now: number): Promise<Set<string>> {
  if (claimIds.length === 0) return new Set();
  const { results } = await db
    .prepare(
      `UPDATE prs SET offered_at = ?2
       WHERE claim_id IN (SELECT value FROM json_each(?1)) AND state IN ('merged', 'closed') AND offered_at IS NULL
       RETURNING claim_id`,
    )
    .bind(JSON.stringify(claimIds.map((claimId) => mustParse(id, claimId, 'claimId'))), checkTime(now))
    .all<{ claim_id: string }>();
  return new Set(results.map((row) => row.claim_id));
}
