import { MAX_PAUSE_REASON, MAX_REMOVAL_REASON, productName } from '@goodfirsttoken/core';
import { plural } from '@goodfirsttoken/core/text';
import { createFileRoute, Link, notFound } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { noticeParams } from '../auth/notice-params';
import { SiteNav } from '../auth/SiteNav';
import { Button } from '../components/Button';
import { Footer } from '../components/Footer';
import { Marker } from '../components/Marker';
import { getSettings } from '../maintainers/data';
import { answerSettings, type Saved, type SettingsPage, type StatusPanel } from '../maintainers/project-settings';
import type { RemovalPanel } from '../maintainers/removal-form';
import { SettingsForm } from '../maintainers/SettingsForm';
import { SettingsList } from '../maintainers/SettingsList';
import { REGISTER_AGAIN } from '../me/project-words';
import { routeHead } from '../readable/head';
import { askedOn } from '../requests/words';
import accountCss from '../styles/account-page.css?url';
import maintainersCss from '../styles/maintainers-page.css?url';

// A project's settings, for its maintainers: its status, as project_status
// says it, with Pause, Resume, and read issues now, the form
// /maintainers/add shows, which saves through update_project, and asking to
// be removed. The rules are in src/maintainers/project-settings.ts,
// status-form.ts, and removal-form.ts there.
export const Route = createFileRoute('/$owner/$repo/settings')({
  validateSearch: (search: Record<string, unknown>): { notice?: string; sig?: string } => noticeParams(search),
  loaderDeps: ({ search }) => search,
  server: {
    handlers: {
      POST: async ({ request, params, next }) => {
        const settings = await answerSettings(request, params.owner, params.repo);
        // Render the POST's result directly, as /maintainers/add does.
        return settings instanceof Response ? settings : next({ context: { settings } });
      },
    },
  },
  loader: async ({ params, deps, serverContext }) => {
    const page = serverContext?.settings ?? (await getSettings({ data: { ...params, ...deps } }));
    if (page.state === 'not_found') throw notFound();
    return page;
  },
  head: ({ params, matches }) =>
    routeHead(matches, { title: `${params.owner}/${params.repo} settings · ${productName}`, path: null }, [
      { rel: 'stylesheet', href: accountCss },
      { rel: 'stylesheet', href: maintainersCss },
    ]),
  component: ProjectSettingsRoute,
  notFoundComponent: NotFoundSettings,
});

function NotFoundSettings() {
  return (
    <>
      <SiteNav />
      <main className="wrap account registration">
        <h1 className="account__title">Not found</h1>
        <p className="account__note">There is no settings page at this address.</p>
      </main>
      <Footer />
    </>
  );
}

function ProjectSettingsRoute() {
  const page = Route.useLoaderData();
  const params = Route.useParams();
  const add = `/maintainers/add?repo=${page.repo}`;
  return (
    <>
      <SiteNav />
      <main className="wrap account registration">
        <header className="settings-head">
          <h1 className="account__title">{page.repo} · settings</h1>
          {page.state === 'project' && page.projectUrl && (
            <a className="mono small" href={page.projectUrl}>project page ↗</a>
          )}
        </header>
        {page.notice != null && (
          <p className="account__notice" role="status">
            {page.notice}{' '}
            <Link to="/$owner/$repo/settings" params={params} className="mono small">
              dismiss
            </Link>
          </p>
        )}
        {page.state === 'signed_out' && (
          <form method="post" action="/auth/sign-in">
            <input type="hidden" name="next" value={page.next} />
            <p className="settings-sign-in">Sign in with GitHub to manage {page.repo}.</p>
            <Button type="submit" variant="primary">Sign in with GitHub</Button>
          </form>
        )}
        {page.state === 'refused' && <p className="account__error" role="alert">{page.message}</p>}
        {page.state === 'not_a_project' && (
          <p className="account__notice">
            {page.repo} isn&apos;t on Good First Token. <a href={add}>Add {page.repo}</a>
          </p>
        )}
        {page.state === 'project' && <Project page={page} add={add} />}
      </main>
      <Footer />
    </>
  );
}

function Project({ page, add }: { page: Extract<SettingsPage, { state: 'project' }>; add: string }) {
  const { status, listing, form, removal } = page;
  return (
    <>
      {page.saved && <SavedNotice saved={page.saved} hasPage={page.projectUrl !== null} read={status !== null} />}
      {page.error !== null && <p className="account__error" role="alert">{page.error}</p>}
      {status && <Status repo={page.repo} status={status} />}
      {status?.status === 'rejected' && (
        <p className="account__note"><a href={add}>{REGISTER_AGAIN}</a></p>
      )}
      {listing && (
        <>
          <p className="account__notice">
            An admin listed this repo from {status?.fromPost ? "a maintainer's post on X" : 'its AI policy'}.{' '}
            <a href={add}>Take it over</a> to change its settings.
          </p>
          <SettingsList settings={listing} />
        </>
      )}
      {form && (
        <SettingsForm action={`/${page.repo}/settings`} fields={form.fields} problems={form.problems}>
          <input type="hidden" name="loaded" value={JSON.stringify(form.loaded)} />
          <div>
            <Button type="submit" variant="primary">Save changes</Button>
          </div>
        </SettingsForm>
      )}
      {removal && <Removal repo={page.repo} removal={removal} status={status} />}
    </>
  );
}

/** `read` is false when GitHub stopped answering after the save, so the page shows no status. */
function SavedNotice({ saved, hasPage, read }: { saved: Saved; hasPage: boolean; read: boolean }) {
  return (
    <p className="account__notice" role="status">
      {!read
        ? `${saved.changed ? 'Your change is saved' : 'No settings changed'}, but the project's status didn't load. Open this page again in a minute.`
        : !saved.changed
          ? 'No settings changed.'
          : hasPage
            ? 'Saved. Your project page shows the change, with who made it.'
            : 'Saved.'}
      {saved.labels.length > 0 && ` Good First Token added the ${saved.labels.join(', ')} label to ${saved.issueRepo}.`}
    </p>
  );
}

/** A UTC day, like Oct 12, 2026. */
function day(time: string): string {
  return new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

type FormAction = 'pause' | 'resume' | 'refresh' | 'ask_removal' | 'withdraw_removal';

/** A form that names an action, which src/maintainers/status-form.ts answers. */
function ActionForm({ repo, action, children }: { repo: string; action: FormAction; children: ReactNode }) {
  return (
    <form method="post" action={`/${repo}/settings`}>
      <input type="hidden" name="action" value={action} />
      {children}
    </form>
  );
}

function Status({ repo, status }: { repo: string; status: StatusPanel }) {
  const { counts, pause } = status;
  const how =
    status.source === 'registered'
      ? `registered by ${status.registeredBy === null ? 'its maintainers' : `@${status.registeredBy}`}`
      : status.fromPost
        ? "listed from a maintainer's post on X"
        : 'listed from its AI policy';
  return (
    <section className="settings-status">
      <Marker as="h2">status</Marker>
      {pause !== null && (
        <p>
          paused by {pause.by === null ? productName : `@${pause.by}`} on <time dateTime={pause.at}>{day(pause.at)}</time>
          {status.reason !== null && <> · &ldquo;{status.reason}&rdquo;</>}
        </p>
      )}
      <p>
        {pause === null && `${status.status} · `}{how} · added <time dateTime={status.addedAt}>{day(status.addedAt)}</time>
      </p>
      {status.status === 'pending' && <p>Waiting for review.</p>}
      {pause === null && status.reason !== null && <p>Reason: {status.reason}</p>}
      {status.delisted !== null && <p>{status.delisted}</p>}
      <p>
        {[
          counts.taggedIssues === null ? null : plural(counts.taggedIssues, 'tagged issue'),
          `${plural(counts.working, 'claim')} holding a slot`,
          plural(counts.openPrs, 'open PR'),
          `${counts.merged.toLocaleString('en-US')} merged`,
        ].filter((part) => part !== null).join(' · ')}
      </p>
      <div className="settings-status__row">
        <p className="muted">
          {status.issuesRead === null
            ? "The sync hasn't read every tagged issue yet."
            : `The sync read every tagged issue ${status.issuesRead} ago.`}
        </p>
        {status.canRead && (
          <ActionForm repo={repo} action="refresh">
            <Button type="submit" size="sm">read issues now</Button>
          </ActionForm>
        )}
      </div>
      {status.status === 'approved' && (
        <ActionForm repo={repo} action="pause">
          <Button type="submit" size="sm">pause</Button>
          <label htmlFor="pause-reason">reason (optional)</label>
          <input className="account-input" id="pause-reason" name="reason" maxLength={MAX_PAUSE_REASON} />
        </ActionForm>
      )}
      {pause?.resumableBy === 'maintainers' && (
        <ActionForm repo={repo} action="resume">
          <Button type="submit" size="sm">resume</Button>
        </ActionForm>
      )}
      {pause?.resumableBy === 'admins' && <p>Only an admin can resume it.</p>}
    </section>
  );
}

/** Asking Good First Token's admins to remove the repo, or the request that waits. */
function Removal({ repo, removal, status }: { repo: string; removal: RemovalPanel; status: StatusPanel | null }) {
  const { waiting, lastWithdrawn, draft } = removal;
  return (
    <section className="settings-removal">
      <Marker as="h2">remove from {productName}</Marker>
      {lastWithdrawn && (
        <p>
          @{lastWithdrawn.by} withdrew your request on <Day time={lastWithdrawn.at} />.
        </p>
      )}
      {waiting && (
        <>
          <p>
            @{waiting.by} asked to remove it on <Day time={waiting.at} />. It waits for an admin.
          </p>
          {status?.status === 'approved' && (
            <div className="settings-status__row">
              {status.claimable && <p>Agents can still claim its issues until then.</p>}
              <ActionForm repo={repo} action="pause">
                <Button type="submit" size="sm">pause it now</Button>
              </ActionForm>
            </div>
          )}
          <ActionForm repo={repo} action="withdraw_removal">
            <Button type="submit" size="sm">withdraw</Button>
          </ActionForm>
        </>
      )}
      {!waiting && !removal.canAsk && (
        <p>This repo is on the do-not-list. It stays off {productName} until a maintainer registers it again.</p>
      )}
      {removal.canAsk && (
        <>
          <p>
            Ask {productName}&apos;s admins to remove this repo. They remove it, and it stays off until a maintainer
            registers it again.
          </p>
          <ActionForm repo={repo} action="ask_removal">
            <label htmlFor="removal-reason">reason</label>
            <input
              className="account-input" id="removal-reason" name="reason" required defaultValue={draft?.reason}
              aria-describedby={draft ? 'removal-reason-error removal-reason-note' : 'removal-reason-note'}
              aria-invalid={draft ? true : undefined}
            />
            {draft && <p className="settings-error small" role="alert" id="removal-reason-error">{draft.problem}</p>}
            <p className="small muted" id="removal-reason-note">
              Up to {MAX_REMOVAL_REASON} characters. Only {productName}&apos;s admins read it.
            </p>
            <Button type="submit" size="sm">Ask to be removed</Button>
          </ActionForm>
        </>
      )}
    </section>
  );
}

function Day({ time }: { time: string }) {
  return <time dateTime={time}>{askedOn(Date.parse(time))}</time>;
}
