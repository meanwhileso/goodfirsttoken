import { tools, validate, type ProjectStatus } from '@goodfirsttoken/core';
import type { Caller } from '../auth/permissions';
import { removalState, requestRemovalAs, type RemovalState } from '../mcp/maintainer';
import { askedOn } from '../requests/words';

// "remove from Good First Token" on a project's settings page: asking its
// admins to remove the repo, and withdrawing the request. Both run
// request_removal as the signed-in person. status-form.ts answers the posts.
// The rules are in docs/how-it-works.md, under Asking to be removed.

export const NOTHING = 'Nothing changed.';

/** A reason request_removal doesn't take, as the person typed it, and what is wrong with it. */
export interface RemovalDraft {
  reason: string;
  problem: string;
}

export interface RemovalPanel extends RemovalState {
  /** False while a request waits, and for a repo removed before, which has nothing to ask for. */
  canAsk: boolean;
  /** The reason a post was refused for, for the form to keep. */
  draft: RemovalDraft | null;
}

/** The section when GitHub stopped answering, which says nothing about the project but keeps the draft. */
export function unreadPanel(draft: RemovalDraft): RemovalPanel {
  return { waiting: null, onDoNotList: false, lastWithdrawn: null, canAsk: true, draft };
}

/** The section, for someone whose role on the repo was checked. */
export async function removalPanel(
  project: { repo: string; status: ProjectStatus },
  githubId: number,
  draft: RemovalDraft | null,
): Promise<RemovalPanel> {
  const state = await removalState(project.repo, githubId);
  // A registration that waits can be approved off the do-not-list, so it can be asked for.
  const removed = state.onDoNotList && project.status !== 'pending';
  return { ...state, canAsk: state.waiting === null && !removed, draft };
}

/** The reason a form sent, as request_removal takes it, or the draft to show again when it doesn't. */
export function readReason(repo: string, form: FormData): { reason: string } | RemovalDraft {
  const sent = form.get('reason');
  const typed = typeof sent === 'string' ? sent : '';
  const input = validate(tools.request_removal.input, { repo, reason: typed });
  if (input.ok) return { reason: input.value.reason ?? '' };
  return { reason: typed, problem: input.problems.map(({ field, message }) => `The ${field} ${message}.`).join(' ') };
}

/** Asks for the repo to be removed, and says what that did. */
export async function askToBeRemoved(caller: Caller, repo: string, form: FormData, now: number): Promise<string> {
  const read = readReason(repo, form);
  if ('problem' in read) return `${NOTHING} ${read.problem}`;
  const result = await requestRemovalAs(caller, { repo, reason: read.reason, withdraw: false }, now);
  if (result.changed) return `Asked Good First Token's admins to remove ${result.repo}. The request waits for an admin.`;
  if (!result.waiting) return `${NOTHING} ${result.repo} is on the do-not-list already.`;
  return `${NOTHING} ${asker(result)} asked to remove it${on(result)}, and that request still waits.`;
}

/** Withdraws the request that waits, and says whose it was. */
export async function withdrawRemoval(caller: Caller, repo: string, now: number): Promise<string> {
  const result = await requestRemovalAs(caller, { repo, withdraw: true }, now);
  if (!result.changed) return `${NOTHING} No request to remove ${result.repo} waits.`;
  return `Withdrew the request ${asker(result)} made${on(result)} to remove ${result.repo}.`;
}

const asker = ({ requestedBy }: { requestedBy: string | null }) => (requestedBy === null ? 'a maintainer' : `@${requestedBy}`);
const on = ({ requestedAt }: { requestedAt: string | null }) =>
  requestedAt === null ? '' : ` on ${askedOn(Date.parse(requestedAt))}`;
