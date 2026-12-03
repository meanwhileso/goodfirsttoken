import type { ToolOutput } from '@goodfirsttoken/core';
import { followUpWhat, plural, readInPartText, type FollowUpShape } from '@goodfirsttoken/core/text';
import type { Host } from './bridge';
import { h } from './dom';
import { expires, isObject, issueHead, link, listOf, notice } from './parts';

// The review queue view: my_work's answer. Each piece of work waiting to
// open as a PR has its diff, its notes, and an Open PR button, which calls
// open_pr through the host with the donor's own connection. The server's
// checks decide, and a refusal shows its own text. The follow-ups, the
// claims in progress, and the open PRs are listed after it. A field the view
// doesn't know is left out, so the answer can grow without breaking it.

type MyWork = ToolOutput<'my_work'>;
type ReadyItem = MyWork['readyToOpen'][number];
type WorkingClaim = MyWork['working'][number];
type ReadInPart = MyWork['readInPart'][number];
type OpenPr = MyWork['openPrs'][number];
type PrToOpen = NonNullable<ReadyItem['toOpen']>;

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function section(title: string, items: HTMLElement[]): HTMLElement | null {
  if (items.length === 0) return null;
  return h('div', { class: 'view-section' }, h('h2', { class: 'view-section__title' }, title), items);
}

/**
 * Pushed work cleared to open: the button that opens GitHub's form for its
 * PR, from the clearance. When the description is too long for the link,
 * the form fills in the title alone, and the description is here to paste.
 */
function clearedPart(host: Host, toOpen: PrToOpen): HTMLElement {
  const paste = toOpen.bodyInLink
    ? null
    : h(
        'label',
        { class: 'view-label' },
        h('span', null, 'The description is too long to fill in from a link. Paste it into the form.'),
        h('textarea', { class: 'view-field', rows: 8, readonly: true, 'aria-label': 'PR description to paste' }, toOpen.body),
      );
  // Only the short line is a status. The description to paste is read when the donor wants it.
  return h(
    'div',
    { class: 'view-cleared' },
    h(
      'p',
      { class: 'view-quiet', role: 'status' },
      toOpen.bodyInLink ? "GitHub's form opens with the title and description filled in." : "GitHub's form opens with the title filled in.",
    ),
    paste,
    h('p', { class: 'view-quiet' }, 'Good First Token records the PR once it is open.'),
    h('div', { class: 'cluster view-actions' }, link(host, toOpen.compareUrl, 'Open the PR on GitHub', 'btn btn--primary btn--sm')),
  );
}

/**
 * An item waiting to open as a PR. `told` holds what the agent heard of each
 * PR the queue opened so far. A context update takes the place of the one
 * before it, so each one names them all.
 */
function readyItem(host: Host, item: ReadyItem, told: string[]): HTMLElement {
  const size = item.additions === null || item.deletions === null ? null : `+${String(item.additions)} -${String(item.deletions)}`;
  // Work open_pr cleared already waits only for its PR to open on GitHub,
  // or, once the donor opened it, for Good First Token to record it.
  const cleared = isObject(item.toOpen) ? item.toOpen : null;
  const ownPr = isObject(item.prFromBranch) ? item.prFromBranch : null;
  const waitsOnGitHub = cleared !== null || ownPr !== null;
  const description =
    item.personWrittenDescription && !waitsOnGitHub
      ? h('textarea', { class: 'view-field', rows: 5, 'aria-label': 'Your PR description, in your own words' })
      : null;
  const open = h('button', { type: 'button', class: 'btn btn--primary btn--sm' }, 'Open PR');
  const diff = link(host, item.diffUrl, 'Read the diff', 'btn btn--sm');
  const actions = h('div', { class: 'cluster view-actions' }, diff, !waitsOnGitHub && open);
  const status = h('div', { class: 'view-status' });
  if (ownPr !== null) {
    status.appendChild(
      h('p', { class: 'view-notice view-notice--note', role: 'status' }, 'Your PR is open on GitHub: ', link(host, ownPr.url, ownPr.url), '. Good First Token records it.'),
    );
  } else if (cleared !== null) {
    status.appendChild(clearedPart(host, cleared));
  } else if (!item.openable) {
    open.disabled = true;
    status.appendChild(notice(`Can't open it now: ${item.reason ?? 'Release the claim with release_claim.'}`, 'note'));
  }

  open.addEventListener('click', () => {
    void (async () => {
      status.replaceChildren();
      open.disabled = true;
      open.textContent = 'Opening';
      const written = description?.value.trim() ?? '';
      const answer = await host.callTool('open_pr', { claimId: item.claimId, ...(written === '' ? {} : { description: written }) });
      if (answer.isError || !isObject(answer.data)) {
        open.textContent = 'Open PR';
        open.disabled = false;
        status.appendChild(notice(answer.text || "The work wasn't cleared to open.", 'refused'));
        return;
      }
      const opened = answer.data as ToolOutput<'open_pr'>;
      // The diff stays, for the donor to read again.
      open.remove();
      description?.closest('label')?.remove();
      // The work is cleared, and the donor opens its PR on GitHub's form.
      if (isObject(opened.toOpen)) status.appendChild(clearedPart(host, opened.toOpen));
      // The agent hears of it at its next turn, so it records the PR.
      // When the host won't tell it, the donor can.
      told.push(answer.text);
      await host.updateContext(told.join('\n')).catch(() => {
        status.appendChild(notice(`Tell your agent you cleared claim ${item.claimId} to open as a PR.`, 'note'));
      });
    })();
  });

  return h(
    'article',
    { class: 'view-item view-ready' },
    issueHead(item.issue, item.title),
    h('p', { class: 'view-meta' }, [`claim ${item.claimId}`, size, `${item.agent} (${item.model})`, expires(item)].filter(Boolean).join(' · ')),
    text(item.summary) && h('blockquote', { class: 'quote view-summary' }, item.summary),
    text(item.checks) && h('p', { class: 'view-quiet' }, `checked: ${item.checks}`),
    item.prOnIssue &&
      h(
        'p',
        { class: 'view-notice view-notice--note' },
        'A PR is already open on the issue: ',
        link(host, item.prOnIssue.url, item.prOnIssue.url),
        '. Open this one if a second PR helps.',
      ),
    description && h('label', { class: 'view-label' }, h('span', null, 'The project asks you to write the PR description.'), description),
    actions,
    status,
  );
}

const KINDS = new Set(['review', 'line', 'conversation', 'checks', 'conflict']);

/** A follow-up, with the reviewer's words, or what GitHub shows, kept as text. */
function followUpItem(host: Host, followUp: Record<string, unknown>): HTMLElement {
  const pr = isObject(followUp.pr) ? followUp.pr : {};
  const ref = text(pr.repo) && typeof pr.number === 'number' ? `${String(pr.repo)}#${String(pr.number)}` : '';
  const kind = text(followUp.kind);
  // An answer from before follow-ups had kinds names none, and was a review or a comment on a line.
  const shape = {
    kind: KINDS.has(kind ?? '') ? kind : text(followUp.path) === null ? 'review' : 'line',
    reviewer: text(followUp.reviewer),
    authorKind: followUp.authorKind === 'bot' ? 'bot' : text(followUp.reviewer) === null ? null : 'maintainer',
    path: text(followUp.path),
  } as FollowUpShape;
  const linkText = kind === 'checks' ? 'the checks on GitHub' : kind === 'conflict' ? 'the PR on GitHub' : 'the comment on GitHub';
  // The claim and the follow-up's ID, which sort_follow_ups and submit_work's answers take.
  const ids = [text(followUp.claimId) && `claim ${String(followUp.claimId)}`, text(followUp.followUpId) && `follow-up ${String(followUp.followUpId)}`]
    .filter(Boolean)
    .join(' · ');
  const question = followUp.state === 'waiting_donor' ? text(followUp.question) : null;
  return h(
    'article',
    { class: 'view-item' },
    issueHead(text(followUp.issue) ?? '', text(followUp.title) ?? ''),
    h('p', { class: 'view-meta' }, 'PR ', link(host, pr.url, ref), ids && ` · ${ids}`),
    h('p', { class: 'view-quiet' }, followUpWhat(shape)),
    text(followUp.comment) && h('blockquote', { class: 'quote view-summary view-quiet' }, followUp.comment as string),
    question && notice(`Waiting for you. Your agent asked: ${question}`, 'note'),
    text(followUp.commentUrl) && h('p', { class: 'view-links' }, link(host, followUp.commentUrl, linkText)),
  );
}

function readInPartItem(host: Host, item: ReadInPart): HTMLElement {
  return h(
    'article',
    { class: 'view-item' },
    h('p', { class: 'view-meta' }, `${item.issue} · claim ${item.claimId} · PR ${item.pr.repo}#${String(item.pr.number)}`),
    h('p', { class: 'view-quiet' }, readInPartText(item)),
    h('p', { class: 'view-links' }, link(host, item.pr.url, 'Read the rest on GitHub')),
  );
}

/** An open PR, as a link to it on GitHub. */
function openPrItem(host: Host, item: OpenPr): HTMLElement {
  const pr: Record<string, unknown> = isObject(item.pr) ? item.pr : {};
  const ref = text(pr.repo) && typeof pr.number === 'number' ? `${String(pr.repo)}#${String(pr.number)}` : 'the PR';
  return h('article', { class: 'view-item' }, h('p', { class: 'view-meta' }, text(item.issue) && `${item.issue} · `, link(host, pr.url, `PR ${ref}`)));
}

function workingItem(host: Host, claim: WorkingClaim): HTMLElement {
  return h(
    'article',
    { class: 'view-item' },
    issueHead(claim.issue, claim.title),
    h('p', { class: 'view-meta' }, [`claim ${claim.claimId}`, expires(claim)].filter(Boolean).join(' · ')),
    !claim.resumable && notice(`Can't go on: ${claim.reason ?? 'Release it with release_claim.'}`, 'note'),
    h('p', { class: 'view-links' }, link(host, claim.liveUrl, 'watch it on the issue page')),
  );
}

/**
 * my_work's answer as the review queue. It is drawn from the answer's data
 * alone: the answer's text is written for the agent, with run IDs in it, and
 * some hosts send the data there as JSON.
 */
export function renderReview(host: Host, data: Record<string, unknown>): HTMLElement[] {
  const ready = listOf<ReadyItem>(data.readyToOpen);
  const followUps = listOf<Record<string, unknown>>(data.followUps);
  const working = listOf<WorkingClaim>(data.working);
  const readInPart = listOf<ReadInPart>(data.readInPart);
  const openPrs = listOf<OpenPr>(data.openPrs);
  const more = typeof data.moreFollowUps === 'number' ? data.moreFollowUps : 0;
  if (ready.length + followUps.length + working.length + readInPart.length + openPrs.length === 0 && more === 0) {
    return [h('p', { class: 'view-quiet view-item' }, 'Nothing waiting.')];
  }
  const told: string[] = [];
  return [
    section(`Follow-ups (${String(followUps.length)})`, followUps.map((f) => followUpItem(host, f))),
    more > 0 ? h('p', { class: 'view-quiet view-item' }, `${plural(more, 'more follow-up')} wait. They list here as the ones above settle or wait for a reviewer.`) : null,
    section(`PRs read in part (${String(readInPart.length)})`, readInPart.map((item) => readInPartItem(host, item))),
    ready.length === 0
      ? openPrs.length === 0 ? h('p', { class: 'view-quiet view-item' }, 'No work waits to open as a PR.') : null
      : section(`Ready to open as a PR (${String(ready.length)})`, ready.map((item) => readyItem(host, item, told))),
    section(`In progress (${String(working.length)})`, working.map((claim) => workingItem(host, claim))),
    section(`Open PRs (${String(openPrs.length)})`, openPrs.map((item) => openPrItem(host, item))),
  ].filter((part): part is HTMLElement => part !== null);
}

/** The frame's title for the queue. */
export function reviewTitle(data: Record<string, unknown>): string {
  const ready = listOf(data.readyToOpen).length;
  return ready === 0 ? 'review queue' : `review queue: ${plural(ready, 'PR')} to open`;
}
