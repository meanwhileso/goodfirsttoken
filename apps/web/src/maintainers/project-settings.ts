import {
  delistingText,
  projectSettingsSchema,
  tools,
  validate,
  type FieldProblem,
  type ProjectRecord,
  type ProjectSettings,
  type ToolOutputInput,
} from '@goodfirsttoken/core';
import { appendResponseHeader, setResponseHeader } from '@tanstack/react-start/server';
import { env } from 'cloudflare:workers';
import { nextFor } from '../auth/next';
import type { NoticeParams } from '../auth/notice-params';
import { PermissionRefused, type Caller } from '../auth/permissions';
import { readSignedIn, siteCaller } from '../auth/session';
import { siteOrigin } from '../auth/settings';
import { getPerson, getProject } from '../db';
import { repoFromPath } from '../issue/path';
import { projectStatusAs, updateProjectAs } from '../mcp/maintainer';
import { hasPage, onDoNotList } from '../project/shown';
import { span } from '../span';
import { gitHubFailure, labelRefused, refuseOtherOrigin } from './github';
import { readFields, retryFields, settingsFields, settingsPatch, type SettingsFields } from './settings';
import { NOTHING, readReason, removalPanel, unreadPanel, type RemovalDraft, type RemovalPanel } from './removal-form';
import { answerStatusForm, statusNotice } from './status-form';

// A project's settings page on the server: what it reads, and its settings
// form's post. The forms that name an action are in status-form.ts. All of them
// call the functions behind the maintainer's tools as the signed-in person, so
// GitHub is asked for their role on every load and every post, and each rule
// holds as it does from their agent.

type StatusOutput = ToolOutputInput<'project_status'>;

/** What the status panel says, from project_status and the project's record. */
export interface StatusPanel extends Pick<StatusOutput, 'status' | 'source' | 'counts'> {
  /** True when an admin listed it from a maintainer's post on X. */
  fromPost: boolean;
  /** The login now of the maintainer who registered it. Null for a listing an admin made. */
  registeredBy: string | null;
  /** When it was added, in ISO 8601. */
  addedAt: string;
  reason: string | null;
  /** Who paused it, by their login now, when, in ISO 8601, and who can resume it. Null unless it is paused. */
  pause: { by: string | null; at: string; resumableBy: 'maintainers' | 'admins' } | null;
  /** Whether a maintainer can have its issues read now. */
  canRead: boolean;
  /** Whether agents can claim its issues now. */
  claimable: boolean;
  /** How long ago the sync last read every tagged issue, like `3 hours`, or null before it has. */
  issuesRead: string | null;
  /** Why the sync delisted it, as project_status says it. */
  delisted: string | null;
}

/** The form: what it holds, and the settings the page loaded, which the post compares it with. */
export interface FormState {
  fields: SettingsFields;
  loaded: ProjectSettings;
  problems: FieldProblem[];
}

/** What a save did. */
export interface Saved {
  /** False when the form changed no setting. */
  changed: boolean;
  /** Labels created, and the repo they went into. */
  labels: string[];
  issueRepo: string;
}

export type SettingsPage = {
  repo: string;
  /** What the last form that names an action did, when the page came back from one. */
  notice?: string | null;
} & (
  | { state: 'signed_out'; next: string }
  | { state: 'refused'; message: string }
  | { state: 'not_a_project' }
  | {
      state: 'project';
      /** Null when a save failed and the project couldn't be read after it. */
      status: StatusPanel | null;
      /** The settings, for a listing its maintainers haven't taken over. */
      listing: ProjectSettings | null;
      /** Null for a listing, and for a rejected project, which registers again. */
      form: FormState | null;
      /** Asking to be removed. Null when the project couldn't be read. */
      removal: RemovalPanel | null;
      saved: Saved | null;
      error: string | null;
      projectUrl: string | null;
    }
);

export type SettingsPageResult = SettingsPage | { state: 'not_found' };

/** A post the page answers in place: the settings form, or a reason for a removal that was refused. */
type Posted = { settings: FormData } | { removal: RemovalDraft };

type Attempt = { saved: Saved } | { form: FormState | null; error: string | null };

/** The settings the form was loaded with, or null when the post doesn't carry valid ones. */
function loadedSettings(form: FormData): ProjectSettings | null {
  const sent = form.get('loaded');
  if (typeof sent !== 'string') return null;
  let raw: unknown;
  try {
    raw = JSON.parse(sent);
  } catch {
    return null;
  }
  const checked = validate(projectSettingsSchema, raw);
  return checked.ok ? checked.value : null;
}

/** Saves the settings the person changed, or says what to fix, with what they typed kept. */
async function save(caller: Caller, repo: string, form: FormData, now: number): Promise<Attempt> {
  const loaded = loadedSettings(form);
  if (loaded === null) return { form: null, error: 'Nothing was saved. Change the settings below and save again.' };
  // Registering a rejected project again starts from a new proposal, so a save here would be lost.
  if ((await getProject(env.DB, repo))?.status === 'rejected') return { form: null, error: null };
  const fields = readFields(form);
  const retry = (error: string | null, problems: FieldProblem[] = []): Attempt => ({ form: { fields, loaded, problems }, error });

  const input = validate(tools.update_project.input, { repo, settings: settingsPatch(loaded, fields) });
  if (!input.ok) return retry(null, input.problems);

  try {
    const result = await updateProjectAs(caller, input.value, now);
    if (!('code' in result)) {
      return {
        saved: {
          changed: result.changed.length > 0,
          labels: result.createdLabels,
          issueRepo: result.settings.issueRepo ?? result.repo,
        },
      };
    }
    if (result.problems) return retry(null, result.problems);
    if (result.issueRepo) {
      const message =
        result.code === 'not_maintainer'
          ? "Only an admin or maintainer of that repo can keep the project's issues there."
          : result.message;
      return retry(null, [{ field: 'issueRepo', message }]);
    }
    if (result.githubMessage !== undefined) return retry(labelRefused(result.githubMessage));
    // The project was relisted or is gone since the page loaded. The page read next says so.
    return { form: null, error: null };
  } catch (error) {
    if (error instanceof PermissionRefused) throw error;
    return retry(gitHubFailure(error));
  }
}

/** Who paused the project, when, and who can resume it, or null when it isn't paused. */
async function pauseOf(project: ProjectRecord, resumableBy: 'maintainers' | 'admins' | null): Promise<StatusPanel['pause']> {
  if (resumableBy === null) return null;
  const by = project.statusChangedBy === null ? null : await getPerson(env.DB, project.statusChangedBy);
  return { by: by?.login ?? null, at: new Date(project.statusChangedAt).toISOString(), resumableBy };
}

/** The page on a load, or after a post of its form, rendered in place. */
async function settingsPage(request: Request, repo: string, params: NoticeParams, posted?: Posted): Promise<SettingsPage> {
  setResponseHeader('cache-control', 'no-store');
  const { signedIn, setCookies } = await readSignedIn(request);
  for (const cookie of setCookies) appendResponseHeader('set-cookie', cookie);
  if (!signedIn) return { state: 'signed_out', repo, next: nextFor('settings', repo) };

  const notice = await statusNotice(signedIn, repo, params);
  return { ...(await readPage(siteCaller(signedIn, siteOrigin(request)), repo, posted)), notice };
}

/** What the page shows a signed-in person. */
async function readPage(caller: Caller, repo: string, posted?: Posted): Promise<SettingsPage> {
  const now = Date.now();
  const notMaintainer = `GitHub doesn't show you as an admin or maintainer of ${repo}.`;
  const draft = posted && 'removal' in posted ? posted.removal : null;
  let attempt: Attempt | null = null;
  try {
    attempt = posted && 'settings' in posted ? await save(caller, repo, posted.settings, now) : null;
    const shown = await projectStatusAs(caller, { repo, refresh: false }, now);
    if ('code' in shown) {
      if (shown.code === 'not_found') return { state: 'not_a_project', repo };
      return {
        state: 'refused', repo,
        message: shown.delisted === undefined ? notMaintainer : `${notMaintainer} Good First Token delisted this project: ${shown.delisted}`,
      };
    }
    const { output, project } = shown;
    const { settings } = project;
    const listed = output.source === 'policy';
    const tried = attempt && 'form' in attempt ? attempt : null;
    const canRead = output.status === 'approved' && !(await onDoNotList(env.DB, project));
    const readOnly = listed || output.status === 'rejected';
    const fields = tried?.form ? retryFields(tried.form.loaded, tried.form.fields, settings) : settingsFields(settings);
    return {
      state: 'project',
      repo: output.repo,
      status: {
        status: output.status,
        source: output.source,
        counts: output.counts,
        fromPost: output.fromPost ?? false,
        registeredBy: listed ? null : ((await getPerson(env.DB, project.addedBy))?.login ?? null),
        addedAt: new Date(project.addedAt).toISOString(),
        reason: output.statusReason,
        pause: await pauseOf(project, output.resumableBy ?? null),
        canRead,
        claimable: canRead && !output.delisted,
        issuesRead: output.issuesReadAt === null ? null : span(output.issuesReadAt, now),
        delisted: output.delisted ? delistingText(output.delisted) : null,
      },
      listing: listed && output.status !== 'rejected' ? settings : null,
      form: readOnly ? null : { fields, loaded: settings, problems: tried?.form?.problems ?? [] },
      removal: await removalPanel(project, caller.githubId, draft),
      saved: attempt && 'saved' in attempt ? attempt.saved : null,
      // The field is at the end of the page, and gone when a request waits by now.
      error: draft ? `${NOTHING} ${draft.problem}` : tried && readOnly ? 'Nothing was saved.' : (tried?.error ?? null),
      projectUrl: (await hasPage(env.DB, project)) ? `/${project.repo}` : null,
    };
  } catch (error) {
    if (error instanceof PermissionRefused) return { state: 'refused', repo, message: notMaintainer };
    const message = gitHubFailure(error);
    // GitHub stopped answering during a post. Keep what the person typed, or
    // say what was saved.
    const unread = { state: 'project', repo, status: null, listing: null, removal: null, projectUrl: null } as const;
    if (draft) return { ...unread, form: null, removal: unreadPanel(draft), saved: null, error: `${NOTHING} ${message}` };
    if (attempt === null) return { state: 'refused', repo, message };
    return 'saved' in attempt
      ? { ...unread, form: null, saved: attempt.saved, error: null }
      : { ...unread, form: attempt.form, saved: null, error: attempt.error ?? message };
  }
}

/** The page at /<owner>/<repo>/settings, or not_found for a path that names no repo. */
export async function loadSettings(request: Request, owner: string, name: string, params: NoticeParams): Promise<SettingsPageResult> {
  const repo = repoFromPath(owner, name);
  return repo === null ? { state: 'not_found' } : settingsPage(request, repo, params);
}

/** Answers a post of the settings form, or of a form that names an action. */
export async function answerSettings(request: Request, owner: string, name: string): Promise<Response | SettingsPageResult> {
  const refused = refuseOtherOrigin(request);
  if (refused) return refused;
  const repo = repoFromPath(owner, name);
  if (repo === null) return { state: 'not_found' };
  const form = await request.formData().catch(() => new FormData());
  if (!form.has('action')) return settingsPage(request, repo, {}, { settings: form });
  // A reason that is too long shows its problem under the field, with the text kept.
  if (form.get('action') === 'ask_removal') {
    const read = readReason(repo, form);
    if ('problem' in read) return settingsPage(request, repo, {}, { removal: read });
  }
  return answerStatusForm(request, repo, form);
}
