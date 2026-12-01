import { MAX_REQUEST_INPUT, REQUEST_STATUS_WORDS, type RequestStatus } from '@goodfirsttoken/core';
import { env } from 'cloudflare:workers';
import { signNotice, verifiedNotice } from '../auth/notice';
import type { NoticeParams } from '../auth/notice-params';
import { nextFor, signInPath } from '../auth/next';
import { readSignedIn, siteCaller, type SignedIn } from '../auth/session';
import { siteOrigin } from '../auth/settings';
import { gitHubUrls, GitHubError } from '../github';
import { lookAtRequest, repoFromRequest, requestRepo } from './request';

// /request on the server: what the page reads, and the answer to its forms
// (docs/specs/add-a-repo.md, under Pages). A GET never records. Signed in, it
// reads the repo with the person's own token through lookAtRequest. Signed
// out, it reads nothing from GitHub, nothing from the database, and sets no
// cookie: it shows the repo as typed and the sign-in button. The forms post
// here, check the Origin as /me's do, run requestRepo as the signed-in
// person, and send them back with a signed notice.

/** The search a /request address carries: the repo as typed, and the notice a form left. */
export interface RequestSearch extends NoticeParams {
  repo?: string;
}

/** The one line a page shows for a repo GitHub didn't answer for. */
export const GITHUB_SILENT = "GitHub didn't answer. Try again in a minute.";
const BLOCKED = "Your account can't make requests.";
/** What a repo no project has a page for reads on /request: the page's words, which say how it can be listed. */
export const NOT_LISTED_WORDS =
  'Not listed on Good First Token yet. Good First Token reads its docs. It can be listed when its docs welcome AI help, or when its maintainers register it.';
const INVALID = 'Type a repo as owner/repo, or paste its GitHub link.';

/**
 * Whether an error means GitHub didn't answer: GitHub's own error, or a
 * network failure or timeout on the way to it, which fetch throws as a
 * TypeError or a DOMException. The page shows GITHUB_SILENT for each, and
 * never the error itself.
 */
function gitHubDidntAnswer(error: unknown): error is Error {
  if (error instanceof GitHubError || error instanceof TypeError) return true;
  return error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

/** What the page shows under the form for the repo typed. */
export type RequestView =
  /** Nothing typed: the form alone. */
  | { state: 'blank' }
  /** The words for what was typed, when it names no repo or the person can't ask. */
  | { state: 'refused'; words: string }
  /** Signed out: the repo as typed, and what sign-in comes back to. */
  | { state: 'signed_out'; repo: string; next: string }
  | { state: 'not_eligible'; repo: string; reason: string }
  | {
      state: 'ready';
      repo: string;
      status: RequestStatus;
      words: string;
      projectUrl: string | null;
      requested: boolean;
      requestedAt: number | null;
      stars: number;
      pushedAt: number | null;
    };

export interface RequestPage {
  /** The site's origin, for the prompt and the markdown's links. */
  origin: string;
  signedIn: boolean;
  /** What is in the input: what was typed, kept as sent. */
  typed: string;
  /** When the page was read, for how long ago the repo was pushed. */
  now: number;
  view: RequestView;
  /** What the last form did, and whether it recorded or took back a request. */
  notice: { text: string; ok: boolean } | null;
}

export type RequestPageResult = RequestPage;

/** What a notice on /request is signed for: its outcome and the person it is for, so it shows to no one else. */
function noticePurpose(githubId: number, ok: boolean): string {
  return `request-notice:${ok ? 'ok' : 'refused'}:${String(githubId)}`;
}

async function readNotice(signedIn: SignedIn | null, params: NoticeParams): Promise<RequestPage['notice']> {
  if (signedIn === null) return null;
  for (const ok of [true, false]) {
    const text = await verifiedNotice(noticePurpose(signedIn.githubId, ok), params);
    if (text !== null) return { text, ok };
  }
  return null;
}

/**
 * What /request shows the person this request is from. Anyone signed out
 * reads nothing from GitHub or the database. A repo is read only for a
 * signed-in person who typed one, with their token, and nothing is recorded.
 */
export async function loadRequestPage(request: Request, search: RequestSearch): Promise<{ page: RequestPage; setCookies: string[] }> {
  const origin = siteOrigin(request);
  const now = Date.now();
  const { signedIn, setCookies } = await readSignedIn(request);
  const typed = (search.repo ?? '').slice(0, MAX_REQUEST_INPUT);
  const notice = await readNotice(signedIn, search);
  const base = { origin, signedIn: signedIn !== null, typed, now, notice };
  if (typed.trim() === '') return { page: { ...base, view: { state: 'blank' } }, setCookies };

  const named = repoFromRequest(typed, [gitHubUrls().web, 'https://github.com', origin], origin);
  if (named === null) return { page: { ...base, view: { state: 'refused', words: INVALID } }, setCookies };
  if (signedIn === null) {
    return { page: { ...base, view: { state: 'signed_out', repo: named, next: nextFor('request', named) } }, setCookies };
  }

  try {
    const look = await lookAtRequest(env.DB, siteCaller(signedIn, origin), typed, origin);
    if (look.state === 'invalid') return { page: { ...base, view: { state: 'refused', words: INVALID } }, setCookies };
    if (look.state === 'blocked') return { page: { ...base, view: { state: 'refused', words: BLOCKED } }, setCookies };
    if (look.state === 'not_eligible') return { page: { ...base, view: look }, setCookies };
    const { status } = look;
    return { page: { ...base, view: { ...look, words: status === 'not_listed' ? NOT_LISTED_WORDS : REQUEST_STATUS_WORDS[status] } }, setCookies };
  } catch (error) {
    if (!gitHubDidntAnswer(error)) throw error;
    console.error(`/request didn't read ${named}: ${error.message}`);
    return { page: { ...base, view: { state: 'refused', words: GITHUB_SILENT } }, setCookies };
  }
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

/** The person, sent back to /request with the repo and a signed notice of what the form did. */
async function backWithRequestNotice(signedIn: SignedIn, repo: string, said: string, ok: boolean, setCookies: string[]): Promise<Response> {
  const notice = said.slice(0, 2000);
  const query = new URLSearchParams({
    repo,
    notice,
    sig: await signNotice(noticePurpose(signedIn.githubId, ok), notice),
  });
  return seeOther(`/request?${query.toString()}`, setCookies);
}

/**
 * Answers a form posted to /request: Request or Withdraw. It has to come
 * from the site's own pages, by its Origin. Someone signed out goes to sign
 * in, and comes back to the repo. It acts only as the signed-in person, by
 * requestRepo's rules, and sends them back to the page, which says what it did.
 */
export async function answerRequestForm(request: Request): Promise<Response> {
  const origin = siteOrigin(request);
  if (request.headers.get('origin') !== origin) return text(403, 'Refused: this form was sent from another site.');
  const { signedIn, setCookies } = await readSignedIn(request);
  const form = await request.formData().catch(() => new FormData());
  const sent = form.get('repo');
  const typed = (typeof sent === 'string' ? sent : '').slice(0, MAX_REQUEST_INPUT);
  if (signedIn === null) {
    const named = repoFromRequest(typed, [gitHubUrls().web, 'https://github.com', origin], origin);
    return seeOther(signInPath(named === null ? null : nextFor('request', named)), setCookies);
  }

  const withdraw = form.get('action') === 'withdraw';
  try {
    const answer = await requestRepo(env.DB, siteCaller(signedIn, origin), { repo: typed, withdraw }, origin, Date.now());
    if ('code' in answer) {
      const said = answer.code === 'donor_blocked' ? BLOCKED : answer.message;
      return await backWithRequestNotice(signedIn, typed, said, false, setCookies);
    }
    const said = withdraw
      ? `Withdrew your request for ${answer.repo}.`
      : answer.requested
        ? `Requested ${answer.repo}. ${answer.status === 'not_listed' ? NOT_LISTED_WORDS : answer.message}`
        : `${answer.repo}: ${answer.message}`;
    return await backWithRequestNotice(signedIn, answer.repo, said, true, setCookies);
  } catch (error) {
    if (!gitHubDidntAnswer(error)) throw error;
    console.error(`/request didn't answer a form: ${error.message}`);
    return backWithRequestNotice(signedIn, typed, GITHUB_SILENT, false, setCookies);
  }
}
