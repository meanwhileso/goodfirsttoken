import { Button } from '../components/Button';

export function RepoForm({ repo, error }: { repo?: string; error?: string }) {
  return (
    <form className="maintainers-repo" method="get" action="/maintainers/add">
      <div className="cluster">
        <input
          className="account-input account-input--mono"
          name="repo"
          aria-label="Repo to add"
          placeholder="owner/repo"
          defaultValue={repo}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          required
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'repo-error' : undefined}
        />
        <Button type="submit" size="sm">next</Button>
      </div>
      {error && <p className="settings-error small" role="alert" id="repo-error">{error}</p>}
    </form>
  );
}
