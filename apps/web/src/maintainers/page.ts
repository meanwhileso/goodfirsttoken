import { tools, validate, type FieldProblem, type ProjectStatus, type ToolOutput } from '@goodfirsttoken/core';
import { appendResponseHeader, setResponseHeader } from '@tanstack/react-start/server';
import { env } from 'cloudflare:workers';
import { nextFor } from '../auth/next';
import { PermissionRefused } from '../auth/permissions';
import { readSignedIn, siteCaller } from '../auth/session';
import { siteOrigin } from '../auth/settings';
import { RepoFailed } from '../crawl/reads';
import { GitHubError, GitHubUnreachable } from '../github';
import { registerProjectAs } from '../mcp/maintainer';
import { hasPage } from '../project/shown';
import { readFields, settingsFields, settingsInput, type SettingsFields } from './settings';

type Proposal = ToolOutput<'register_project'>;

export type AddPage = { repo: string } & (
  | { state: 'invalid'; message: string }
  | { state: 'signed_out'; next: string }
  | { state: 'refused'; message: string }
  | { state: 'registered'; status: ProjectStatus; projectUrl: string | null }
  | { state: 'saved'; status: ProjectStatus; labels: string[]; issueRepo: string }
  | {
      state: 'form';
      fields: SettingsFields;
      problems: FieldProblem[];
      reasons: Proposal['reasons'];
      replaces: Proposal['replaces'];
      requests?: number;
      message?: string;
    }
);

/** A proposal on GET, or the result of the same form's POST, rendered in place. */
export async function registrationPage(request: Request, repo: string, form?: FormData): Promise<AddPage> {
  setResponseHeader('cache-control', 'no-store');
  const { signedIn, setCookies } = await readSignedIn(request);
  for (const cookie of setCookies) appendResponseHeader('set-cookie', cookie);

  const fields = form && signedIn ? readFields(form) : null;
  const input = validate(tools.register_project.input, { repo, settings: fields ? settingsInput(fields) : undefined });
  const retry = (message?: string, problems: FieldProblem[] = []): AddPage => {
    if (fields === null) return { state: 'refused', repo, message: message ?? 'Check the repo name.' };
    const replaces = form?.get('replaces');
    return {
      state: 'form', repo, fields, problems, reasons: [], message,
      replaces: replaces === 'listing' || replaces === 'rejected' ? replaces : null,
    };
  };
  if (!input.ok) {
    if (input.problems.some((problem) => problem.field === 'repo')) {
      return { state: 'invalid', repo, message: 'Type the repo as owner/repo.' };
    }
    return retry(undefined, input.problems);
  }
  if (!signedIn) return { state: 'signed_out', repo, next: nextFor('add', repo) };

  try {
    const result = await registerProjectAs(siteCaller(signedIn, siteOrigin(request)), input.value, Date.now());
    if ('code' in result) {
      if (result.project) {
        const project = result.project;
        return {
          state: 'registered', repo: project.repo, status: project.status,
          projectUrl: (await hasPage(env.DB, project)) ? `/${project.repo}` : null,
        };
      }
      if (result.issueRepo) return retry(undefined, [{ field: 'issueRepo', message: result.message }]);
      if (result.githubMessage !== undefined) {
        return retry(`${result.githubMessage} Create the goodfirsttoken label on GitHub, or pick another tag.`);
      }
      // repo_not_eligible already names the reason and what to change on GitHub.
      return retry(result.message);
    }
    const data = tools.register_project.output.parse(result);
    if (data.saved && data.status !== null) {
      return {
        state: 'saved', repo: data.repo, status: data.status,
        labels: data.createdLabels, issueRepo: data.settings.issueRepo ?? data.repo,
      };
    }
    // The form already explains when and how the label is created.
    const reasons = data.reasons.map((item) =>
      result.noLabels && item.setting === 'tags' ? { ...item, reason: 'The repo has no labels' } : item,
    );
    return {
      state: 'form', repo: data.repo, fields: settingsFields(data.settings),
      reasons, replaces: data.replaces, requests: data.requests, problems: [],
    };
  } catch (error) {
    if (error instanceof PermissionRefused) {
      return { state: 'refused', repo, message: `GitHub doesn't show you as an admin or maintainer of ${repo}. Ask someone who is to add it.` };
    }
    if (error instanceof GitHubError && error.status === 401) {
      return retry('GitHub no longer takes the token this site holds for you. Sign out and in again.');
    }
    if (error instanceof GitHubError || error instanceof GitHubUnreachable || error instanceof RepoFailed) {
      return retry("GitHub didn't answer. Try again in a minute.");
    }
    throw error;
  }
}

export async function answerRegistration(request: Request): Promise<Response | AddPage> {
  if (request.headers.get('origin') !== siteOrigin(request)) {
    return new Response('Refused: this form was sent from another site.\n', {
      status: 403, headers: { 'cache-control': 'no-store' },
    });
  }
  const form = await request.formData().catch(() => new FormData());
  const repo = form.get('repo');
  return registrationPage(request, typeof repo === 'string' ? repo : '', form);
}
