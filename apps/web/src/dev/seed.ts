import { delistedReason, githubRepoId, newClaim, nextClaimState, type ClaimRecord } from '@goodfirsttoken/core';
import { env } from 'cloudflare:workers';
import { siteOrigin } from '../auth/settings';
import {
  addCandidate,
  addPolicyChange,
  addPr,
  addRequest,
  blockDonor,
  createProject,
  getBlock,
  getClaim,
  getLiveRequest,
  getLiveRequestByName,
  getProject,
  getWaitingCandidate,
  listIssueClaims,
  listPolicyChanges,
  listWakes,
  markEndedOffered,
  recordWakeRun,
  rereadDone,
  saveClaim,
  saveFollowThrough,
  saveFollowUps,
  saveIssues,
  savePerson,
  saveSubmission,
  setDelisted,
  setPrState,
  setProjectDescription,
  setProjectStatus,
  sortFollowUps,
} from '../db';
import { readRepo } from '../projects/repo';
import { issueRoom } from '../rooms/issue-room';
import { devOnlyRequest } from './gate';
import {
  SAMPLE_BLOCKED,
  SAMPLE_CANDIDATES,
  SAMPLE_PAUSED_PROJECT,
  SAMPLE_POLICY_CHANGE,
  SAMPLE_CLAIMS,
  SAMPLE_FOLLOWED,
  SAMPLE_HISTORY,
  SAMPLE_PEOPLE,
  SAMPLE_PROJECTS,
  SAMPLE_REQUESTS,
  SAMPLE_WAKES,
  type SampleClaim,
  type SampleFollowed,
  type SampleHistory,
} from './sample-work';

// POST /dev/seed, in local development only: gives the local site the sample
// projects and work in ./sample-work.ts, so `pnpm dev` shows a homepage with
// something on it. `pnpm seed` calls it. The route exists only in
// development, and only for a request to this machine by a loopback
// hostname, the gate in ./gate.ts.
//
// The work goes through the issue rooms, the way the MCP tools will make it,
// so the claims, their lines, and the feeds come out as they would for real.
// Seeding again adds what is missing, and a new line to each claim still
// being worked. PRs merge when they are first seeded, so they count as
// merged in the week they were seeded.
//
// The earlier work for the leaderboard, the block on a sample donor, and a
// sample donor's open PRs that their agent follows, with their follow-ups
// and wakes, go to the database directly. Earlier work is done, so it has
// no room and no line, and it is dated back from the first seed. So are
// the followed PRs, which their claims' rooms never hear of.

// A sample commit to start the work from.
const START_COMMIT = '5a3e'.repeat(10);

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function text(status: number, body: string): Response {
  return new Response(`${body}\n`, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function prUrl(repo: string, number: number): string {
  return `https://github.com/${repo}/pull/${String(number)}`;
}

/** Answers every request to /dev/seed. */
export async function handleDevSeed(request: Request): Promise<Response> {
  if (!devOnlyRequest(request)) return text(404, 'Not Found');
  if (request.method !== 'POST') return text(405, 'Seed with POST.');
  // A page on another site can't seed someone's local site.
  const origin = request.headers.get('origin');
  if (origin !== null && origin !== siteOrigin(request)) return text(403, 'Seed from pnpm seed.');
  return Response.json(await seedSampleWork(), { headers: { 'cache-control': 'no-store' } });
}

/** Adds the sample people, projects, issues, crawler finds, repo requests, and work. Returns what it made. */
export async function seedSampleWork(): Promise<{
  projects: number;
  candidates: number;
  requests: number;
  claims: number;
  lines: number;
  merged: number;
  history: number;
  followed: number;
}> {
  const now = Date.now();
  for (const person of Object.values(SAMPLE_PEOPLE)) await savePerson(env.DB, person, now);

  let projects = 0;
  for (const project of SAMPLE_PROJECTS) {
    // Read each project's ID only once. The fake limits anonymous reads.
    // A sample project seeded now stores its repo ID, as a registered one
    // does, so /me shows a request for a listed sample repo as listed.
    const found = (await getProject(env.DB, project.repo)) ? null : await readRepo('', project.repo);
    const made = await createProject(
      env.DB,
      {
        repo: project.repo,
        repoIds: found ? { repo: found.id } : undefined,
        status: project.status,
        source: project.policy ? 'policy' : 'registered',
        policy: project.policy ?? null,
        settings: {
          tags: project.tags,
          prMode: project.prMode,
          personWrittenDescription: project.personWrittenDescription ?? false,
          agentNotes: project.agentNotes ?? '',
        },
        addedBy: project.addedBy.githubId,
      },
      now,
    );
    if (made) projects += 1;
    await setProjectDescription(env.DB, project.repo, project.description);
    await saveIssues(
      env.DB,
      project.issues.map((issue) => ({
        issue: `${project.repo}#${String(issue.number)}`,
        project: project.repo,
        title: issue.title,
        labels: issue.labels,
        linkedPr: null,
        syncedAt: now,
      })),
    );
  }

  let candidates = 0;
  for (const candidate of SAMPLE_CANDIDATES) {
    if (await getWaitingCandidate(env.DB, candidate.repo)) continue;
    const year = 365 * DAY_MS;
    const found = await addCandidate(
      env.DB,
      {
        repo: candidate.repo,
        facts: {
          repoId: (await readRepo('', candidate.repo))?.id,
          stars: candidate.stars,
          createdAt: now - candidate.createdYearsAgo * year,
          pushedAt: now - candidate.pushedHoursAgo * HOUR_MS,
          ownerCreatedAt: now - candidate.ownerYearsAgo * year,
        },
        policy: {
          quote: candidate.policy.quote,
          url: `https://github.com/${candidate.repo}/blob/main/${candidate.policy.path}`,
          tier: candidate.policy.tier,
        },
        settings: candidate.settings,
        suggestedTags: candidate.suggestedTags,
        sources: [],
        // The model reader makes every find now.
        madeBy: 'model',
      },
      now,
    );
    if (found) candidates += 1;
  }

  // The sync delisted a project and paused it for Good First Token, and a
  // listed project's docs read differently now, so the admin queue has a
  // pause and a policy change to decide. Both go in once.
  const ledger = SAMPLE_PAUSED_PROJECT;
  const paused = await createProject(
    env.DB,
    {
      repo: ledger.repo,
      status: 'approved',
      source: 'registered',
      policy: null,
      settings: { tags: [...ledger.tags] },
      addedBy: ledger.addedBy.githubId,
    },
    now,
  );
  if (paused) {
    await setProjectStatus(env.DB, ledger.repo, { status: 'paused', reason: delistedReason(ledger.repo, 'archived'), changedBy: null }, now);
    await setDelisted(env.DB, ledger.repo, delistedReason(ledger.repo, 'archived'), now);
  }
  const change = SAMPLE_POLICY_CHANGE;
  if (!(await listPolicyChanges(env.DB, 'waiting')).some((waiting) => waiting.repo === change.repo)) {
    await addPolicyChange(
      env.DB,
      {
        repo: change.repo,
        facts: { stars: 640, createdAt: now - 3 * 365 * DAY_MS, pushedAt: now - 5 * HOUR_MS, ownerCreatedAt: now - 6 * 365 * DAY_MS },
        policy: {
          quote: change.policy.quote,
          url: `https://github.com/${change.repo}/blob/main/${change.policy.path}`,
          tier: change.policy.tier,
        },
        sources: [],
        aiSentences: [],
        moreAiSentences: 0,
      },
      now,
    );
  }

  // A request keeps its repo by GitHub's ID, so the seed reads it from the
  // GitHub fake, as anyone may read a public repo. A request for a listed
  // project goes in directly, as one made before the project was listed.
  // Seeding again skips the read for a request already live, by the name it
  // was stored under: the fake limits anonymous reads, and repeated seeds
  // would spend that budget on IDs already in the database.
  let requests = 0;
  for (const sample of SAMPLE_REQUESTS) {
    if ((await getLiveRequestByName(env.DB, sample.person.githubId, sample.repo)) !== null) continue;
    const found = await readRepo('', sample.repo);
    const id = githubRepoId.safeParse(found?.id);
    if (found === null || !id.success) throw new Error(`The GitHub fake has no repo ${sample.repo} to request.`);
    if ((await getLiveRequest(env.DB, sample.person.githubId, id.data)) !== null) continue;
    const added = await addRequest(env.DB, { repoId: id.data, repo: found.full_name, githubId: sample.person.githubId }, now);
    if ('added' in added) requests += 1;
  }

  const made = { claims: 0, lines: 0, merged: 0 };
  for (const sample of SAMPLE_CLAIMS) {
    const result = await work(sample);
    made.claims += result.claimed ? 1 : 0;
    made.lines += result.posted ? 1 : 0;
    made.merged += result.merged ? 1 : 0;
  }
  if ((await getBlock(env.DB, SAMPLE_BLOCKED.githubId)) === null) {
    await blockDonor(env.DB, { githubId: SAMPLE_BLOCKED.githubId, reason: null, blockedBy: SAMPLE_PEOPLE.sampleAdmin.githubId }, now);
  }
  let history = 0;
  for (const sample of SAMPLE_HISTORY) history += (await addHistory(sample, now)) ? 1 : 0;
  let followed = 0;
  for (const sample of SAMPLE_FOLLOWED) followed += (await addFollowed(sample, now)) ? 1 : 0;
  await addWakes(now);
  return { projects, candidates, requests, ...made, history, followed };
}

// Stores a claim whose PR opened and then merged or closed `daysAgo` days
// before `now`, with the work it submitted, as the issue room and the PR job
// would have left it, once.
// Its end is marked offered, so no session offers it to the donor, and a
// closed one's issue isn't due to be read again.
async function addHistory(sample: SampleHistory, now: number): Promise<boolean> {
  if ((await getClaim(env.DB, sample.id)) !== null) return false;
  // Minutes apart, so work seeded this week was claimed and opened this week
  // too, unless the seed runs in the first minutes of a Monday.
  const ended = now - sample.daysAgo * DAY_MS;
  const opened = ended - MINUTE_MS;
  const pr = { repo: sample.project, number: sample.pr, url: prUrl(sample.project, sample.pr) };
  let claim: ClaimRecord = {
    id: sample.id,
    issue: `${sample.project}#${String(sample.issue)}`,
    project: sample.project,
    githubId: sample.person.githubId,
    login: sample.person.login,
    agent: sample.agent,
    ownProject: sample.ownProject ?? false,
    startCommit: START_COMMIT,
    tokenEstimate: sample.tokens ?? null,
    ...newClaim(opened - 2 * MINUTE_MS),
  };
  for (const [event, at] of [
    [{ kind: 'submit' }, opened - MINUTE_MS],
    [{ kind: 'open_pr', pr }, opened],
  ] as const) {
    const next = nextClaimState(claim, event, at);
    if (!next.ok) throw new Error(next.refusal.message);
    claim = next.claim;
  }
  await saveClaim(env.DB, claim, 1);
  await saveSubmission(env.DB, {
    claimId: claim.id,
    source: 'branch',
    repo: `${sample.person.login}/${sample.project.split('/')[1] ?? ''}`,
    branch: `goodfirsttoken/issue-${String(sample.issue)}-${claim.id}`,
    commit: 'd00d'.repeat(10),
    base: START_COMMIT,
    diffFrom: START_COMMIT,
    paths: ['README.md'],
    title: `Fix #${String(sample.issue)}`,
    summary: 'A sample fix.',
    checks: 'Ran the tests.',
    agent: sample.agent,
    model: sample.model,
    additions: 12,
    deletions: 3,
    reviewReason: null,
    submittedAt: opened - MINUTE_MS,
    clearance: null,
  });
  await addPr(env.DB, { claimId: claim.id, pr, openedAt: opened });
  await setPrState(env.DB, claim.id, sample.outcome, ended);
  await rereadDone(env.DB, claim.id);
  await markEndedOffered(env.DB, [claim.id], now);
  return true;
}

// Stores a claim whose PR is open, with its submitted work, what reviewers
// wrote on it, and how the donor's agent sorted each, as the issue room,
// the PR job, and the agent would have left them, once.
async function addFollowed(sample: SampleFollowed, now: number): Promise<boolean> {
  if ((await getClaim(env.DB, sample.id)) !== null) return false;
  const opened = now - sample.openedDaysAgo * DAY_MS;
  const pr = { repo: sample.project, number: sample.pr, url: prUrl(sample.project, sample.pr) };
  let claim: ClaimRecord = {
    id: sample.id,
    issue: `${sample.project}#${String(sample.issue)}`,
    project: sample.project,
    githubId: sample.person.githubId,
    login: sample.person.login,
    agent: sample.agent,
    ownProject: false,
    startCommit: START_COMMIT,
    tokenEstimate: null,
    ...newClaim(opened - 2 * MINUTE_MS),
  };
  for (const [event, at] of [
    [{ kind: 'submit' }, opened - MINUTE_MS],
    [{ kind: 'open_pr', pr }, opened],
  ] as const) {
    const next = nextClaimState(claim, event, at);
    if (!next.ok) throw new Error(next.refusal.message);
    claim = next.claim;
  }
  await saveClaim(env.DB, claim, 1);
  await saveSubmission(env.DB, {
    claimId: claim.id,
    source: 'branch',
    repo: `${sample.person.login}/${sample.project.split('/')[1] ?? ''}`,
    branch: `goodfirsttoken/issue-${String(sample.issue)}-${claim.id}`,
    commit: 'd00d'.repeat(10),
    base: START_COMMIT,
    diffFrom: START_COMMIT,
    paths: ['README.md'],
    title: `Fix #${String(sample.issue)}`,
    summary: 'A sample fix.',
    checks: 'Ran the tests.',
    agent: sample.agent,
    model: 'sample-model',
    additions: 12,
    deletions: 3,
    reviewReason: null,
    submittedAt: now - sample.pushedHoursAgo * HOUR_MS,
    clearance: null,
  });
  await addPr(env.DB, { claimId: claim.id, pr, openedAt: opened });
  for (const followUp of sample.followUps) {
    const at = now - followUp.hoursAgo * HOUR_MS;
    await saveFollowUps(
      env.DB,
      claim.id,
      [
        {
          commentId: followUp.id,
          kind: followUp.kind,
          reviewer: followUp.reviewer ?? null,
          authorKind: followUp.authorKind ?? null,
          body: followUp.body,
          path: followUp.path ?? null,
          url: followUp.kind === 'checks' ? `${pr.url}/checks` : `${pr.url}#${followUp.id}`,
          writtenAt: at,
        },
      ],
      at,
    );
    const sort = followUp.sort;
    if (sort === undefined) continue;
    await sortFollowUps(
      env.DB,
      claim.id,
      [
        sort.state === 'settled'
          ? { followUpId: followUp.id, state: 'settled', outcome: sort.outcome, replyUrl: sort.reply === true ? `${pr.url}#reply-${followUp.id}` : undefined }
          : sort.state === 'waiting_donor'
            ? { followUpId: followUp.id, state: 'waiting_donor', question: sort.question }
            : { followUpId: followUp.id, state: 'waiting_reviewer' },
      ],
      at + HOUR_MS,
    );
  }
  return true;
}

// Saves each sample wake its donor doesn't have yet, by its harness, and
// records its last run.
async function addWakes(now: number): Promise<void> {
  for (const sample of SAMPLE_WAKES) {
    const had = await listWakes(env.DB, sample.person.githubId);
    if (had.some((wake) => wake.harness === sample.harness)) continue;
    const ran = now - sample.lastRunHoursAgo * HOUR_MS;
    const { saved } = await saveFollowThrough(
      env.DB,
      sample.person.githubId,
      { save: { harness: sample.harness, level: sample.level, intervalMinutes: sample.intervalMinutes } },
      ran - DAY_MS,
    );
    if (saved !== null) await recordWakeRun(env.DB, sample.person.githubId, saved.id, ran);
  }
}

// Claims the issue, posts the line, and for done work, submits it, opens
// the PR, and merges it. Work already done, or a claim that has moved on, is
// left as it is.
async function work(sample: SampleClaim): Promise<{ claimed: boolean; posted: boolean; merged: boolean }> {
  const issue = `${sample.project}#${String(sample.issue)}`;
  const room = issueRoom(env.ISSUE_ROOM, issue);
  const { githubId, login } = sample.person;
  // Done work is done once. Its PR belongs to the claim that opened it.
  if (sample.mergedPr !== undefined && (await listIssueClaims(env.DB, issue)).some((claim) => claim.pr !== null)) {
    return { claimed: false, posted: false, merged: false };
  }
  const claimed = await room.claim({
    issue,
    project: sample.project,
    githubId,
    login,
    agent: sample.agent,
    ownProject: false,
    startCommit: START_COMMIT,
    slots: 3,
  });
  if (!claimed.ok || !['active', 'paused'].includes(claimed.claim.state)) {
    return { claimed: false, posted: false, merged: false };
  }
  const claimId = claimed.claim.id;
  const post = await room.postUpdate({ claimId, githubId, text: sample.line });
  const posted = post.ok && post.posted;
  if (sample.mergedPr === undefined) return { claimed: claimed.created, posted, merged: false };

  const pr = { repo: sample.project, number: sample.mergedPr, url: prUrl(sample.project, sample.mergedPr) };
  const submitted = await room.submit({ claimId, githubId });
  const opened = submitted.ok && (await room.openPr({ claimId, githubId, pr }));
  if (!opened || !opened.ok) return { claimed: claimed.created, posted, merged: false };
  const now = Date.now();
  await addPr(env.DB, { claimId, pr, openedAt: now });
  await setPrState(env.DB, claimId, 'merged', now);
  // The PR merged, so it is no longer open on the issue.
  await room.prClosed(pr);
  return { claimed: claimed.created, posted, merged: true };
}
