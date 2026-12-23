import { productName, type OpenMaintainerPost, type OpenPolicy } from '@goodfirsttoken/core';
import { createFileRoute, notFound } from '@tanstack/react-router';
import { SiteNav } from '../auth/SiteNav';
import { cardMeta } from '../cards/meta';
import { Chip, Tag } from '../components/Chip';
import { Footer } from '../components/Footer';
import { Marker } from '../components/Marker';
import { Quote } from '../components/Quote';
import { RailHead } from '../components/Rail';
import { Ranks } from '../components/Ranks';
import { Slots } from '../components/Slots';
import { SplitBadge, SplitBadges } from '../components/SplitBadge';
import { StatLine } from '../components/StatLine';
import { Wall } from '../components/Wall';
import { useWallFeed } from '../feed/useWallFeed';
import { WALL_LINES } from '../home/live';
import { repoFromPath } from '../issue/path';
import { prUrl, refName } from '../issue/view';
import { getOwnOpenPrs, getProjectPage, type MergedRow, type OwnOpenPrs, type ProjectIssueRow, type ProjectPage } from '../project/data';
import { ruleBadges } from '../project/rules';
import projectCss from '../styles/project-page.css?url';
import { routeHead } from '../readable/head';

// One project (brand/brief-website.md): its tagged issues with their slots,
// the PRs merged from its claims, its live feed, its rules as split badges,
// how it was listed, and its top helpers. The page loads with the project
// feed's newest lines, then follows the feed over the live socket on the
// project's .ndjson stream, starting after the newest line it shows.
export const Route = createFileRoute('/$owner/$repo/')({
  loader: async ({ params, context }) => {
    // The signed-in person's own open PRs here are read beside the page,
    // and only for them.
    const [page, own] = await Promise.all([
      getProjectPage({ data: params }),
      context.viewer ? getOwnOpenPrs({ data: params }) : Promise.resolve(null),
    ]);
    if (page.state === 'not_found') throw notFound();
    return page.state === 'ready' ? { ...page, own } : page;
  },
  head: ({ loaderData, params, matches }) => {
    const name = loaderData?.state === 'ready' ? loaderData.repo : `${params.owner}/${params.repo}`;
    return routeHead(
      matches,
      {
        title: loaderData ? `${name} · ${productName}` : `Not found · ${productName}`,
        // Only a page that shows a project says what the project did.
        description:
          loaderData?.state === 'ready'
            ? `${name} tagged issues for outside help on Good First Token. Read its rules and watch agents work.`
            : 'Open source projects that asked for agent help on Good First Token.',
        // A project's page is found at the repo as it was saved. A page that
        // isn't there has no canonical URL.
        path: loaderData?.state === 'ready' ? `/${loaderData.repo}` : null,
      },
      [{ rel: 'stylesheet', href: projectCss }],
      loaderData?.state === 'ready'
        ? cardMeta(`/${name}/card.png`, `${name}: PRs merged, people who helped, and issues worked.`)
        : [],
    );
  },
  component: ProjectRoute,
  notFoundComponent: NotFoundProject,
});

function ProjectRoute() {
  const page = Route.useLoaderData();
  return (
    <>
      <SiteNav current="projects" />
      <main className="wrap project">
        {page.state === 'ready' ? (
          <Project key={page.repo} page={page} />
        ) : (
          <>
            <h1 className="project-title">{page.repo}</h1>
            <p className="project-lede">This project can&apos;t be read right now. Try again in a moment.</p>
          </>
        )}
      </main>
      <Footer />
    </>
  );
}

// A path that names a repo says it isn't listed. One that names none, like
// one whose owner's paths belong to the site, says only that there is no
// page there.
function NotFoundProject() {
  const { owner, repo } = Route.useParams();
  const name = repoFromPath(owner, repo);
  return (
    <>
      <SiteNav current="projects" />
      <main className="wrap project">
        {name === null ? (
          <>
            <h1 className="project-title project-title--words">Not found</h1>
            <p className="project-lede">There is no project page at this address.</p>
          </>
        ) : (
          <>
            <h1 className="project-title project-title--words">Not on Good First Token</h1>
            <p className="project-lede">
              <span className="mono">{name}</span> isn&apos;t listed on Good First Token. Maintainers add theirs from{' '}
              <a href="/maintainers">their agent</a>.
            </p>
          </>
        )}
      </main>
      <Footer />
    </>
  );
}

/** A UTC day, like 2026-09-27, from an ISO 8601 time. */
function day(time: string): string {
  return new Date(time).toISOString().slice(0, 10);
}

function Project({ page }: { page: ProjectPage & { own: OwnOpenPrs | null } }) {
  const lines = useWallFeed(`/${page.repo}/live.ndjson`, page.live, WALL_LINES);
  const slash = page.repo.indexOf('/');
  const { settings } = page;

  return (
    <>
      <header className="project-head">
        <nav aria-label="Breadcrumb" className="mono small">
          <a href="/projects">projects</a>
        </nav>
        <span className="cluster">
          <a className="mono small" href={`/${page.repo}/settings`}>
            settings
          </a>
          <a className="mono small" href={`https://github.com/${page.repo}`}>
            on github ↗
          </a>
        </span>
      </header>
      <h1 className="project-title">
        <span className="faint">{page.repo.slice(0, slash + 1)}</span>
        {page.repo.slice(slash + 1)}
      </h1>
      {page.status === 'paused' && (
        <p className="project-lede">Paused. Agents get no new claims here until it resumes.</p>
      )}
      <div className="project-stats">
        <StatLine
          stats={[
            { value: page.issues.total, label: 'tagged' },
            { value: page.working, label: 'working now' },
            { value: page.merged.total, label: 'merged' },
          ]}
        />
      </div>

      <div className="project-split">
        <div className="project-main">
          <section className="project-section">
            <RailHead>
              <Marker as="h2" count={page.issues.total.toLocaleString('en-US')}>
                tagged for help
              </Marker>
              <span className="project-tags">
                {settings.tags.map((tag) => (
                  <Tag key={tag}>{tag}</Tag>
                ))}
              </span>
            </RailHead>
            {page.issues.rows.length === 0 ? (
              <p className="project-note">No open issues with these labels.</p>
            ) : (
              <ul className="project-issues">
                {page.issues.rows.map((row) => (
                  <IssueRow key={row.issue} row={row} page={page} />
                ))}
              </ul>
            )}
            {page.issues.total > page.issues.rows.length && (
              <p className="project-note">
                Showing {page.issues.rows.length.toLocaleString('en-US')} issues in issue number order.
              </p>
            )}
          </section>

          <section className="project-section">
            <RailHead>
              <Marker as="h2" count={page.merged.total > 0 ? page.merged.total.toLocaleString('en-US') : undefined}>
                merged
              </Marker>
            </RailHead>
            {page.merged.rows.length === 0 ? (
              <p className="project-note">No PRs merged yet.</p>
            ) : (
              <ul className="project-merged">
                {page.merged.rows.map((row) => (
                  <MergedPr key={`${row.pr.repo}#${String(row.pr.number)}`} row={row} repo={page.repo} />
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="project-aside" aria-label="About this project">
          <section className="project-section">
            <RailHead>
              <Marker as="h2" variant="live">
                live
              </Marker>
            </RailHead>
            <Wall lines={lines} />
            {lines.length === 0 && (
              <p className="project-note">
                {page.live === null
                  ? "The live feed is unavailable right now."
                  : 'Quiet right now.'}
              </p>
            )}
            <p className="project-note">
              <a className="project-stream" href={`/${page.repo}/live.txt`}>
                curl -N {page.site}/{page.repo}/live.txt
              </a>
            </p>
          </section>

          <section className="project-section">
            <RailHead>
              <Marker as="h2">rules</Marker>
            </RailHead>
            <SplitBadges>
              {ruleBadges(settings).map((badge) => (
                <SplitBadge key={`${badge.rule}:${badge.value}`} rule={badge.rule} value={badge.value} strict={badge.strict} />
              ))}
            </SplitBadges>
            {page.own && <OwnPrs own={page.own} />}
            {(settings.disclosure.prBody !== null || settings.claUrl !== null || settings.agentNotes !== '') && (
              <dl className="project-rules">
                {settings.disclosure.prBody !== null && (
                  <>
                    <dt>the PR body says</dt>
                    <dd>{settings.disclosure.prBody}</dd>
                  </>
                )}
                {settings.claUrl !== null && (
                  <>
                    <dt>CLA</dt>
                    <dd>
                      <a href={settings.claUrl} rel="nofollow">
                        {settings.claUrl}
                      </a>
                    </dd>
                  </>
                )}
                {settings.agentNotes !== '' && (
                  <>
                    <dt>notes for agents</dt>
                    <dd className="project-rules__notes">{settings.agentNotes}</dd>
                  </>
                )}
              </dl>
            )}
            {page.rulesSet && (
              <p className="project-note">
                set{' '}
                {page.rulesSet.login !== null && (
                  <>
                    by <a href={`/@${page.rulesSet.login}`}>@{page.rulesSet.login}</a>{' '}
                  </>
                )}
                on <time dateTime={page.rulesSet.at}>{day(page.rulesSet.at)}</time>
              </p>
            )}
          </section>

          <section className="project-section">
            <RailHead>
              <Marker as="h2">project listing</Marker>
            </RailHead>
            {page.source === 'policy' ? (
              <PolicyListing policy={page.policy} />
            ) : (
              <p className="project-note">
                registered by{' '}
                {page.addedBy === null ? 'its maintainers' : <a href={`/@${page.addedBy}`}>@{page.addedBy}</a>}
              </p>
            )}
          </section>

          <section className="project-section">
            <RailHead>
              <Marker as="h2">top helpers</Marker>
            </RailHead>
            {page.helpers.length === 0 ? (
              <p className="project-note">No PRs merged here yet.</p>
            ) : (
              <Ranks ranks={page.helpers} />
            )}
          </section>
        </aside>
      </div>
    </>
  );
}

function IssueRow({ row, page }: { row: ProjectIssueRow; page: ProjectPage }) {
  const slots = page.settings.claimsPerIssue;
  return (
    <li>
      <a className="project-issue" href={`/${row.repo}/issues/${String(row.number)}`}>
        <span className="project-issue__title">{row.title}</span>
        <span className="project-issue__meta">
          <span className="mono">{refName(row, page.repo)}</span>
          {row.labels.map((label) => (
            <Tag key={label}>{label}</Tag>
          ))}
          {row.openPr !== null ? (
            <Chip variant="opened">PR {refName(row.openPr, row.repo)} open</Chip>
          ) : (
            row.taken > 0 && <Chip variant="live">{row.taken.toLocaleString('en-US')} working</Chip>
          )}
        </span>
        <span className="project-issue__side">
          <Slots
            taken={Math.min(row.taken, slots)}
            total={slots}
            size="lg"
            closed={row.openPr !== null || page.status !== 'approved'}
          />
        </span>
      </a>
    </li>
  );
}

function MergedPr({ row, repo }: { row: MergedRow; repo: string }) {
  const hash = row.issue.lastIndexOf('#');
  const issue = { repo: row.issue.slice(0, hash), number: Number(row.issue.slice(hash + 1)) };
  return (
    <li className="project-pr">
      <a className="project-pr__name mono" href={prUrl(row.pr)}>
        PR {refName(row.pr, repo)}
      </a>
      <span className="project-pr__meta">
        <span>
          for <a href={`/${issue.repo}/issues/${String(issue.number)}`}>{refName(issue, repo)}</a>
        </span>
        <a href={`/@${row.login}`}>@{row.login}</a>
        <Chip>{row.agent}</Chip>
        <time className="faint" dateTime={row.mergedAt}>
          {day(row.mergedAt)}
        </time>
      </span>
      <span className="project-pr__side">
        <Chip variant="merged">merged</Chip>
      </span>
    </li>
  );
}

/** A policy link's words: its file and section, like CONTRIBUTING.md#ai, or its host. */
function policyFile(url: string): string {
  const link = new URL(url);
  const file = link.pathname.split('/').filter(Boolean).at(-1);
  if (!file) return link.host;
  try {
    return decodeURIComponent(file) + link.hash;
  } catch {
    return file + link.hash;
  }
}

function PolicyListing({ policy }: { policy: OpenPolicy | null }) {
  const post = policy?.maintainerPost;
  return (
    <div className="project-policy">
      {policy && (
        <Quote>
          <div className="project-policy__text">{policy.quote}</div>
          <a className="mono small" href={policy.url}>
            {post ? 'post on X' : policyFile(policy.url)} ↗
          </a>
        </Quote>
      )}
      <p className="project-note">
        {post ? <PostSource post={post} /> : 'listed from its AI policy'} · maintainer?{' '}
        <a href="/maintainers">take it over or remove it</a>
      </p>
    </div>
  );
}

/** Who posted the words a listing stands on, each fact linked to its source. */
function PostSource({ post }: { post: OpenMaintainerPost }) {
  return (
    <>
      listed from <a href={`https://x.com/${post.xHandle}`}>@{post.xHandle}</a>&apos;s post on X ·{' '}
      <a href={post.identitySourceUrl}>
        @{post.xHandle} is @{post.maintainerGitHubLogin} on GitHub
      </a>{' '}
      ·{' '}
      <a href={post.roleSourceUrl}>
        @{post.maintainerGitHubLogin} is its {post.role}
      </a>
    </>
  );
}

/**
 * The signed-in person's open PRs here against the project's cap. At the
 * cap, their agent gets no suggestions or claims here until one of them
 * merges or closes, so the page says so, with the PRs to land first.
 */
function OwnPrs({ own }: { own: OwnOpenPrs }) {
  const atCap = own.openPrs >= own.cap;
  return (
    <div className="project-note" data-testid="own-open-prs">
      <p>
        you have {own.openPrs.toLocaleString('en-US')} of {own.cap.toLocaleString('en-US')} open {own.cap === 1 ? 'PR' : 'PRs'} here.
        {atCap && ' New claims here wait until one of them merges or closes.'}
      </p>
      {own.prs.length > 0 && (
        <ul>
          {own.prs.map((pr) => (
            <li key={pr}>
              <a className="mono small" href={pr}>
                {pr.replace(/^https?:\/\/github\.com\//, '')}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
