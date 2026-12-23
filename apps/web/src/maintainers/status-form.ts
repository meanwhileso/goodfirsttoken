import { ISSUE_REFRESH_INTERVAL_MS, refreshText, tools, validate } from '@goodfirsttoken/core';
import { plural } from '@goodfirsttoken/core/text';
import { waitUntil } from 'cloudflare:workers';
import { backWithNotice, verifiedNotice } from '../auth/notice';
import type { NoticeParams } from '../auth/notice-params';
import { PermissionRefused, type Caller } from '../auth/permissions';
import { readSignedIn, siteCaller, type SignedIn } from '../auth/session';
import { siteOrigin } from '../auth/settings';
import { pauseProjectAs, projectStatusAs } from '../mcp/maintainer';
import { span } from '../span';
import { gitHubFailure } from './github';
import { askToBeRemoved, withdrawRemoval } from './removal-form';

// The forms on a project's settings page that name an action: Pause, Resume,
// and read issues now in the status panel, and removal-form.ts's Ask to be
// removed and Withdraw. They run pause_project, project_status with refresh,
// and request_removal as the signed-in person, and send them back to the page
// with a signed notice of what the form did, as /me's forms do. The rules are
// in docs/how-it-works.md, under Managing a project.

const NOTHING = 'Nothing changed.';
const MINUTE = 60_000;

/** What a notice is signed for: the page, the project, and the person, so it shows nowhere else. */
function noticePurpose(signedIn: SignedIn, repo: string): string {
  return `settings-notice:${String(signedIn.githubId)}:${repo.toLowerCase()}`;
}

/** What the last form did, when the page came back from one for this person and project. */
export function statusNotice(signedIn: SignedIn, repo: string, params: NoticeParams): Promise<string | null> {
  return verifiedNotice(noticePurpose(signedIn, repo), params);
}

async function pause(caller: Caller, repo: string, sent: FormDataEntryValue | null, now: number): Promise<string> {
  const reason = typeof sent === 'string' && sent.trim() !== '' ? sent : undefined;
  const input = validate(tools.pause_project.input, { repo, paused: true, reason });
  if (!input.ok) return `${NOTHING} ${input.problems.map(({ field, message }) => `The ${field} ${message}.`).join(' ')}`;
  const result = await pauseProjectAs(caller, input.value, now);
  if ('code' in result) {
    return result.code === 'project_not_open' ? `${NOTHING} Only an approved project can be paused.` : NOTHING;
  }
  if (!result.changed) return `${NOTHING} The project was already paused.`;
  const who = result.resumableBy === 'admins' ? 'an admin' : 'a maintainer';
  return `Paused ${result.repo}. Agents get no new claims on it until ${who} resumes it.`;
}

async function resume(caller: Caller, repo: string, now: number): Promise<string> {
  const result = await pauseProjectAs(caller, { repo, paused: false }, now);
  if (!('code' in result)) {
    return result.changed ? `Resumed ${result.repo}. Status: ${result.status}.` : `${NOTHING} The project isn't paused.`;
  }
  if (result.code === 'not_admin') return `${NOTHING} Only an admin can resume it.`;
  if (result.issueRepo === undefined) return NOTHING;
  const why =
    result.code === 'not_maintainer'
      ? 'Only an admin or maintainer of that repo can resume the project.'
      : result.message;
  return `${NOTHING} This project's issues are in ${result.issueRepo}. ${why}`;
}

async function readIssues(caller: Caller, repo: string): Promise<string> {
  const reading = projectStatusAs(caller, { repo, refresh: true }, Date.now());
  // A person who leaves the page mid-read would end the request, and the
  // project would stay held as if a run were still reading it.
  waitUntil(reading.catch(() => undefined));
  const result = await reading;
  if ('code' in result) return 'No issues were read.';
  const { output, refreshedAt } = result;
  const { refresh } = output;
  if (refresh == null) return 'No issues were read.';
  if (refresh === 'busy') return 'The sync is reading this project now. Try again in a minute.';
  if (refresh !== 'too_soon' || refreshedAt === null) return refreshText(refresh);
  // Someone else's read can have started since this post did.
  const now = Date.now();
  const wait = Math.max(1, Math.ceil((refreshedAt + ISSUE_REFRESH_INTERVAL_MS - now) / MINUTE));
  // A read that stopped early, or still runs, counts toward the 10 minutes too.
  // The sync can have read the rest since.
  const readAt = output.issuesReadAt ?? null;
  const last =
    readAt !== null && Date.parse(readAt) >= refreshedAt
      ? `Issues were read ${span(readAt, now)} ago.`
      : `The last read started ${span(new Date(refreshedAt).toISOString(), now)} ago and hasn't read every issue.`;
  return `${last} Try again in ${plural(wait, 'minute')}.`;
}

async function run(caller: Caller, repo: string, form: FormData): Promise<string> {
  const action = form.get('action');
  const now = Date.now();
  try {
    if (action === 'pause') return await pause(caller, repo, form.get('reason'), now);
    if (action === 'resume') return await resume(caller, repo, now);
    if (action === 'refresh') return await readIssues(caller, repo);
    if (action === 'ask_removal') return await askToBeRemoved(caller, repo, form, now);
    if (action === 'withdraw_removal') return await withdrawRemoval(caller, repo, now);
    return `${NOTHING} That form does nothing here.`;
  } catch (error) {
    // The page says why, since it asks GitHub for the person's role too.
    if (error instanceof PermissionRefused) return NOTHING;
    // GitHub is asked before anything is stored.
    return `${NOTHING} ${gitHubFailure(error)}`;
  }
}

/** Answers a post of a form that names an action, whose Origin is checked. */
export async function answerStatusForm(request: Request, repo: string, form: FormData): Promise<Response> {
  const path = `/${repo}/settings`;
  const { signedIn, setCookies } = await readSignedIn(request);
  if (!signedIn) {
    // The page offers sign-in, which comes back to it.
    const headers = new Headers({ location: path, 'cache-control': 'no-store' });
    for (const cookie of setCookies) headers.append('set-cookie', cookie);
    return new Response(null, { status: 303, headers });
  }
  const said = await run(siteCaller(signedIn, siteOrigin(request)), repo, form);
  return backWithNotice(path, noticePurpose(signedIn, repo), said, setCookies);
}
