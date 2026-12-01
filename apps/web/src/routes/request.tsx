import { productName } from '@goodfirsttoken/core';
import { createFileRoute, Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { SiteNav } from '../auth/SiteNav';
import { Button } from '../components/Button';
import { Footer } from '../components/Footer';
import { Prompt } from '../components/Prompt';
import { getRequestPage, requestSearch, type RequestPage } from '../requests/data';
import { answerRequestForm } from '../requests/page';
import { askedOn, repoFacts } from '../requests/words';
import accountCss from '../styles/account-page.css?url';
import requestCss from '../styles/request-page.css?url';
import { routeHead } from '../readable/head';

// Request a repo (docs/specs/add-a-repo.md, under Pages): the person names a
// repo, the page says where it stands, and Request records that they want
// their agent to work on it. A GET never records. Signed out, it reads
// nothing from GitHub and offers sign-in, which comes back here with the
// repo. Its forms post to /request, whose answer is in src/requests/page.ts.
export const Route = createFileRoute('/request')({
  validateSearch: (search: Record<string, unknown>) => requestSearch(search),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getRequestPage({ data: deps }),
  // The page depends on who is signed in and on what GitHub says, so no search engine lists a repo's.
  head: ({ matches }) =>
    routeHead(
      matches,
      {
        title: `Request a repo · ${productName}`,
        description: 'Name a repo you want your agent to work on. Good First Token reads its docs.',
        path: '/request',
      },
      [
        { rel: 'stylesheet', href: accountCss },
        { rel: 'stylesheet', href: requestCss },
      ],
    ),
  server: {
    handlers: {
      POST: ({ request }) => answerRequestForm(request),
    },
  },
  component: RequestRepo,
});

function RequestRepo() {
  const page = Route.useLoaderData();
  const { view } = page;
  const repo = view.state === 'ready' || view.state === 'signed_out' ? view.repo : null;
  return (
    <>
      <SiteNav />
      <main className="wrap account request">
        <h1 className="account__title">Request a repo</h1>
        <p className="lede account__lede">
          Name a repo you want your agent to work on. {productName} reads its docs.
        </p>
        <Notice page={page} />
        <form method="get" action="/request" className="request-form">
          <input
            className="account-input account-input--mono"
            type="text"
            name="repo"
            aria-label="Repo to request"
            placeholder="owner/repo"
            defaultValue={page.typed}
            maxLength={300}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            required
            aria-invalid={view.state === 'refused' ? true : undefined}
            aria-describedby={view.state === 'refused' ? 'request-error' : undefined}
          />
          <Button type="submit" size="sm">
            check
          </Button>
        </form>
        {view.state === 'refused' && (
          <p className="account__error" role="alert" id="request-error">
            {view.words}
          </p>
        )}
        {view.state === 'not_eligible' && (
          <section className="request-result" aria-label={view.repo}>
            <p className="request-result__repo mono">{view.repo}</p>
            <p>{view.reason}</p>
          </section>
        )}
        {view.state === 'signed_out' && (
          <section className="request-result" aria-label={view.repo}>
            <p className="request-result__repo mono">{view.repo}</p>
            <form method="post" action="/auth/sign-in">
              <input type="hidden" name="next" value={view.next} />
              <Button type="submit" variant="primary">
                Sign in with GitHub to request it
              </Button>
            </form>
          </section>
        )}
        {view.state === 'ready' && (
          <section className="request-result" aria-label={view.repo}>
            <p className="request-result__head">
              <span className="request-result__repo mono">{view.repo}</span>
              <span className="small muted mono">{repoFacts(page.now, view.stars, view.pushedAt)}</span>
            </p>
            <p>{view.words}</p>
            {view.projectUrl !== null && (
              <p>
                <a href={view.projectUrl}>{view.repo} on {productName}</a>
              </p>
            )}
            {view.requested && view.requestedAt !== null && <p>You asked for it on {askedOn(view.requestedAt)}.</p>}
            {view.status === 'not_listed' && !view.requested && (
              <PostForm repo={view.repo} action="request">
                <Button type="submit" variant="primary">
                  Request {view.repo}
                </Button>
              </PostForm>
            )}
            {view.requested && (
              <PostForm repo={view.repo} action="withdraw">
                <Button type="submit">Withdraw</Button>
              </PostForm>
            )}
          </section>
        )}
        {repo !== null && (view.state === 'signed_out' || (view.state === 'ready' && view.status === 'not_listed')) && (
          <section className="request-agent" aria-label="Ask your agent">
            <p className="small muted">or ask your agent:</p>
            <Prompt copy={`Ask ${productName} to add ${repo}.`} copyName="Copy the prompt that asks for this repo">
              Ask {productName} to add {repo}.
            </Prompt>
          </section>
        )}
      </main>
      <Footer />
    </>
  );
}

function Notice({ page }: { page: RequestPage }) {
  if (page.notice === null) return null;
  return page.notice.ok ? (
    <p className="account__notice" role="status">
      {page.notice.text}{' '}
      <Link to="/me" className="mono small">
        your requests
      </Link>
    </p>
  ) : (
    <p className="account__error" role="alert">
      {page.notice.text}
    </p>
  );
}

function PostForm({ repo, action, children }: { repo: string; action: 'request' | 'withdraw'; children: ReactNode }) {
  return (
    <form method="post" action="/request" className="request-actions">
      <input type="hidden" name="repo" value={repo} />
      <input type="hidden" name="action" value={action} />
      {children}
    </form>
  );
}
