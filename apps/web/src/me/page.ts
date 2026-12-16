import {
  checkTrigger,
  describeProblems,
  MAX_ROUNDS,
  ROUNDS_PER_DAY,
  tools,
  validate,
  type FieldProblem,
  type Interests,
  type Refusal,
  type ToolInput,
  type ToolOutput,
  takesTrigger,
  triggerKeyOf,
} from '@goodfirsttoken/core';
import { env } from 'cloudflare:workers';
import { failureReason } from '../auth/auth';
import { backWithNotice, verifiedNotice } from '../auth/notice';
import type { NoticeParams } from '../auth/notice-params';
import { PermissionRefused, type Caller } from '../auth/permissions';
import { readSignedIn, siteCaller, type SignedIn } from '../auth/session';
import { siteOrigin } from '../auth/settings';
import {
  delistedProjects,
  doNotListedProjects,
  getBlock,
  getClaim,
  getPerson,
  getWake,
  listLiveRequests,
  listWakes,
  removeTrigger,
  saveTrigger,
  setInterests,
  turnTriggerOn,
  withdrawOwnRequest,
} from '../db';
import { GitHubError } from '../github';
import { endLapsedConnections, listConnections, type Connection } from '../mcp/connections';
import { isRefusal, releaseClaimAs, setFollowThroughAs, workingClaims } from '../mcp/donor';
import { openPrAs, readyToOpen, type Opened, type ReviewItem } from '../mcp/submit';
import { liveRequests, type RequestStanding } from '../requests/request';
import { sealTriggerKey } from '../sync/triggers';
import { readFollowThrough, type FollowThroughShown } from './follow';
import { ownProjects, type OwnProject } from './projects';
import { HARNESS_NAMES, MODE_NAMES } from './follow-words';
import { ME_PATH } from './paths';
import { followRefusalText, openPrRefusalText } from './refusals';

// /me on the server: what the page reads, and the answer to its forms. The
// page's data and its forms both start from the signed-in person's web
// session, since the server function behind the page and the form's POST
// can each be called on their own, and each acts as that person alone. The
// review queue and Open PR are my_work's and open_pr's own, from
// src/mcp/submit.ts, run with the GitHub token from the person's sign-in on
// the site. Claims in progress and Release share my_work's reader and
// release_claim's action in src/mcp/donor.ts. Interests use set_interests'
// schema and save. The follow-through forms are set_follow_through's own schema and rules, from
// src/mcp/donor.ts. The trigger forms save, remove, and turn on a wake's
// trigger, which no tool does, since its key goes from the harness to this
// page and never through the agent. No page shows the key again.

/** The donor's review queue, or why the page can't show it. */
export type Queue =
  | { state: 'ready'; items: ReviewItem[] }
  /** GitHub no longer takes the token the site holds for the person. */
  | { state: 'sign_in_again' }
  /** It couldn't be read, as when GitHub or the database didn't answer. */
  | { state: 'unreadable' };

/** The person's live requests for repos, or whether their account can make more. */
export interface RequestsShown {
  /** True when an admin blocked the person, so the page offers no Withdraw. */
  blocked: boolean;
  /** Newest first. */
  items: RequestStanding[];
}

export interface MePage {
  /** When the page was read, for how long work has left. */
  now: number;
  /** The person's login now, for their feed's link. */
  login: string;
  /**
   * Their open PRs, mode, and wakes, or null when the database couldn't
   * answer. A person with no open PR and no wake has nothing to follow.
   */
  follow: FollowThroughShown | null;
  agents: Connection[];
  queue: Queue;
  /** Their claims in progress, or null when the claims couldn't be read. */
  working: ToolOutput<'my_work'>['working'] | null;
  /** The projects they registered, newest first, or null when the database couldn't answer. */
  projects: OwnProject[] | null;
  /** Their live requests for a repo, or null when the database couldn't answer. */
  requests: RequestsShown | null;
  /** Null until the person saves some, here or with set_interests. */
  interests: Interests | null;
  /** What the last form did, when the page came back from one. */
  notice: string | null;
}

export type MePageResult = { state: 'ready'; page: MePage } | { state: 'signed_out' };

const SIGN_IN_AGAIN = 'GitHub no longer takes the token this site holds for you. Sign out and in again.';

/** What a notice on /me is signed for: the page, and the person it is for, so it shows to no one else. */
function noticePurpose(signedIn: SignedIn): string {
  return `me-notice:${String(signedIn.githubId)}`;
}

/**
 * The person's connected agents, the most recently used first. It first
 * ends any of their connections whose grant ran out, so the list shows
 * only agents that can still connect, apart from one whose token GitHub
 * couldn't revoke, which stays until a later try ends it.
 */
async function readAgents(origin: string, githubId: number, now: number): Promise<Connection[]> {
  try {
    await endLapsedConnections(origin, githubId, now);
  } catch (error) {
    console.error(`Connections whose grants ran out weren't ended: ${failureReason(error)}`);
  }
  return listConnections(githubId);
}

/** The person's work waiting for them to open its PR, as my_work lists it. */
async function readQueue(caller: Caller, origin: string, now: number): Promise<Queue> {
  try {
    return { state: 'ready', items: await readyToOpen(caller, origin, now) };
  } catch (error) {
    if (error instanceof GitHubError && error.status === 401) return { state: 'sign_in_again' };
    console.error(`The review queue on /me wasn't read: ${failureReason(error)}`);
    return { state: 'unreadable' };
  }
}

/** The person's claims in progress, as my_work lists them. */
async function readWorking(person: number, origin: string, now: number): Promise<MePage['working']> {
  try {
    return await workingClaims(person, origin, now, 'person');
  } catch (error) {
    console.error(`Claims on /me weren't read: ${failureReason(error)}`);
    return null;
  }
}

/** The person's follow-through, or null when it couldn't be read. */
async function readFollow(person: number, now: number): Promise<FollowThroughShown | null> {
  try {
    return await readFollowThrough(env.DB, person, now);
  } catch (error) {
    console.error(`Follow-through on /me wasn't read: ${failureReason(error)}`);
    return null;
  }
}

/** The projects the person registered, from the database alone, or null when it couldn't be read. */
async function readProjects(person: number, origin: string): Promise<OwnProject[] | null> {
  try {
    return await ownProjects(env.DB, person, origin);
  } catch (error) {
    console.error(`Projects on /me weren't read: ${failureReason(error)}`);
    return null;
  }
}

/** The person's live requests and whether they are blocked, from the database alone, or null when it couldn't be read. */
async function readRequests(person: number, origin: string): Promise<RequestsShown | null> {
  try {
    const [items, block] = await Promise.all([liveRequests(env.DB, person, origin), getBlock(env.DB, person)]);
    return { blocked: block !== null, items };
  } catch (error) {
    console.error(`Requests on /me weren't read: ${failureReason(error)}`);
    return null;
  }
}

/**
 * Loads the signed-in person's page. Anyone else goes to sign in, with
 * nothing read. Each part is read on its own, so a queue GitHub can't
 * answer for still leaves Disconnect on the page.
 */
export async function loadMePage(
  request: Request,
  params: NoticeParams,
): Promise<{ result: MePageResult; setCookies: string[] }> {
  const { signedIn, setCookies } = await readSignedIn(request);
  if (!signedIn) return { result: { state: 'signed_out' }, setCookies };
  const origin = siteOrigin(request);
  const now = Date.now();
  const [agents, queue, working, projects, requests, person, follow, notice] = await Promise.all([
    readAgents(origin, signedIn.githubId, now),
    readQueue(siteCaller(signedIn, origin), origin, now),
    readWorking(signedIn.githubId, origin, now),
    readProjects(signedIn.githubId, origin),
    readRequests(signedIn.githubId, origin),
    getPerson(env.DB, signedIn.githubId),
    readFollow(signedIn.githubId, now),
    verifiedNotice(noticePurpose(signedIn), params),
  ]);
  const page = { now, login: signedIn.login, agents, queue, working, projects, requests, follow, interests: person?.interests ?? null, notice };
  return { result: { state: 'ready', page }, setCookies };
}

function text(status: number, body: string): Response {
  return new Response(`${body}\n`, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function seeOther(location: string, setCookies: string[]): Response {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  for (const cookie of setCookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
}

function problemsText(problems: readonly FieldProblem[]): string {
  return `${describeProblems(problems).split('\n').join('. ')}.`;
}

/** Whether `claimId` belongs to a project on the do-not-list or delisted by the sync. */
async function isProjectStopped(claimId: string): Promise<boolean> {
  const claim = await getClaim(env.DB, claimId);
  if (claim === null) return false;
  const [doNotListed, delisted] = await Promise.all([
    doNotListedProjects(env.DB, [claim.project]),
    delistedProjects(env.DB, [claim.project]),
  ]);
  return doNotListed.size > 0 || delisted.size > 0;
}

/** A refusal in the page's words, from src/me/refusals.ts, or as the tool says it for a code open_pr doesn't list. */
async function refusalText(refusal: Refusal, claimId: string): Promise<string> {
  const projectStopped =
    refusal.code === 'claim_released' || refusal.code === 'claim_expired'
      ? await isProjectStopped(claimId)
      : false;
  return openPrRefusalText(refusal, { projectStopped }) ?? refusal.message;
}

function openedText(opened: Extract<Opened, { ok: true }>['value']): string {
  const { issue, prOnIssue } = opened;
  const also = prOnIssue === null ? '' : ` Another PR is open on the issue too: ${prOnIssue.url}`;
  // The work is cleared, and the donor opens its PR on GitHub. The queue
  // item links GitHub's form from the clearance itself, since a notice is
  // cut short and the link can run to thousands of characters.
  return `The PR for ${issue} is ready to open. Open it on GitHub from your queue.${also}`;
}

/**
 * Clears the work of a claim in the person's review queue to open as a PR,
 * by open_pr's rules, as open_pr takes its input. A description left blank is none,
 * which open_pr refuses for a project that asks for one. A browser sends
 * each line break in a form as CR LF, and it goes to the PR as LF, like the
 * rest of the PR's description.
 */
async function openPrForm(caller: Caller, form: FormData, now: number): Promise<string> {
  const claimId = form.get('claim');
  const written = form.get('description');
  const input = validate(tools.open_pr.input, {
    claimId: typeof claimId === 'string' ? claimId : undefined,
    description: typeof written === 'string' && written.trim() !== '' ? written.replaceAll('\r\n', '\n') : undefined,
  });
  if (!input.ok) return `No PR opened. ${problemsText(input.problems)}`;
  let opened: Opened;
  try {
    opened = await openPrAs(caller, input.value, now);
  } catch (error) {
    // Someone else's claim is refused before anything is read or written.
    if (error instanceof PermissionRefused) return `No PR opened. ${openPrRefusalText(error) ?? error.message}`;
    if (!(error instanceof GitHubError)) throw error;
    if (error.status === 401) return `No PR opened. ${SIGN_IN_AGAIN}`;
    // A spent rate limit, or GitHub down, as the queue's read says it.
    console.error(`Open PR on /me didn't reach GitHub: ${failureReason(error)}`);
    return "No PR opened. GitHub didn't answer. Try again in a minute.";
  }
  return opened.ok ? openedText(opened.value) : `No PR opened. ${await refusalText(opened.refusal, input.value.claimId)}`;
}

/** A list typed with commas between its items. */
function listOf(form: FormData, name: string): string[] {
  const value = form.get(name);
  if (typeof value !== 'string') return [];
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

/** Saves the person's interests, as set_interests does. */
async function interestsForm(caller: Caller, form: FormData): Promise<string> {
  const input = validate(tools.set_interests.input, {
    languages: listOf(form, 'languages'),
    projects: listOf(form, 'projects'),
    kinds: listOf(form, 'kinds'),
  });
  if (!input.ok) return `Nothing saved. ${problemsText(input.problems)}`;
  const saved = await setInterests(env.DB, caller.githubId, input.value);
  return saved === null ? 'Nothing saved. Sign out and in again.' : 'Saved your interests.';
}

/** A form field's text, or undefined when the form has none. */
function field(form: FormData, name: string): string | undefined {
  const value = form.get(name);
  return typeof value === 'string' ? value : undefined;
}

/** Gives up the person's claim by release_claim's schema and rules. */
async function releaseForm(caller: Caller, form: FormData): Promise<string> {
  const input = validate(tools.release_claim.input, { claimId: field(form, 'claim'), reason: field(form, 'reason') });
  if (!input.ok) return `Nothing changed. ${problemsText(input.problems)}`;
  try {
    const released = await releaseClaimAs(caller, input.value);
    if (isRefusal(released)) return `Nothing changed. ${released.message}`;
    return `Released your claim on ${released.issue}.`;
  } catch (error) {
    if (error instanceof PermissionRefused) return `Nothing changed. ${error.message}`;
    throw error;
  }
}

/** The PR a claim has, by its number, in what set_follow_through gave back, or the claim's ID. */
function prName(set: ToolOutput<'set_follow_through'>, claimId: string | undefined): string {
  const pr = set.prs.find((one) => one.claimId === claimId);
  return pr === undefined ? 'The PR' : `PR #${String(pr.pr.number)}`;
}

/** What a follow-through form changed, in the page's words. */
function followText(input: ToolInput<'set_follow_through'>, set: ToolOutput<'set_follow_through'>, removed: string | null): string {
  if (input.goOn !== undefined) {
    return set.wentOn === null
      ? 'Nothing changed. The PR is no longer open.'
      : `${prName(set, input.claimId)} goes on. Your agent can take ${String(ROUNDS_PER_DAY)} more rounds on it today, and ${String(MAX_ROUNDS)} more in all.`;
  }
  if (input.removeWake !== undefined) {
    return set.removedWake === null
      ? 'Nothing changed. That wake was already removed.'
      : `Removed the ${removed ?? 'harness'} wake. Turn its schedule off in the harness too.`;
  }
  if (input.mode === 'off') return `Your agent stops following ${prName(set, input.claimId)}.`;
  if (input.mode !== undefined && input.claimId !== undefined) {
    return `${prName(set, input.claimId)} follows ${MODE_NAMES[input.mode]} now.`;
  }
  return `Your PRs follow ${MODE_NAMES[set.followMode.mode]} now.`;
}

/**
 * Changes how the person's PRs are followed, by set_follow_through's
 * schema and rules: their mode for all their PRs, one PR's mode or off,
 * going on past a round limit, or removing a wake. Another donor's claim
 * or wake changes nothing.
 */
async function followForm(caller: Caller, form: FormData, now: number, origin: string): Promise<string> {
  const action = form.get('action');
  const claimId = field(form, 'claim');
  const mode = field(form, 'mode');
  const removeWake = field(form, 'wake');
  const raw =
    action === 'follow_mode'
      ? { mode }
      : action === 'pr_follow_mode'
        ? { mode, claimId }
        : action === 'go_on'
          ? { claimId, goOn: true }
          : { removeWake };
  const input = validate(tools.set_follow_through.input, raw);
  if (!input.ok) return `Nothing changed. ${problemsText(input.problems)}`;
  // The wake's harness, named in the notice once it is gone.
  const wakes = removeWake === undefined ? [] : await listWakes(env.DB, caller.githubId);
  const harness = wakes.find((wake) => wake.id === removeWake)?.harness;
  let set;
  try {
    set = await setFollowThroughAs(caller, input.value, now, origin);
  } catch (error) {
    if (error instanceof PermissionRefused) return `Nothing changed. ${followRefusalText(error) ?? error.message}`;
    throw error;
  }
  if (!set.ok) return `Nothing changed. ${followRefusalText(set.refusal) ?? set.refusal.message}`;
  return followText(input.value, set.value, harness === undefined ? null : HARNESS_NAMES[harness]);
}

const FOLLOW_ACTIONS = new Set(['follow_mode', 'pr_follow_mode', 'go_on', 'remove_wake']);

const NO_WAKE = 'Nothing changed. Good First Token has no record of that wake now.';

/**
 * Saves, removes, or turns on again the trigger of one of the person's
 * wakes. A trigger is saved only on a wake in a harness that takes one, at
 * a level that runs on its own, with a URL that fits that harness's
 * pattern (packages/core's checkTrigger) and a key, which is sealed before
 * it is stored. No notice says the key or the URL back, only the URL's
 * host. Another person's wake changes nothing.
 */
async function triggerForm(caller: Caller, form: FormData, now: number): Promise<string> {
  const action = form.get('action');
  const wakeId = field(form, 'wake') ?? '';
  const wake = /^[A-Za-z0-9_-]{1,64}$/.test(wakeId) ? await getWake(env.DB, caller.githubId, wakeId) : null;
  if (wake === null) return NO_WAKE;
  const harness = HARNESS_NAMES[wake.harness];
  if (action === 'remove_trigger') {
    if (wake.trigger === null) return `Nothing changed. The ${harness} wake has no trigger.`;
    await removeTrigger(env.DB, caller.githubId, wake.id);
    return `Removed the trigger from the ${harness} wake. Revoke its key in the harness too.`;
  }
  if (action === 'trigger_on') {
    const on = await turnTriggerOn(env.DB, caller.githubId, wake.id);
    return on === null
      ? `Nothing changed. Paste the trigger's URL and key again for the ${harness} wake.`
      : `The trigger for the ${harness} wake is on again.`;
  }
  if (!takesTrigger(wake.harness) || wake.level === 'session') return `Nothing saved. A ${harness} wake can't have a trigger.`;
  const url = checkTrigger(wake.harness, field(form, 'url') ?? '');
  if (!url.ok) return `Nothing saved. ${url.problem}`;
  const key = triggerKeyOf(field(form, 'key') ?? '');
  if (key === null) return "Nothing saved. Paste the trigger's key as the harness shows it.";
  const saved = await saveTrigger(env.DB, caller.githubId, wake.id, { harness: wake.harness, url: url.url, sealedKey: await sealTriggerKey(key) }, now);
  if (saved === null) return NO_WAKE;
  return `Saved the trigger for the ${harness} wake. Good First Token calls ${url.host} when a follow-up comes, at most once in 15 minutes.`;
}

const TRIGGER_ACTIONS = new Set(['save_trigger', 'remove_trigger', 'trigger_on']);

/**
 * Takes back one of the person's live requests for a repo, as the request
 * action does, from the database alone. Another person's request, or one
 * already withdrawn, changes nothing.
 */
async function withdrawForm(caller: Caller, form: FormData, now: number): Promise<string> {
  const id = field(form, 'request') ?? '';
  const stored = /^[A-Za-z0-9_-]{1,64}$/.test(id) ? (await listLiveRequests(env.DB, caller.githubId)).find((one) => one.id === id) : undefined;
  if (stored === undefined || !(await withdrawOwnRequest(env.DB, caller.githubId, id, now))) {
    return 'Nothing changed. You have no live request like that.';
  }
  return `Withdrew your request for ${stored.repo}.`;
}

async function runForm(caller: Caller, form: FormData, now: number, origin: string): Promise<string> {
  const action = form.get('action');
  if (action === 'open_pr') return openPrForm(caller, form, now);
  if (action === 'release_claim') return releaseForm(caller, form);
  if (action === 'interests') return interestsForm(caller, form);
  if (action === 'withdraw_request') return withdrawForm(caller, form, now);
  if (typeof action === 'string' && FOLLOW_ACTIONS.has(action)) return followForm(caller, form, now, origin);
  if (typeof action === 'string' && TRIGGER_ACTIONS.has(action)) return triggerForm(caller, form, now);
  return 'Nothing changed. That form does nothing here.';
}

/**
 * Answers a form posted to /me, the way the Disconnect form is answered: it
 * has to come from the site's own pages, by its Origin, and anyone signed
 * out goes to sign in. It acts only as the signed-in person, and only on
 * their own claims. They go back to the page, which says what the form did.
 */
export async function answerMeForm(request: Request): Promise<Response> {
  const origin = siteOrigin(request);
  if (request.headers.get('origin') !== origin) return text(403, 'Refused: this form was sent from another site.');
  const { signedIn, setCookies } = await readSignedIn(request);
  if (!signedIn) return seeOther('/sign-in', setCookies);
  const form = await request.formData().catch(() => new FormData());
  const notice = await runForm(siteCaller(signedIn, origin), form, Date.now(), origin);
  return backWithNotice(ME_PATH, noticePurpose(signedIn), notice, setCookies);
}
