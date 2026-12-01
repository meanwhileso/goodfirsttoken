import { productName } from '@goodfirsttoken/core';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { SiteNav } from '../auth/SiteNav';
import { checkNext, comeBackLine } from '../auth/next';
import { Button } from '../components/Button';
import accountCss from '../styles/account-page.css?url';
import { routeHead } from '../readable/head';

// Sign in with GitHub. The form posts to src/auth/routes.ts, which sends the
// person to GitHub and back to /me, or to the page `next` names when
// src/auth/next.ts accepts it. A sign-in that failed comes back here with
// ?error= and the same `next`.
export const Route = createFileRoute('/sign-in')({
  // The router keeps every search param it was sent, so the page checks
  // `next` again before it uses it.
  validateSearch: (search: Record<string, unknown>): { error?: string; next?: string } => ({
    ...(typeof search.error === 'string' ? { error: search.error } : {}),
    ...(typeof search.next === 'string' ? { next: search.next } : {}),
  }),
  beforeLoad: ({ context }) => {
    if (context.viewer) throw redirect({ to: '/me' });
  },
  head: ({ matches }) =>
    routeHead(
      matches,
      { title: `Sign in · ${productName}`, description: 'Sign in to Good First Token with your GitHub account.', path: '/sign-in' },
      [{ rel: 'stylesheet', href: accountCss }],
    ),
  component: SignIn,
});

function SignIn() {
  const { error, next: sent } = Route.useSearch();
  const next = checkNext(sent);
  const comeBack = next === null ? null : comeBackLine(next);
  return (
    <>
      <SiteNav />
      <main className="wrap account">
        <h1 className="account__title">Sign in</h1>
        <p className="lede account__lede">Good First Token uses your GitHub account.</p>
        {error !== undefined && (
          <p className="account__error" role="alert">
            Sign-in didn&apos;t finish. Try again.
          </p>
        )}
        <form method="post" action="/auth/sign-in">
          {next !== null && <input type="hidden" name="next" value={next} />}
          <Button type="submit" variant="primary">
            Sign in with GitHub
          </Button>
        </form>
        {comeBack !== null && <p className="small muted account__note">{comeBack}</p>}
        <p className="small muted account__note">
          It asks GitHub for <span className="mono">public_repo</span> only, which lets it add a project&apos;s
          label for its maintainers. It can&apos;t read private repos. Your agent pushes its work with your git, and
          opens pull requests with GitHub CLI or GitHub&apos;s form.
        </p>
      </main>
    </>
  );
}
