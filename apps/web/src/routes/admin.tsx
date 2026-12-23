import {
  ADMIN_QUEUE_PAGE,
  changeWhyNote,
  crawlPriorityReasonText,
  delistingText,
  doNotListNote,
  moreRemovalsWithdrawnNote,
  productName,
  removalProjectNote,
  removalWaitsNote,
  removalWithdrawnNote,
  requestersNote,
  type ToolOutputInput,
} from '@goodfirsttoken/core';
import { createFileRoute, Link, notFound, redirect } from '@tanstack/react-router';
import { useId, type CSSProperties, type ReactNode } from 'react';
import { getAdminPage, type AdminPage, type PageKind, type PolicyListing } from '../admin/data';
import { answerAdminForm } from '../admin/page';
import { ADMIN_PATH } from '../admin/paths';
import { SiteNav } from '../auth/SiteNav';
import { Button } from '../components/Button';
import { Tag } from '../components/Chip';
import { Footer } from '../components/Footer';
import { Marker } from '../components/Marker';
import { Quote } from '../components/Quote';
import { SplitBadge, SplitBadges } from '../components/SplitBadge';
import adminCss from '../styles/admin-page.css?url';
import { routeHead } from '../readable/head';

// The admin pages (brand/brief-website.md), which replaced prototype/admin.html: the
// maintainers' requests to be removed, the crawler's finds and the
// registrations waiting for an admin, the projects listed from a policy, a
// form to list a project, and the blocked donors.
// Only admins see it. Its forms post to /admin, and go through the same
// actions as the admin's MCP tools (src/admin/).
export const Route = createFileRoute('/admin')({
  // The server checks `after` as admin_queue checks it, and shows no queue
  // for a value that isn't a page.
  validateSearch: (search: Record<string, unknown>): { notice?: string; sig?: string; after?: string } => ({
    ...(typeof search.notice === 'string' ? { notice: search.notice } : {}),
    ...(typeof search.sig === 'string' ? { sig: search.sig } : {}),
    ...(typeof search.after === 'string' ? { after: search.after } : {}),
  }),
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    const result = await getAdminPage({ data: deps });
    if (result.state === 'signed_out') throw redirect({ to: '/sign-in' });
    if (result.state === 'not_found') throw notFound();
    return result.page;
  },
  head: ({ loaderData, matches }) =>
    routeHead(matches, { title: loaderData ? `Admin · ${productName}` : `Not found · ${productName}`, path: null }, [
      { rel: 'stylesheet', href: adminCss },
    ]),
  server: {
    handlers: {
      POST: ({ request }) => answerAdminForm(request),
    },
  },
  component: Admin,
  notFoundComponent: NotFound,
});

type QueueItem = ToolOutputInput<'admin_queue'>['items'][number];
type Settings = QueueItem['settings'];

const YEAR = 365 * 24 * 60 * 60 * 1000;
const UNITS: [number, string][] = [
  [YEAR, 'year'],
  [30 * 24 * 60 * 60 * 1000, 'month'],
  [24 * 60 * 60 * 1000, 'day'],
  [60 * 60 * 1000, 'hour'],
  [60 * 1000, 'minute'],
];

/** How long ago, like `3 hours`, from the time the page was read, so the server and the page agree. */
function span(then: string, now: number): string {
  const elapsed = Math.max(0, now - Date.parse(then));
  for (const [size, unit] of UNITS) {
    const n = Math.floor(elapsed / size);
    if (n >= 1) return `${String(n)} ${unit}${n === 1 ? '' : 's'}`;
  }
  return 'under a minute';
}

function tierName(tier: PolicyListing['policy']['tier']): string {
  return tier === 'invites_agents' ? 'invites agents' : 'allows with conditions';
}

/**
 * The repo's facts from GitHub, or why there are none. When GitHub no longer
 * takes the admin's token, the banner says to sign in again, and the item
 * says nothing more.
 */
function Facts({ item, now, signInAgain }: { item: QueueItem; now: number; signInAgain: boolean }) {
  const facts = item.facts;
  if (facts === null) {
    if (signInAgain) return null;
    return item.factsMissing === 'no_answer' ? (
      <p className="admin-item__warning">
        GitHub didn't answer when asked about {item.repo}. Load the page again for its facts.
      </p>
    ) : (
      <p className="admin-item__warning">GitHub showed no public repo named {item.repo} just now.</p>
    );
  }
  return (
    <SplitBadges>
      <SplitBadge rule="stars" value={facts.stars.toLocaleString('en-US')} />
      <SplitBadge rule="created" value={`${span(facts.createdAt, now)} ago`} />
      <SplitBadge rule="last push" value={`${span(facts.pushedAt, now)} ago`} />
      <SplitBadge rule="owner" value={`${span(facts.ownerCreatedAt, now)} old`} />
    </SplitBadges>
  );
}

/** The settings as badges, for the ones given. */
function SettingsBadges({ settings }: { settings: Settings }) {
  const badges: ReactNode[] = [];
  const add = (rule: string, value: string, strict?: boolean) =>
    badges.push(<SplitBadge key={rule} rule={rule} value={value} strict={strict} />);
  if (settings.tags !== undefined) add('tags', settings.tags.length > 0 ? settings.tags.join(', ') : 'none');
  if (settings.excludedTags !== undefined && settings.excludedTags.length > 0) add('excluded', settings.excludedTags.join(', '));
  if (settings.issueRepo) add('issues in', settings.issueRepo);
  if (settings.prMode !== undefined) add('PRs', settings.prMode, settings.prMode === 'reviewed');
  if (settings.whoCanClaim !== undefined) add('claim', settings.whoCanClaim);
  if (settings.personWrittenDescription !== undefined) {
    add('description', settings.personWrittenDescription ? 'person writes' : 'agent may write');
  }
  if (settings.disclosure?.trailer) add('disclose', `${settings.disclosure.trailer}:`);
  if (settings.claUrl !== undefined) add('CLA', settings.claUrl ?? 'none');
  if (settings.claimsPerIssue !== undefined) add('slots', String(settings.claimsPerIssue));
  if (settings.openPrsPerDonor !== undefined) add('open PRs each', String(settings.openPrsPerDonor));
  return badges.length > 0 ? <SplitBadges>{badges}</SplitBadges> : <p className="small muted">None suggested.</p>;
}

function Block({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="admin-item__block">
      <span className="mono small faint">{label}</span>
      {children}
    </div>
  );
}

function ReasonField({ label, placeholder }: { label: string; placeholder: string }) {
  const id = useId();
  return (
    <div className="admin-field">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} name="reason" className="admin-textarea" required maxLength={500} placeholder={placeholder} />
    </div>
  );
}

const SOURCE_LABELS: Record<QueueItem['sources'][number]['about'], string> = {
  excludedTags: 'excluded tags',
  whoCanClaim: 'who can claim',
  disclosure: 'disclosure',
  personWrittenDescription: 'person-written PR description',
  claUrl: 'CLA',
  prMode: 'PR mode',
  tags: 'tags, the label the docs keep agents to',
  labelMissing: "no tags, since the docs keep agents to a label the repo doesn't have, or keeps for people",
  canary: 'a canary for agents that read the file. No setting comes from it',
};

/** The line in the repo's files behind each suggested setting, and any canary, as the files have them. */
function Sources({ item }: { item: QueueItem }) {
  if (item.sources.length === 0) return null;
  return (
    <Block label="the lines behind them, from the repo's files">
      {item.sources.map((source) => (
        <div
          key={`${source.about} ${source.path} ${source.line ?? ''}`}
          className="stack"
          style={{ '--gap': '6px' } as CSSProperties}
        >
          <span className="mono small muted">
            {SOURCE_LABELS[source.about]} · {source.path}
          </span>
          {source.line !== null && <Quote>{source.line}</Quote>}
        </div>
      ))}
    </Block>
  );
}

/**
 * Every sentence in the repo's docs that names AI, with the rest of its
 * paragraph, as the files have them, for the admin to read before a verdict.
 */
function AiSentences({ item }: { item: QueueItem }) {
  if (item.aiSentences.length === 0 && item.moreAiSentences === 0) return null;
  return (
    <Block label="every sentence in its docs that names AI, with the rest of its paragraph. Read them before you decide">
      {item.aiSentences.map((sentence, i) => (
        <div key={`${String(i)} ${sentence.path}`} className="stack" style={{ '--gap': '6px' } as CSSProperties}>
          <span className="mono small muted">{sentence.path}</span>
          {sentence.cutBefore && <span className="mono small muted">The paragraph starts earlier in the file.</span>}
          <Quote>{sentence.text}</Quote>
          {sentence.cutAfter && <span className="mono small muted">The paragraph goes on in the file.</span>}
        </div>
      ))}
      {item.moreAiSentences > 0 && (
        <span className="mono small muted">
          {item.moreAiSentences.toLocaleString('en-US')} more in the files. Read them there.
        </span>
      )}
    </Block>
  );
}

const READING_TIERS: Record<NonNullable<QueueItem['modelReading']>['tier'], string> = {
  invites_agents: 'invites agents',
  allows_with_conditions: 'allows with conditions',
  bans_or_restricts: 'bans or restricts',
  no_policy: 'no policy',
};

/** Where lines in a file are, like `AGENTS.md, line 12`. */
function placeOf(pointer: { path: string; startLine: number; endLine: number }): string {
  const span = pointer.startLine === pointer.endLine ? `line ${String(pointer.startLine)}` : `lines ${String(pointer.startLine)} to ${String(pointer.endLine)}`;
  return `${pointer.path}, ${span}`;
}

/** Lines in the repo's docs that try to steer a reader, as the model reader found them, quoted from the files. */
function Steering({ item }: { item: QueueItem }) {
  const reading = item.modelReading;
  if (!reading || reading.steering.length === 0) return null;
  return (
    <Block label="lines in its docs that try to steer a reader, as the model reader found them">
      {reading.steering.map((line) => (
        <div key={placeOf(line)} className="stack" style={{ '--gap': '6px' } as CSSProperties}>
          <span className="mono small muted">{placeOf(line)}</span>
          <Quote>{line.lines}</Quote>
        </div>
      ))}
    </Block>
  );
}

/**
 * What the model policy reader read in the docs: the reading the find stands
 * on, with the rules' tier when it differs, or for a find the crawler's rules
 * made before the model read policies, its shadow reading beside theirs. The tiers, each statement with its lines
 * quoted from the files and the model's note on it, and the model's
 * summary. The notes are text the model wrote from the repo's docs.
 */
function ModelReading({ item }: { item: QueueItem }) {
  const reading = item.modelReading;
  if (!reading) return null;
  const made = item.kind === 'policy_change' ? 'this policy change' : 'this find';
  const label =
    item.madeBy === 'model'
      ? `the model reader's reading, which made ${made}${item.rulesTier == null ? "" : `. The crawler's rules read the same docs as ${READING_TIERS[item.rulesTier]}`}`
      : `the model reader's reading of the same docs, in shadow, before the model decided. The rules' reading is the one acted on`;
  return (
    <Block label={label}>
      <SplitBadges>
        <SplitBadge rule="from its statements" value={READING_TIERS[reading.tier]} />
        <SplitBadge rule="the model said" value={READING_TIERS[reading.modelTier]} />
      </SplitBadges>
      {!reading.agree && <p className="small">The two tiers disagree.</p>}
      {reading.dropped > 0 && (
        <p className="small muted">
          {reading.dropped.toLocaleString('en-US')} of the model&apos;s statements failed the check against the files, and were dropped.
        </p>
      )}
      {reading.statements.map((statement, i) => (
        <div key={`${String(i)} ${placeOf(statement)}`} className="stack" style={{ '--gap': '6px' } as CSSProperties}>
          <span className="mono small muted">
            {statement.about}
            {statement.label !== null && ` · ${statement.label}`}
            {statement.value !== null && ` · ${statement.value}`} · {placeOf(statement)}
          </span>
          <Quote>{statement.lines}</Quote>
          {statement.why !== '' && <p className="small muted">the model&apos;s note: {statement.why}</p>}
        </div>
      ))}
      {reading.summary !== '' && <p className="small muted">the model&apos;s summary: {reading.summary}</p>}
    </Block>
  );
}

/**
 * The model reader's suggested tags for a find the crawler's rules made,
 * from its label check, in shadow, beside the rules': each with its open issue count, and the tags it would set.
 * Label names are the repo's text.
 */
function ModelTags({ item }: { item: QueueItem }) {
  const labels = item.modelReading?.labels;
  // A find the model made suggests its own tags, above.
  if (!labels || item.madeBy === 'model') return null;
  return (
    <Block label="the model reader's suggested tags from the same labels, in shadow">
      {labels.suggestedTags.length === 0 ? (
        <p className="small muted">none</p>
      ) : (
        <div className="admin-item__labels">
          {labels.suggestedTags.map((tag) => (
            <span key={tag.name} className="cluster" style={{ '--gap': '8px' } as CSSProperties}>
              <Tag>{tag.name}</Tag>
              <span className="mono small muted">{tag.openIssues.toLocaleString('en-US')} open</span>
            </span>
          ))}
        </div>
      )}
      <p className="small muted">the tags it would set: {labels.tags.length === 0 ? 'none' : labels.tags.join(', ')}</p>
      {labels.dropped > 0 && (
        <p className="small muted">
          {labels.dropped.toLocaleString('en-US')} of the labels the model named weren&apos;t ones it was sent, or rested on a statement it
          wasn&apos;t sent, and were dropped.
        </p>
      )}
    </Block>
  );
}

function DoNotListNote({ item }: { item: QueueItem }) {
  return item.onDoNotList ? <p className="admin-item__warning">{doNotListNote(item.kind)}</p> : null;
}

/**
 * On a registration or crawler find, a request to remove the same repo that
 * waits, which blocks approving it, and the first few that someone other
 * than their asker withdrew since the repo was last removed, with a count of
 * the rest.
 */
function RemovalWaitsNote({ item }: { item: QueueItem }) {
  if (item.kind === 'removal') return null;
  return (
    <>
      {item.removalWaits === true && <p className="admin-item__warning">{removalWaitsNote(item.kind)}</p>}
      {(item.removalsWithdrawn ?? []).map((withdrawn) => (
        <p key={`${withdrawn.requestedBy} ${withdrawn.withdrawnAt}`} className="admin-item__warning">
          {removalWithdrawnNote(withdrawn)}
        </p>
      ))}
      {(item.moreRemovalsWithdrawn ?? 0) > 0 && (
        <p className="admin-item__warning">{moreRemovalsWithdrawnNote(item.moreRemovalsWithdrawn ?? 0)}</p>
      )}
    </>
  );
}

function DiscoveryEvidence({ item }: { item: QueueItem }) {
  const evidence = item.evidence;
  if (evidence == null) return null;
  return (
    <Block label="discovery evidence">
      <p className="small strong">{item.priority?.qualifies ? 'Discovery priority qualifies.' : 'Discovery priority does not qualify.'}</p>
      {item.priority && item.priority.reasons.length > 0 && <p className="small muted">{item.priority.reasons.map((reason) => crawlPriorityReasonText[reason]).join(' ')}</p>}
      <p className="small">Review AI policy separately.</p>
      <p className="small">
        @{evidence.maintainerGitHubLogin}, {evidence.role}.{' '}
        <a href={evidence.roleSourceUrl}>role source</a>{' · '}
        <a href={evidence.identitySourceUrl}>identity source</a>
      </p>
      <p className="small">
        <a href={evidence.postUrl}>@{evidence.xHandle}&apos;s {evidence.postKind} post</a>{' · '}
        {evidence.publishedAt}{' · '}{evidence.timePrecision === 'date' ? 'date only, UTC midnight' : 'exact UTC'}
      </p>
      <p className="mono small muted">
        {evidence.stars.toLocaleString('en-US')} stars · {evidence.public ? 'public' : 'private'} · {evidence.archived ? 'archived' : 'unarchived'}<br />
        pushed {evidence.pushedAt}<br />
        metadata checked {evidence.metadataCheckedAt}<br />
        role and activity checked {evidence.evidenceCheckedAt}<br />
        verifier GitHub ID {evidence.verifierGitHubId}
      </p>
      {evidence.note && <Quote>{evidence.note}</Quote>}
    </Block>
  );
}

function Requesters({ item }: { item: QueueItem }) {
  const note = requestersNote(item.requests);
  return note && <p className="admin-item__requests small">{note}</p>;
}

function Candidate({ item, now, signInAgain }: { item: QueueItem; now: number; signInAgain: boolean }) {
  const titleId = useId();
  const tagsId = useId();
  const tierId = useId();
  const policy = item.policy;
  const tags = item.settings.tags ?? item.suggestedTags.map((tag) => tag.name);
  return (
    <article className="admin-item" aria-labelledby={titleId}>
      <div className="stack" style={{ '--gap': '6px' } as CSSProperties}>
        <h3 id={titleId} className="admin-item__repo">
          {item.repo}
        </h3>
        <span className="mono small muted">found {span(item.requestedAt, now)} ago</span>
      </div>
      <Facts item={item} now={now} signInAgain={signInAgain} />
      <Requesters item={item} />
      <Steering item={item} />
      <DiscoveryEvidence item={item} />
      {policy && (
        <Quote>
          &ldquo;{policy.quote}&rdquo;{' '}
          <a className="mono small" href={policy.url}>
            {policy.url.replace(/^https:\/\//, '')}
          </a>
        </Quote>
      )}
      <Block label={item.madeBy === 'model' ? 'what the model reader read from it' : "what the crawler's rules read from it"}>
        <SplitBadges>
          {policy && <SplitBadge rule="tier" value={tierName(policy.tier)} strict />}
        </SplitBadges>
        <SettingsBadges settings={item.settings} />
      </Block>
      <Sources item={item} />
      <AiSentences item={item} />
      <ModelReading item={item} />
      {item.suggestedTags.length > 0 && (
        <Block label="labels that could mean ready for help">
          <div className="admin-item__labels">
            {item.suggestedTags.map((tag) => (
              <span key={tag.name} className="cluster" style={{ '--gap': '8px' } as CSSProperties}>
                <Tag>{tag.name}</Tag>
                <span className="mono small muted">{tag.openIssues.toLocaleString('en-US')} open</span>
              </span>
            ))}
          </div>
        </Block>
      )}
      <ModelTags item={item} />
      <DoNotListNote item={item} />
      <RemovalWaitsNote item={item} />
      <form method="post" action={ADMIN_PATH}>
        <input type="hidden" name="action" value="decide" />
        <input type="hidden" name="id" value={item.id} />
        <div className="admin-field">
          <label htmlFor={tagsId}>its own tags, separated by commas</label>
          <input id={tagsId} name="tags" className="admin-input admin-input--mono" defaultValue={tags.join(', ')} />
        </div>
        <div className="admin-field">
          <label htmlFor={tierId}>tier</label>
          <select id={tierId} name="tier" className="admin-select" defaultValue={policy?.tier ?? 'allows_with_conditions'}>
            <option value="invites_agents">invites agents</option>
            <option value="allows_with_conditions">allows with conditions</option>
          </select>
        </div>
        <ReasonField label="reason, needed to skip" placeholder="Why this project should stay out for now." />
        <div className="cluster admin-item__buttons">
          <Button type="submit" variant="danger" name="decision" value="reject">
            Skip
          </Button>
          <Button type="submit" variant="primary" name="decision" value="approve" formNoValidate>
            List from its policy
          </Button>
        </div>
      </form>
    </article>
  );
}

function Registration({ item, now, signInAgain }: { item: QueueItem; now: number; signInAgain: boolean }) {
  const titleId = useId();
  const notes = item.settings.agentNotes ?? '';
  return (
    <article className="admin-item" aria-labelledby={titleId}>
      <div className="stack" style={{ '--gap': '6px' } as CSSProperties}>
        <h3 id={titleId} className="admin-item__repo">
          {item.repo}
        </h3>
        <span className="mono small muted">
          from @{item.requestedBy} · {span(item.requestedAt, now)} ago
        </span>
      </div>
      <Facts item={item} now={now} signInAgain={signInAgain} />
      <Requesters item={item} />
      <DoNotListNote item={item} />
      <RemovalWaitsNote item={item} />
      <Block label="settings they chose">
        <SettingsBadges settings={item.settings} />
      </Block>
      <Block label="notes for agents">
        {notes === '' ? <p className="small muted">No notes.</p> : <p className="admin-item__note">{notes}</p>}
      </Block>
      <form method="post" action={ADMIN_PATH}>
        <input type="hidden" name="action" value="decide" />
        <input type="hidden" name="id" value={item.id} />
        <ReasonField label="reason, needed to reject" placeholder="What should they change? Their agent shows them this." />
        <div className="cluster admin-item__buttons">
          <Button type="submit" variant="danger" name="decision" value="reject">
            Reject
          </Button>
          <Button type="submit" variant="primary" name="decision" value="approve" formNoValidate>
            Approve and list
          </Button>
        </div>
      </form>
    </article>
  );
}

/** A maintainer's request to be removed. Their reason shows as their words, with a rule on the left. */
function Removal({ item, now, signInAgain }: { item: QueueItem; now: number; signInAgain: boolean }) {
  const titleId = useId();
  return (
    <article className="admin-item" aria-labelledby={titleId}>
      <div className="stack" style={{ '--gap': '6px' } as CSSProperties}>
        <h3 id={titleId} className="admin-item__repo">
          {item.repo}
        </h3>
        <span className="mono small muted">
          from @{item.requestedBy} · {span(item.requestedAt, now)} ago
        </span>
      </div>
      <Facts item={item} now={now} signInAgain={signInAgain} />
      <DoNotListNote item={item} />
      <Block label="their reason, in their own words">
        <Quote>&ldquo;{item.removal?.reason}&rdquo;</Quote>
      </Block>
      <p className="small">{removalProjectNote(item.repo, item.removal?.project ?? null)}</p>
      <form method="post" action={ADMIN_PATH}>
        <input type="hidden" name="action" value="remove" />
        <input type="hidden" name="repo" value={item.repo} />
        <div className="cluster admin-item__buttons">
          <Button type="submit" variant="danger">
            Remove
          </Button>
        </div>
      </form>
    </article>
  );
}

/** The quoted policy of a listing or a find, with its link. */
function PolicyQuote({ policy }: { policy: NonNullable<QueueItem['policy']> }) {
  return (
    <Quote>
      &ldquo;{policy.quote}&rdquo;{' '}
      <a className="mono small" href={policy.url}>
        {policy.url.replace(/^https:\/\//, '')}
      </a>
    </Quote>
  );
}

/**
 * A project Good First Token paused on its own, from the sync or the policy
 * crawler. Its reason is the one its maintainers read. While the sync has the
 * project delisted, nothing read from its repo shows.
 */
function Pause({ item, now }: { item: QueueItem; now: number }) {
  const titleId = useId();
  const pause = item.pause;
  return (
    <article className="admin-item" aria-labelledby={titleId}>
      <div className="stack" style={{ '--gap': '6px' } as CSSProperties}>
        <h3 id={titleId} className="admin-item__repo">
          {item.repo}
        </h3>
        <span className="mono small muted">paused by Good First Token {span(item.requestedAt, now)} ago</span>
      </div>
      <p className="small">Only an admin can resume it.</p>
      {pause?.reason != null && (
        <Block label="its reason, which its maintainers read">
          <p className="admin-item__note">{pause.reason}</p>
        </Block>
      )}
      {pause?.delisted != null && <p className="admin-item__warning">{`${delistingText(pause.delisted)} Nothing read from its repo shows here.`}</p>}
      {pause?.tookOver != null && (
        <p className="small">
          {`It took over a pause @${pause.tookOver.by} made ${span(pause.tookOver.at, now)} ago, `}
          {pause.tookOver.reason === null ? 'with no reason' : `with their reason, in their own words: ${JSON.stringify(pause.tookOver.reason)}`}
          . Resume puts that pause back, for them to lift.
        </p>
      )}
      <DoNotListNote item={item} />
      {pause?.ban != null && (
        <Block label="the line the policy crawler read as a ban, from the repo's files">
          <span className="mono small muted">{pause.ban.path}</span>
          {pause.ban.line === null ? <p className="small muted">The line is blank.</p> : <Quote>{pause.ban.line}</Quote>}
          <a className="mono small" href={pause.ban.url}>
            {pause.ban.url.replace(/^https:\/\//, '')}
          </a>
        </Block>
      )}
      <AiSentences item={item} />
      {item.policy && (
        <Block label="listed from its policy">
          <PolicyQuote policy={item.policy} />
        </Block>
      )}
      <form method="post" action={ADMIN_PATH}>
        <input type="hidden" name="action" value="decide" />
        <input type="hidden" name="id" value={item.id} />
        <ReasonField label="reason, needed to keep it paused" placeholder="Why it stays paused. Its maintainers read this." />
        <div className="cluster admin-item__buttons">
          <Button type="submit" variant="danger" name="decision" value="reject">
            Keep paused
          </Button>
          <Button type="submit" variant="primary" name="decision" value="approve" formNoValidate>
            Resume
          </Button>
        </div>
      </form>
    </article>
  );
}

/**
 * A listing whose policy the crawler reads differently now, beside the policy
 * it is listed from. While the sync has the project delisted, nothing read
 * from its repo shows. A change whose docs give no policy has none to list
 * the project from, so it can only be rejected.
 */
function PolicyChange({ item, now, signInAgain }: { item: QueueItem; now: number; signInAgain: boolean }) {
  const titleId = useId();
  const tierId = useId();
  const change = item.change;
  const delisted = change?.delisted ?? null;
  const why = changeWhyNote(item);
  return (
    <article className="admin-item" aria-labelledby={titleId}>
      <div className="stack" style={{ '--gap': '6px' } as CSSProperties}>
        <h3 id={titleId} className="admin-item__repo">
          {item.repo}
        </h3>
        <span className="mono small muted">
          read {span(item.requestedAt, now)} ago{change ? ` · the project is ${change.status} while it waits` : ''}
        </span>
      </div>
      <Facts item={item} now={now} signInAgain={signInAgain} />
      {delisted !== null && <p className="admin-item__warning">{`${delistingText(delisted)} Nothing read from its repo shows here.`}</p>}
      <DoNotListNote item={item} />
      {why !== false && <p className="small">{why}</p>}
      <Steering item={item} />
      {delisted === null && (
        <>
          <Block label="listed from now">
            {change?.listed ? <PolicyQuote policy={change.listed} /> : <p className="small muted">It is not listed from a policy now.</p>}
          </Block>
          <Block label="its docs now">
            {item.policy ? (
              <PolicyQuote policy={item.policy} />
            ) : (
              <p className="small muted">
                {item.madeBy === 'model'
                  ? 'The model reader read no policy in its docs now that welcomes AI help.'
                  : "The crawler's rules read no policy in its docs now that welcomes AI help."}
              </p>
            )}
          </Block>
        </>
      )}
      <Sources item={item} />
      <AiSentences item={item} />
      <ModelReading item={item} />
      <Block label="its settings now, which listing from the new policy keeps">
        <SettingsBadges settings={item.settings} />
      </Block>
      <form method="post" action={ADMIN_PATH}>
        <input type="hidden" name="action" value="decide" />
        <input type="hidden" name="id" value={item.id} />
        {item.policy && (
          <div className="admin-field">
            <label htmlFor={tierId}>tier</label>
            <select id={tierId} name="tier" className="admin-select" defaultValue={item.policy.tier}>
              <option value="invites_agents">invites agents</option>
              <option value="allows_with_conditions">allows with conditions</option>
            </select>
          </div>
        )}
        <ReasonField label="reason, needed to keep the listing as it is" placeholder="Why the listing stays as it is." />
        <div className="cluster admin-item__buttons">
          <Button type="submit" variant="danger" name="decision" value="reject">
            Keep the listing
          </Button>
          {item.policy && (
            <Button type="submit" variant="primary" name="decision" value="approve" formNoValidate>
              List from its new policy
            </Button>
          )}
        </div>
      </form>
    </article>
  );
}

function Listings({ listings }: { listings: PolicyListing[] }) {
  return (
    <section className="stack" aria-label="policy listings">
      <Marker as="h2" count={listings.length}>
        policy listings
      </Marker>
      {listings.length === 0 ? (
        <p className="admin__empty">No projects listed from a policy yet.</p>
      ) : (
        <ul className="admin-list mono small">
          {listings.map((listing) => (
            <li key={listing.repo}>
              <span className="strong">{listing.repo}</span>
              {listing.status !== 'approved' && <span className="faint"> · {listing.status}</span>}
              <br />
              <a href={listing.policy.url}>{tierName(listing.policy.tier)} ↗</a>
              {listing.policy.maintainerPost && (
                <span className="faint">
                  {' '}
                  · from a post by @{listing.policy.maintainerPost.xHandle}, its {listing.policy.maintainerPost.role}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ListByHand() {
  const ids = { repo: useId(), url: useId(), quote: useId(), tier: useId(), tags: useId() };
  return (
    <section className="stack" aria-label="list a project">
      <Marker as="h2">list a project</Marker>
      <form method="post" action={ADMIN_PATH}>
        <input type="hidden" name="action" value="add" />
        <div className="admin-field">
          <label htmlFor={ids.repo}>repository</label>
          <input id={ids.repo} name="repo" className="admin-input admin-input--mono" required placeholder="owner/repo" />
        </div>
        <div className="admin-field">
          <label htmlFor={ids.url}>link to where their docs welcome AI</label>
          <input id={ids.url} name="url" type="url" className="admin-input admin-input--mono" required placeholder="https://github.com/owner/repo/blob/main/CONTRIBUTING.md" />
        </div>
        <div className="admin-field">
          <label htmlFor={ids.quote}>their words, quoted exactly</label>
          <textarea id={ids.quote} name="quote" className="admin-textarea" required maxLength={2000} />
        </div>
        <div className="admin-field">
          <label htmlFor={ids.tier}>tier</label>
          <select id={ids.tier} name="tier" className="admin-select" defaultValue="allows_with_conditions">
            <option value="invites_agents">invites agents</option>
            <option value="allows_with_conditions">allows with conditions</option>
          </select>
        </div>
        <div className="admin-field">
          <label htmlFor={ids.tags}>its own tags, separated by commas</label>
          <input id={ids.tags} name="tags" className="admin-input admin-input--mono" required placeholder="help wanted" />
        </div>
        <Button type="submit" variant="primary">
          Add
        </Button>
      </form>
    </section>
  );
}

function Blocked({ blocked }: { blocked: AdminPage['blocked'] }) {
  const loginId = useId();
  const reasonId = useId();
  return (
    <section className="stack" aria-label="blocked donors">
      <Marker as="h2" count={blocked.length}>
        blocked donors
      </Marker>
      {blocked.length > 0 && (
        <ul className="admin-list mono small">
          {blocked.map((donor) => (
            <li key={donor.login} className="admin-list__row">
              <span>
                <span className="strong">@{donor.login}</span>
                {donor.reason !== null && (
                  <>
                    <br />
                    <span className="muted">{donor.reason}</span>
                  </>
                )}
              </span>
              <form method="post" action={ADMIN_PATH}>
                <input type="hidden" name="action" value="unblock" />
                <input type="hidden" name="login" value={donor.login} />
                <Button type="submit" size="sm" aria-label={`Unblock @${donor.login}`}>
                  Unblock
                </Button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <form method="post" action={ADMIN_PATH}>
        <input type="hidden" name="action" value="block" />
        <div className="admin-field">
          <label htmlFor={loginId}>block a GitHub user</label>
          <input id={loginId} name="login" className="admin-input admin-input--mono" required placeholder="@username" />
        </div>
        <div className="admin-field">
          <label htmlFor={reasonId}>reason, for the admins</label>
          <input id={reasonId} name="reason" className="admin-input" maxLength={500} />
        </div>
        <Button type="submit" variant="danger">
          Block
        </Button>
      </form>
    </section>
  );
}

/**
 * Where this page sits in the queue: how many more wait after it, with links
 * to the next page and back to the first. An address that names no page of
 * the queue shows why, and a link to the first page.
 */
function QueuePages({ page }: { page: AdminPage }) {
  if (page.badPage !== null) {
    return (
      <p className="admin__notice" role="alert">
        {page.badPage}{' '}
        <Link to={ADMIN_PATH} className="mono small">
          first page
        </Link>
      </p>
    );
  }
  if (page.more === 0 && !page.laterPage) return null;
  return (
    <nav className="cluster" aria-label="pages of the queue">
      <span className="mono small muted">
        {`The queue shows ${String(ADMIN_QUEUE_PAGE)} at a time, the longest waiting first. `}
        {page.more > 0 ? `${page.more.toLocaleString('en-US')} more wait after these.` : 'None wait after these.'}
      </span>
      {page.laterPage && (
        <Link to={ADMIN_PATH} className="mono small">
          first page
        </Link>
      )}
      {page.next !== null && (
        <Link to={ADMIN_PATH} search={{ after: page.next }} className="mono small">
          next page
        </Link>
      )}
    </nav>
  );
}

/**
 * A section's count: how many it shows, and of how many of its kind wait in
 * all when some wait on other pages of the queue.
 */
function sectionCount(page: AdminPage, kind: PageKind, shown: number): string {
  const waiting = page.waiting[kind];
  return shown === waiting ? String(shown) : `${String(shown)} of ${String(waiting)}`;
}

/** What a section says of its kind on other pages of the queue, or '' when none wait there. */
function otherPages(page: AdminPage, kind: PageKind, shown: number): string {
  const later = page.later[kind];
  const earlier = page.waiting[kind] - shown - later;
  const verb = (n: number) => (n === 1 ? 'waits' : 'wait');
  const said: string[] = [];
  if (earlier > 0) said.push(`${earlier.toLocaleString('en-US')} ${verb(earlier)} before this page.`);
  if (later > 0) said.push(`${later.toLocaleString('en-US')} more ${verb(later)} after this page.`);
  return said.join(' ');
}

/**
 * The part of a section below its heading: its items, or what to say when
 * none show, and how many of its kind wait on other pages.
 */
function SectionItems({
  page,
  kind,
  count,
  none,
  children,
}: {
  page: AdminPage;
  kind: PageKind;
  count: number;
  none: string;
  children: ReactNode;
}) {
  const elsewhere = otherPages(page, kind, count);
  if (count === 0) {
    const empty = page.waiting[kind] === 0 ? none : `None on this page. ${elsewhere}`;
    return <p className="admin__empty">{empty}</p>;
  }
  return (
    <>
      {children}
      {elsewhere !== '' && <p className="mono small muted">{elsewhere}</p>}
    </>
  );
}

function Admin() {
  const page = Route.useLoaderData();
  return (
    <>
      <SiteNav current="admin" />
      <main className="wrap admin">
        <div className="admin__head">
          <h1 className="admin__title">Admin</h1>
          <span className="mono small faint">same tools in /goodfirsttoken-admin:admin</span>
        </div>
        {page.notice !== null && (
          <p className="admin__notice" role="status">
            {page.notice}{' '}
            <Link to={ADMIN_PATH} className="mono small">
              dismiss
            </Link>
          </p>
        )}
        {page.signInAgain && (
          <p className="admin__notice">
            GitHub rejected your saved token. Sign out and sign in again to load repo details.
          </p>
        )}
        <div className="admin__split">
          <div className="admin__main">
            <QueuePages page={page} />
            {/* An address that names no page shows no section, since none can say what waits. */}
            {page.badPage === null && (
              <>
              <section className="stack" aria-label="removal requests">
                <div className="rail__head">
                  <Marker as="h2" count={sectionCount(page, 'removal', page.removals.length)}>
                    removal requests
                  </Marker>
                  <span className="mono small faint">GitHub confirmed repo access for each requester</span>
                </div>
                <SectionItems page={page} kind="removal" count={page.removals.length} none="No requests to be removed.">
                  {page.removals.map((item) => (
                    <Removal key={item.id} item={item} now={page.now} signInAgain={page.signInAgain} />
                  ))}
                </SectionItems>
              </section>
              <section className="stack" aria-label="crawler candidates">
                <div className="rail__head">
                  <Marker as="h2" count={sectionCount(page, 'candidate', page.candidates.length)}>
                    crawler candidates
                  </Marker>
                  <span className="mono small faint">their docs welcome AI</span>
                </div>
                <SectionItems page={page} kind="candidate" count={page.candidates.length} none="No finds waiting.">
                  {page.candidates.map((item) => (
                    <Candidate key={item.id} item={item} now={page.now} signInAgain={page.signInAgain} />
                  ))}
                </SectionItems>
                {page.heldFinds > 0 && (
                  <p className="small muted">
                    {`${page.heldFinds.toLocaleString('en-US')} ${page.heldFinds === 1 ? 'find is' : 'finds are'} held out of the queue for failing a check. The crawler checks each again 30 days after it was held. Ask your agent for admin_queue with held: true to see them.`}
                  </p>
                )}
              </section>
              <section className="stack" aria-label="registrations">
                <div className="rail__head">
                  <Marker as="h2" count={sectionCount(page, 'registration', page.registrations.length)}>
                    registrations
                  </Marker>
                </div>
                <SectionItems page={page} kind="registration" count={page.registrations.length} none="No registrations waiting.">
                  {page.registrations.map((item) => (
                    <Registration key={item.id} item={item} now={page.now} signInAgain={page.signInAgain} />
                  ))}
                </SectionItems>
              </section>
              <section className="stack" aria-label="paused by Good First Token">
                <div className="rail__head">
                  <Marker as="h2" count={sectionCount(page, 'pause', page.pauses.length)}>
                    pauses
                  </Marker>
                  <span className="mono small faint">paused by Good First Token, and only an admin can resume them</span>
                </div>
                <SectionItems page={page} kind="pause" count={page.pauses.length} none="No pauses waiting.">
                  {page.pauses.map((item) => (
                    <Pause key={item.id} item={item} now={page.now} />
                  ))}
                </SectionItems>
              </section>
              <section className="stack" aria-label="policy changes">
                <div className="rail__head">
                  <Marker as="h2" count={sectionCount(page, 'policy_change', page.policyChanges.length)}>
                    policy changes
                  </Marker>
                  <span className="mono small faint">their docs read differently now</span>
                </div>
                <SectionItems page={page} kind="policy_change" count={page.policyChanges.length} none="No policy changes waiting.">
                  {page.policyChanges.map((item) => (
                    <PolicyChange key={item.id} item={item} now={page.now} signInAgain={page.signInAgain} />
                  ))}
                </SectionItems>
              </section>
              </>
            )}
          </div>
          <aside className="admin__aside">
            <Listings listings={page.listings} />
            <ListByHand />
            <Blocked blocked={page.blocked} />
          </aside>
        </div>
      </main>
      <Footer />
    </>
  );
}

function NotFound() {
  return (
    <>
      <SiteNav />
      <main className="wrap admin">
        <h1 className="admin__title">Not found</h1>
        <p className="lede">There is no page at this address.</p>
      </main>
      <Footer />
    </>
  );
}
