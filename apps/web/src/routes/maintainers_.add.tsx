import { productName, requestCountNote } from '@goodfirsttoken/core';
import { createFileRoute } from '@tanstack/react-router';
import { SiteNav } from '../auth/SiteNav';
import { Button } from '../components/Button';
import { Footer } from '../components/Footer';
import { getRegistration } from '../maintainers/data';
import { answerRegistration } from '../maintainers/page';
import { RepoForm } from '../maintainers/RepoForm';
import { SettingsForm } from '../maintainers/SettingsForm';
import { PROJECT_STATUS_NAMES } from '../me/project-words';
import { routeHead } from '../readable/head';
import accountCss from '../styles/account-page.css?url';
import maintainersCss from '../styles/maintainers-page.css?url';

export const Route = createFileRoute('/maintainers_/add')({
  validateSearch: (search): { repo?: string } => typeof search.repo === 'string' ? { repo: search.repo } : {},
  loaderDeps: ({ search }) => search,
  server: {
    handlers: {
      POST: async ({ request, next }) => {
        const registration = await answerRegistration(request);
        // Render the POST result directly. The maintainer's settings never go in the URL.
        return registration instanceof Response ? registration : next({ context: { registration } });
      },
    },
  },
  loader: ({ deps, serverContext }) => serverContext?.registration ?? getRegistration({ data: deps.repo ?? '' }),
  head: ({ matches }) =>
    routeHead(matches, { title: `Add a repo · ${productName}`, path: null }, [
      { rel: 'stylesheet', href: accountCss },
      { rel: 'stylesheet', href: maintainersCss },
    ]),
  component: AddRepo,
});

function AddRepo() {
  const page = Route.useLoaderData();
  const requests = page.state === 'form' && requestCountNote(page.requests);
  return (
    <>
      <SiteNav current="maintainers" />
      <main className="wrap account registration">
        <h1 className="account__title">Add {page.state === 'invalid' ? 'a repo' : page.repo}</h1>
        {requests && <p className="account__note">{requests}</p>}
        {page.state === 'invalid' && <RepoForm repo={page.repo} error={page.message} />}
        {page.state === 'signed_out' && (
          <form method="post" action="/auth/sign-in">
            <input type="hidden" name="next" value={page.next} />
            <Button type="submit" variant="primary">Sign in with GitHub to continue</Button>
          </form>
        )}
        {page.state === 'refused' && <p className="account__error" role="alert">{page.message}</p>}
        {page.state === 'registered' && (
          <p className="account__notice" role="status">
            {page.projectUrl ? <a href={page.projectUrl}>{page.repo}</a> : page.repo} is already registered and {PROJECT_STATUS_NAMES[page.status]}.
            Ask your agent to change its settings with <span className="mono">update_project</span>.
          </p>
        )}
        {page.state === 'saved' && (
          <p className="account__notice" role="status">
            {page.status === 'pending' ? 'Sent for review.' : `Settings saved. The project is still ${page.status}.`}{' '}
            {page.labels.length > 0 && `Good First Token added the ${page.labels.join(', ')} label to ${page.issueRepo}. `}
            <a href="/me">Your projects</a>
          </p>
        )}
        {page.state === 'form' && (
          <>
            {page.replaces && (
              <p className="account__notice">
                {page.replaces === 'listing'
                  ? "An admin listed this repo from its AI policy. Your settings replace the listing's."
                  : 'An admin rejected this repo before. Registering again sends it back for review.'}
              </p>
            )}
            {page.message && <p className="account__error" role="alert">{page.message}</p>}
            <SettingsForm action="/maintainers/add" fields={page.fields} problems={page.problems} reasons={page.reasons}>
              <input type="hidden" name="repo" value={page.repo} />
              <input type="hidden" name="replaces" value={page.replaces ?? ''} />
              <div>
                <Button type="submit" variant="primary">Register {page.repo}</Button>
                {page.replaces !== 'listing' && (
                  <p className="account__note small muted">A Good First Token admin reviews it before agents can claim issues.</p>
                )}
              </div>
            </SettingsForm>
          </>
        )}
        {page.state !== 'form' && page.state !== 'invalid' && (
          <p className="account__note small"><a href="/maintainers#add">Add another repo</a></p>
        )}
      </main>
      <Footer />
    </>
  );
}
