import {
  changedSettings,
  count,
  githubId,
  githubRepoId,
  issueSyncSchema,
  mustParse,
  policySchema,
  projectRecordSchema,
  projectSettingsSchema,
  projectSourceSchema,
  projectStatusChangeSchema,
  projectStatusSchema,
  repoName,
  settingsVersionSchema,
  taggedIssueSchema,
  updateProjectSettings,
  type FieldProblem,
  type Policy,
  type ProjectRecord,
  type ProjectSettings,
  type ProjectSettingsInput,
  type ProjectSettingsPatch,
  type ProjectSource,
  type ProjectStatus,
  type ProjectStatusChange,
  type SettingKey,
  type SettingsVersion,
  type TaggedIssue,
} from '@goodfirsttoken/core';
import { getDoNotListEntry } from './do-not-list';
import { getWaitingRemoval } from './removals';
import { checkTime, fromJson, joinIssue } from './shared';
import { ASKING_FOR_HELP, DELISTED, HAS_PAGE, ON_THE_DO_NOT_LIST, slotsTaken, takesClaims, waiting } from './waiting';

// The projects, project_settings, and project_status_changes tables. A
// project's row holds its current status and points at its current
// settings. Every save of its settings and every change of its status is
// kept, with who made it and when.

interface ProjectRow {
  repo: string;
  issue_repo: string;
  status: string;
  status_reason: string | null;
  status_changed_by: number | null;
  status_changed_at: number;
  source: string;
  policy_quote: string | null;
  policy_url: string | null;
  policy_tier: string | null;
  /** JSON: the evidence for a policy from a maintainer's post, or null. */
  policy_post: string | null;
  added_by: number;
  added_at: number;
  settings_version: number;
  repo_id: number | null;
  issue_repo_id: number | null;
  /** From the current row of project_settings. */
  settings: string;
}

interface StatusChangeRow {
  id: number;
  repo: string;
  status: string;
  reason: string | null;
  changed_by: number | null;
  changed_at: number;
}

interface SettingsRow {
  repo: string;
  version: number;
  settings: string;
  changed_by: number;
  changed_at: number;
}

const repoDescription = issueSyncSchema.shape.description;
const delistedMark = issueSyncSchema.shape.delisted.unwrap();

const SELECT_PROJECT = `
  SELECT p.*, s.settings FROM projects p
  JOIN project_settings s ON s.repo = p.repo AND s.version = p.settings_version`;

function toProject(row: ProjectRow): ProjectRecord {
  const policy =
    row.policy_quote === null && row.policy_url === null && row.policy_tier === null
      ? null
      : {
          quote: row.policy_quote,
          url: row.policy_url,
          tier: row.policy_tier,
          ...(row.policy_post === null ? {} : { maintainerPost: fromJson(row.policy_post) }),
        };
  return mustParse(
    projectRecordSchema,
    {
      repo: row.repo,
      status: row.status,
      statusReason: row.status_reason,
      statusChangedBy: row.status_changed_by,
      statusChangedAt: row.status_changed_at,
      source: row.source,
      policy,
      addedBy: row.added_by,
      addedAt: row.added_at,
      settings: fromJson(row.settings),
      settingsVersion: row.settings_version,
    },
    'project',
  );
}

/** What policy_post keeps for a policy: its maintainer's post as JSON, or null for one from the repo's docs. */
function postJson(policy: Policy | null): string | null {
  return policy?.maintainerPost === undefined ? null : JSON.stringify(policy.maintainerPost);
}

/** Where a project's tagged issues live. */
function issueRepoOf(repo: string, settings: ProjectSettings): string {
  return settings.issueRepo ?? repo;
}

/**
 * GitHub's numeric IDs for a project's code repo, and for the other repo
 * its issues live in, from the reads that checked them. `issueRepo` is left
 * out when the caller didn't read that repo.
 */
export interface RepoIds {
  repo: number;
  issueRepo?: number;
}

/** The IDs a save knows, from the reads that checked the repos: none, some, or all. */
type KnownIds = Partial<RepoIds>;

/**
 * What a save stores in repo_id and issue_repo_id, for setIds: the code
 * repo's ID given, or else the one it has, and for the issue repo, which
 * the settings after the save name, `code` for the code repo's ID when the
 * issues live there, `keep` for the ID it has while the issues stay in the
 * same repo, and otherwise the ID given, or none for the next read to fill
 * in.
 */
function idsAfter(
  repo: string,
  before: ProjectSettings | null,
  after: ProjectSettings,
  ids: KnownIds | undefined,
): [issueRepo: 'code' | 'keep' | 'set', repoId: number | null, issueRepoId: number | null] {
  const code = ids?.repo === undefined ? null : mustParse(githubRepoId, ids.repo, 'repoId');
  const next = issueRepoOf(repo, after).toLowerCase();
  if (next === repo.toLowerCase()) return ['code', code, null];
  if (ids?.issueRepo !== undefined) return ['set', code, mustParse(githubRepoId, ids.issueRepo, 'issueRepoId')];
  if (before !== null && next === issueRepoOf(repo, before).toLowerCase()) return ['keep', code, null];
  return ['set', code, null];
}

/** The SET clause for idsAfter's answer, with the parameters that hold its three values. */
function setIds(kind: string, repoId: string, issueRepoId: string): string {
  return `repo_id = COALESCE(${repoId}, repo_id),
    issue_repo_id = CASE ${kind} WHEN 'code' THEN COALESCE(${repoId}, repo_id) WHEN 'keep' THEN issue_repo_id
      ELSE ${issueRepoId} END`;
}

export interface NewProject {
  repo: string;
  /** `pending` for a registration, `approved` for a project an admin lists. */
  status: ProjectStatus;
  source: ProjectSource;
  /** The policy it was listed from, or null for a registered project. */
  policy: Policy | null;
  /** Settings left out take their defaults. */
  settings: ProjectSettingsInput;
  /** The maintainer who registered it, or the admin who listed it. */
  addedBy: number;
  /** GitHub's IDs for its repos, from the reads that checked them. Left out, the next read fills them in. */
  repoIds?: RepoIds;
}

/**
 * Saves a new project, the first version of its settings, and its first
 * status, all made by `addedBy` at `now`. Null when the repo is already a
 * project, in any case, since GitHub ignores case in repo names, and when a
 * project listed from its policy would be for a repo on the do-not-list, or
 * one whose maintainers' request to be removed waits, checked in the same
 * statement as the insert. A maintainer's registration of a repo on the list
 * is saved, and the repo stays on it until an admin approves the
 * registration.
 */
export async function createProject(
  db: D1Database,
  project: NewProject,
  now: number,
): Promise<ProjectRecord | null> {
  const record = mustParse(
    projectRecordSchema,
    {
      repo: project.repo,
      status: mustParse(projectStatusSchema, project.status, 'status'),
      statusReason: null,
      statusChangedBy: project.addedBy,
      statusChangedAt: now,
      source: mustParse(projectSourceSchema, project.source, 'source'),
      policy: project.policy === null ? null : mustParse(policySchema, project.policy, 'policy'),
      addedBy: project.addedBy,
      addedAt: checkTime(now),
      settings: mustParse(projectSettingsSchema, project.settings, 'settings'),
      settingsVersion: 1,
    },
    'project',
  );
  const [issuesIn, repoId, otherId] = idsAfter(record.repo, null, record.settings, project.repoIds);
  const issueRepoId = issuesIn === 'code' ? repoId : otherId;
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO projects (repo, issue_repo, status, status_reason, status_changed_by, status_changed_at,
           source, policy_quote, policy_url, policy_tier, added_by, added_at, settings_version, repo_id, issue_repo_id, policy_post)
         SELECT ?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 1, ?12, ?13, ?14
         WHERE ?6 = 'registered' OR (${NOT_ON_DO_NOT_LIST} AND ${NO_REMOVAL_WAITING})
         ON CONFLICT DO NOTHING`,
      )
      .bind(
        record.repo,
        issueRepoOf(record.repo, record.settings),
        record.status,
        record.statusChangedBy,
        record.statusChangedAt,
        record.source,
        record.policy?.quote ?? null,
        record.policy?.url ?? null,
        record.policy?.tier ?? null,
        record.addedBy,
        record.addedAt,
        repoId,
        issueRepoId,
        postJson(record.policy),
      ),
    // A project that already existed has its first settings. A listing the
    // do-not-list or a waiting request kept out has no row, so these add
    // nothing for it.
    db
      .prepare(
        `INSERT INTO project_settings (repo, version, settings, changed_by, changed_at)
         SELECT ?1, 1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM projects WHERE repo = ?1)
         ON CONFLICT DO NOTHING`,
      )
      .bind(record.repo, JSON.stringify(record.settings), record.addedBy, record.addedAt),
    // A project that already existed has status changes, so this adds none.
    db
      .prepare(
        `INSERT INTO project_status_changes (repo, status, reason, changed_by, changed_at)
         SELECT ?1, ?2, NULL, ?3, ?4
         WHERE NOT EXISTS (SELECT 1 FROM project_status_changes WHERE repo = ?1)
           AND EXISTS (SELECT 1 FROM projects WHERE repo = ?1)`,
      )
      .bind(record.repo, record.status, record.addedBy, record.addedAt),
  ]);
  return inserted?.meta.changes === 1 ? record : null;
}

/** The project whose code repo is `repo`, compared without case, or null. */
export async function getProject(db: D1Database, repo: string): Promise<ProjectRecord | null> {
  const row = await db
    .prepare(`${SELECT_PROJECT} WHERE p.repo = ?`)
    .bind(mustParse(repoName, repo, 'repo'))
    .first<ProjectRow>();
  return row === null ? null : toProject(row);
}

/**
 * Every project whose code repo or issue repo has this GitHub repo ID,
 * whatever its status, oldest first. A project stored before IDs were, with
 * neither ID filled in yet, isn't among them.
 */
export async function listProjectsWithRepoId(db: D1Database, repoId: number): Promise<ProjectRecord[]> {
  const id = mustParse(githubRepoId, repoId, 'repoId');
  const { results } = await db
    .prepare(`${SELECT_PROJECT} WHERE p.repo_id = ?1 OR p.issue_repo_id = ?1 ORDER BY p.added_at, p.repo`)
    .bind(id)
    .all<ProjectRow>();
  return results.map(toProject);
}

/** Every project with `status`, oldest first. */
export async function listProjects(db: D1Database, status: ProjectStatus): Promise<ProjectRecord[]> {
  const { results } = await db
    .prepare(`${SELECT_PROJECT} WHERE p.status = ? ORDER BY p.added_at, p.repo`)
    .bind(mustParse(projectStatusSchema, status, 'status'))
    .all<ProjectRow>();
  return results.map(toProject);
}

/**
 * The code repos of the projects a person registered as their maintainer
 * that have a page, as HAS_PAGE says, oldest first, at most `limit` of
 * them. A project an admin listed from its policy isn't theirs.
 */
export async function listRegisteredBy(db: D1Database, person: number, limit: number): Promise<string[]> {
  // No index leads with added_by, so this reads the approved and paused
  // projects through projects_by_status.
  const { results } = await db
    .prepare(
      `SELECT p.repo FROM projects p
       WHERE p.added_by = ? AND p.source = 'registered' AND ${HAS_PAGE}
       ORDER BY p.added_at, p.repo LIMIT ?`,
    )
    .bind(mustParse(githubId, person, 'person'), mustParse(count, limit, 'limit'))
    .all<{ repo: string }>();
  return results.map((row) => mustParse(repoName, row.repo, 'repo'));
}

/**
 * The projects a person registered as their maintainer, whatever their
 * status, newest first by the day /me shows for each, which is when it was
 * registered while it waits for review and when it got its status after
 * that, at most `limit` of them. A project an admin listed
 * from its policy isn't theirs, until they register it and take the listing
 * over.
 */
export async function listOwnRegistrations(db: D1Database, person: number, limit: number): Promise<ProjectRecord[]> {
  const { results } = await db
    .prepare(`${SELECT_PROJECT} WHERE p.added_by = ? AND p.source = 'registered' ORDER BY CASE p.status WHEN 'pending' THEN p.added_at ELSE p.status_changed_at END DESC, p.repo LIMIT ?`)
    .bind(mustParse(githubId, person, 'person'), mustParse(count, limit, 'limit'))
    .all<ProjectRow>();
  return results.map(toProject);
}

/** A project asking for help, with how many of its tagged issues wait for an agent. */
export interface ProjectAskingForHelp {
  project: ProjectRecord;
  /**
   * Its cached issues a new agent could claim now: they carry one of its
   * tags and none of its excluded tags, have no open PR, and have fewer
   * claims holding a slot than its claims per issue.
   */
  waiting: number;
  /** The code repo's description as the sync last read it, or null. */
  description: string | null;
}

/**
 * The projects asking for help at `now`: every approved project, paused
 * ones left out, and any whose repo or issue repo is on the do-not-list.
 * The ones with the most issues waiting for an agent come first, then the
 * most recently added, then by repo. `total` is how many there are, and
 * `projects` the first `limit` of them.
 */
export async function listProjectsAskingForHelp(
  db: D1Database,
  limit: number,
  now: number,
): Promise<{ total: number; projects: ProjectAskingForHelp[] }> {
  // Which projects ask for help, and which of their issues wait for an
  // agent, is one rule in ./waiting.ts, which every list of them follows.
  const { results } = await db
    .prepare(
      `SELECT p.*, s.settings, y.description, COUNT(*) OVER () AS total,
         (SELECT COUNT(*) FROM tagged_issues t WHERE t.project = p.repo AND ${waiting('?2')}) AS waiting
       FROM projects p
       JOIN project_settings s ON s.repo = p.repo AND s.version = p.settings_version
       LEFT JOIN issue_syncs y ON y.project = p.repo
       WHERE ${ASKING_FOR_HELP}
       ORDER BY waiting DESC, p.added_at DESC, p.repo
       LIMIT ?1`,
    )
    .bind(mustParse(count, limit, 'limit'), checkTime(now))
    .all<ProjectRow & { total: number; waiting: number; description: string | null }>();
  return {
    total: mustParse(count, results[0]?.total ?? 0, 'total'),
    projects: results.map((row) => ({
      project: toProject(row),
      waiting: mustParse(count, row.waiting, 'waiting'),
      description: mustParse(repoDescription, row.description, 'description'),
    })),
  };
}

/**
 * The projects with a page, as HAS_PAGE says, by repo without case, for the
 * JSON data and the sitemap: the first `limit` whose repo comes after
 * `after`, or from the first with no `after`. `total` counts every project
 * with a page, whatever `after` is.
 */
export async function listProjectsWithPage(
  db: D1Database,
  { after, limit }: { after?: string; limit: number },
): Promise<{ total: number; projects: ProjectRecord[] }> {
  const [counted, page] = await db.batch([
    db.prepare(`SELECT COUNT(*) AS total FROM projects p WHERE ${HAS_PAGE}`),
    db
      .prepare(
        `${SELECT_PROJECT}
         WHERE ${HAS_PAGE} AND (?1 IS NULL OR p.repo > ?1)
         ORDER BY p.repo LIMIT ?2`,
      )
      .bind(after === undefined ? null : mustParse(repoName, after, 'after'), mustParse(count, limit, 'limit')),
  ]);
  const total = (counted?.results[0] as { total?: unknown } | undefined)?.total ?? 0;
  return {
    total: mustParse(count, total, 'total'),
    projects: ((page?.results ?? []) as ProjectRow[]).map(toProject),
  };
}

/** An issue waiting for an agent, with its project, for suggestions. */
export interface WaitingIssue {
  project: ProjectRecord;
  /** The project's cached copy of the issue. */
  copy: TaggedIssue;
  /** Claims on the issue holding a slot now. */
  holding: number;
  /** The main language of the project's code repo as the sync last read it, or null. */
  language: string | null;
}

/**
 * Every cached issue waiting for an agent at `now`, in every project asking
 * for help, by the rule in ./waiting.ts that the homepage counts with: the
 * oldest project first, then by issue. Two projects that keep issues in one
 * repo each list their own copy.
 */
export async function listWaitingIssues(db: D1Database, now: number): Promise<WaitingIssue[]> {
  const { results } = await db
    .prepare(
      `SELECT p.*, s.settings, t.issue_repo AS copy_repo, t.number AS copy_number, t.title AS copy_title,
         t.labels AS copy_labels, t.synced_at AS copy_synced_at, ${slotsTaken('?1')} AS holding, y.language AS language
       FROM projects p
       JOIN project_settings s ON s.repo = p.repo AND s.version = p.settings_version
       JOIN tagged_issues t ON t.project = p.repo
       LEFT JOIN issue_syncs y ON y.project = p.repo
       WHERE ${takesClaims('?1')}
       ORDER BY p.added_at, p.repo, t.issue_repo, t.number`,
    )
    .bind(checkTime(now))
    .all<
      ProjectRow & {
        copy_repo: string;
        copy_number: number;
        copy_title: string;
        copy_labels: string;
        copy_synced_at: number;
        holding: number;
        language: string | null;
      }
    >();
  return results.map((row) => {
    const project = toProject(row);
    return {
      project,
      copy: mustParse(
        taggedIssueSchema,
        {
          issue: joinIssue(row.copy_repo, row.copy_number),
          project: project.repo,
          title: row.copy_title,
          labels: fromJson(row.copy_labels),
          linkedPr: null,
          syncedAt: row.copy_synced_at,
        },
        'issue',
      ),
      holding: mustParse(count, row.holding, 'holding'),
      language: row.language,
    };
  });
}

/**
 * Who saved version `version` of a project's settings, by GitHub ID, and
 * when, or null when there is no such save.
 */
export async function getSettingsSave(
  db: D1Database,
  repo: string,
  version: number,
): Promise<{ changedBy: number; changedAt: number } | null> {
  const row = await db
    .prepare('SELECT changed_by, changed_at FROM project_settings WHERE repo = ? AND version = ?')
    .bind(mustParse(repoName, repo, 'repo'), mustParse(count, version, 'version'))
    .first<{ changed_by: number; changed_at: number }>();
  if (row === null) return null;
  return { changedBy: mustParse(githubId, row.changed_by, 'changedBy'), changedAt: checkTime(row.changed_at, 'changedAt') };
}

/** Whether the project asks for help now, by the rule in ./waiting.ts: approved, and off the do-not-list. */
export async function isAskingForHelp(db: D1Database, repo: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 AS yes FROM projects p WHERE p.repo = ? AND ${ASKING_FOR_HELP}`)
    .bind(mustParse(repoName, repo, 'repo'))
    .first<{ yes: number }>();
  return row !== null;
}

/**
 * Which of these projects are on the do-not-list, by the rule in
 * ./waiting.ts, each in lower case. The repos go in as one JSON array, so any
 * number of them takes one query.
 */
export async function doNotListedProjects(db: D1Database, repos: Iterable<string>): Promise<Set<string>> {
  const names = [...new Set([...repos].map((repo) => mustParse(repoName, repo, 'repo').toLowerCase()))];
  if (names.length === 0) return new Set();
  const { results } = await db
    .prepare(`SELECT p.repo FROM projects p WHERE p.repo IN (SELECT value FROM json_each(?1)) AND ${ON_THE_DO_NOT_LIST}`)
    .bind(JSON.stringify(names))
    .all<{ repo: string }>();
  return new Set(results.map((row) => row.repo.toLowerCase()));
}

/**
 * Which of these projects the sync delisted, by the rule in ./waiting.ts,
 * each in lower case, with the reason GitHub gave, like
 * `sample-owner/app is archived on GitHub.` The repos go in as one JSON
 * array, so any number of them takes one query.
 */
export async function delistedProjects(db: D1Database, repos: Iterable<string>): Promise<Map<string, string>> {
  const names = [...new Set([...repos].map((repo) => mustParse(repoName, repo, 'repo').toLowerCase()))];
  if (names.length === 0) return new Map();
  const { results } = await db
    .prepare(
      `SELECT p.repo, (SELECT y.delisted FROM issue_syncs y WHERE y.project = p.repo) AS delisted
       FROM projects p WHERE p.repo IN (SELECT value FROM json_each(?1)) AND ${DELISTED}`,
    )
    .bind(JSON.stringify(names))
    .all<{ repo: string; delisted: string }>();
  return new Map(results.map((row) => [row.repo.toLowerCase(), mustParse(delistedMark, row.delisted, 'delisted')]));
}

/** Every project whose tagged issues live in `issueRepo`, whatever its status. */
export async function listProjectsByIssueRepo(db: D1Database, issueRepo: string): Promise<ProjectRecord[]> {
  const { results } = await db
    .prepare(`${SELECT_PROJECT} WHERE p.issue_repo = ? ORDER BY p.added_at, p.repo`)
    .bind(mustParse(repoName, issueRepo, 'issueRepo'))
    .all<ProjectRow>();
  return results.map(toProject);
}

/**
 * Sets a project's status and the reason for it, as changed by `changedBy` at
 * `now`. `changedBy` is null only for a pause Good First Token makes on its
 * own. An approval or rejection always names the admin who made it. A
 * rejection needs a reason, and pending or approved takes none. Each change is
 * kept. A change to the status and reason the project already has changes
 * nothing. Null when there's no such project.
 */
export async function setProjectStatus(
  db: D1Database,
  repo: string,
  change: { status: ProjectStatus; reason: string | null; changedBy: number | null },
  now: number,
): Promise<ProjectRecord | null> {
  const current = await getProject(db, repo);
  if (current === null) return null;
  const next = mustParse(
    projectStatusChangeSchema,
    { repo: current.repo, status: change.status, reason: change.reason, changedBy: change.changedBy, changedAt: now },
    'status change',
  );
  // One transaction. The history row and the update each apply only when
  // the status or reason differs from what is stored, and the project
  // returned is the one stored.
  const [, , stored] = await db.batch<ProjectRow>([
    db
      .prepare(
        `INSERT INTO project_status_changes (repo, status, reason, changed_by, changed_at)
         SELECT ?1, ?2, ?3, ?4, ?5
         WHERE NOT EXISTS (SELECT 1 FROM projects WHERE repo = ?1 AND status = ?2 AND status_reason IS ?3)`,
      )
      .bind(next.repo, next.status, next.reason, next.changedBy, next.changedAt),
    db
      .prepare(
        `UPDATE projects SET status = ?2, status_reason = ?3, status_changed_by = ?4, status_changed_at = ?5
         WHERE repo = ?1 AND NOT (status = ?2 AND status_reason IS ?3)`,
      )
      .bind(next.repo, next.status, next.reason, next.changedBy, next.changedAt),
    db.prepare(`${SELECT_PROJECT} WHERE p.repo = ?`).bind(next.repo),
  ]);
  const row = stored?.results[0];
  return row === undefined ? null : toProject(row);
}

/**
 * Sets a project's status as setProjectStatus does, but only while its
 * status is still the one in `read`: the same status, reason, who set it, and
 * when. So a change decided on what was read never lands over a change
 * someone made since. The project after the change, or null when its status
 * changed since the read or the project is gone. A change to the status and
 * reason it already has, by the person who set them, writes nothing and
 * returns `read`. The same status and reason from someone else is a change of
 * its own, so an admin's pause over a maintainer's names the admin.
 * `alongside` runs in the same transaction, after the change, for a write
 * that has to land with it, and checks for itself that the change landed. A
 * change that writes nothing, as above, runs nothing, `alongside` included.
 */
export async function setProjectStatusFrom(
  db: D1Database,
  read: ProjectRecord,
  change: { status: ProjectStatus; reason: string | null; changedBy: number | null },
  now: number,
  alongside: D1PreparedStatement[] = [],
): Promise<ProjectRecord | null> {
  const was = mustParse(projectRecordSchema, read, 'read');
  const next = mustParse(
    projectStatusChangeSchema,
    { repo: was.repo, status: change.status, reason: change.reason, changedBy: change.changedBy, changedAt: now },
    'status change',
  );
  if (next.status === was.status && next.reason === was.statusReason && next.changedBy === was.statusChangedBy) {
    return was;
  }
  const unchanged = `repo = ?1 AND status = ?6 AND status_reason IS ?7 AND status_changed_by IS ?8
    AND status_changed_at = ?9`;
  const values = [
    next.repo,
    next.status,
    next.reason,
    next.changedBy,
    next.changedAt,
    was.status,
    was.statusReason,
    was.statusChangedBy,
    was.statusChangedAt,
  ];
  // One transaction. The history row and the update each apply only while
  // the status is the one read.
  const results = await db.batch<ProjectRow>([
    db
      .prepare(
        `INSERT INTO project_status_changes (repo, status, reason, changed_by, changed_at)
         SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM projects WHERE ${unchanged})`,
      )
      .bind(...values),
    db
      .prepare(
        `UPDATE projects SET status = ?2, status_reason = ?3, status_changed_by = ?4, status_changed_at = ?5
         WHERE ${unchanged}`,
      )
      .bind(...values),
    ...alongside,
    db.prepare(`${SELECT_PROJECT} WHERE p.repo = ?`).bind(next.repo),
  ]);
  const updated = results[1];
  const row = results.at(-1)?.results[0];
  return updated?.meta.changes === 1 && row !== undefined ? toProject(row) : null;
}

/** Every change of a project's status, newest first, with who made it and when. */
export async function statusHistory(db: D1Database, repo: string): Promise<ProjectStatusChange[]> {
  const { results } = await db
    .prepare('SELECT * FROM project_status_changes WHERE repo = ? ORDER BY id DESC')
    .bind(mustParse(repoName, repo, 'repo'))
    .all<StatusChangeRow>();
  return results.map((row) =>
    mustParse(
      projectStatusChangeSchema,
      {
        repo: row.repo,
        status: row.status,
        reason: row.reason,
        changedBy: row.changed_by,
        changedAt: row.changed_at,
      },
      'status change',
    ),
  );
}

export type SettingsChange =
  | { ok: true; project: ProjectRecord; changed: SettingKey[] }
  | { ok: false; problems: FieldProblem[] };

/** How many times a save is tried when other saves keep landing first. */
const SAVE_ATTEMPTS = 5;

/**
 * Applies a change to some of a project's settings, checks the result as a
 * whole, and saves it as a new version with who made it and when. The
 * change applies to the settings as they are when it saves, so two
 * maintainers changing different settings at once both keep their change.
 * A change that changes nothing saves nothing. Null when there's no such
 * project. `issueRepoId` is GitHub's ID for the issue repo the patch names,
 * from the read that checked it. The project keeps its issue repo's ID
 * while the issues stay in that repo.
 */
export async function changeSettings(
  db: D1Database,
  repo: string,
  patch: ProjectSettingsPatch,
  changedBy: number,
  now: number,
  issueRepoId?: number,
): Promise<SettingsChange | null> {
  const by = mustParse(githubId, changedBy, 'changedBy');
  const at = checkTime(now);
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    const current = await getProject(db, repo);
    if (current === null) return null;
    const result = updateProjectSettings(current.settings, patch);
    if (!result.ok) return result;
    const settings = result.value;
    const changed = changedSettings(current.settings, settings);
    if (changed.length === 0) return { ok: true, project: current, changed };

    const version = current.settingsVersion + 1;
    const [idChange, , id] = idsAfter(current.repo, current.settings, settings, {
      issueRepo: patch.issueRepo === undefined ? undefined : issueRepoId,
    });
    // Both statements check that no other save landed since the read. The
    // batch runs as one transaction, so they both apply or neither does.
    const [, updated] = await db.batch([
      db
        .prepare(
          `INSERT INTO project_settings (repo, version, settings, changed_by, changed_at)
           SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS
             (SELECT 1 FROM projects WHERE repo = ?1 AND settings_version = ?6)`,
        )
        .bind(current.repo, version, JSON.stringify(settings), by, at, current.settingsVersion),
      db
        .prepare(
          `UPDATE projects SET settings_version = ?1, issue_repo = ?2,
             ${setIds('?5', 'NULL', '?6')}
           WHERE repo = ?3 AND settings_version = ?4`,
        )
        .bind(version, issueRepoOf(current.repo, settings), current.repo, current.settingsVersion, idChange, id),
    ]);
    if (updated?.meta.changes === 1) {
      return { ok: true, project: { ...current, settings, settingsVersion: version }, changed };
    }
  }
  throw new Error(`Settings for ${repo} changed ${String(SAVE_ATTEMPTS)} times during one save.`);
}

/**
 * A maintainer registers a repo an admin listed from its AI policy. Their
 * settings replace the listing's, saved as a new version by `by` at `now`,
 * with settings they left out at their defaults. The project becomes
 * registered: its policy goes, and it names them as who added it. It keeps
 * the time it was listed, since it has been listed since then. Its status
 * stays as it was, except that a rejected listing goes back to `pending`,
 * changed by them, so an admin reviews it again. Settings the same as the
 * listing's save no new version. Null when the repo isn't a project listed
 * from its policy when it saves.
 */
export async function takeOverListing(
  db: D1Database,
  repo: string,
  settings: ProjectSettingsInput,
  by: number,
  now: number,
  repoIds?: RepoIds,
): Promise<{ project: ProjectRecord; changed: SettingKey[] } | null> {
  const next = mustParse(projectSettingsSchema, settings, 'settings');
  const addedBy = mustParse(githubId, by, 'by');
  const at = checkTime(now);
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    const current = await getProject(db, repo);
    if (current?.source !== 'policy') return null;
    const changed = changedSettings(current.settings, next);
    const version = changed.length > 0 ? current.settingsVersion + 1 : current.settingsVersion;
    const reopened = current.status === 'rejected';
    const status = reopened
      ? { status: 'pending' as const, statusReason: null, statusChangedBy: addedBy, statusChangedAt: at }
      : {};
    const project = mustParse(
      projectRecordSchema,
      {
        ...current,
        ...status,
        source: 'registered',
        policy: null,
        addedBy,
        settings: next,
        settingsVersion: version,
      },
      'project',
    );
    // Every statement checks that the project is still the listing that was
    // read, with no other save or status change since, and the batch runs as
    // one transaction. The update runs last, since it changes what they check.
    const listing = `repo = ?1 AND source = 'policy' AND settings_version = ?2 AND status = ?3
      AND status_reason IS ?4 AND status_changed_at = ?5`;
    const read = [current.repo, current.settingsVersion, current.status, current.statusReason, current.statusChangedAt];
    const statements: D1PreparedStatement[] = [];
    if (changed.length > 0) {
      statements.push(
        db
          .prepare(
            `INSERT INTO project_settings (repo, version, settings, changed_by, changed_at)
             SELECT ?1, ?6, ?7, ?8, ?9 WHERE EXISTS (SELECT 1 FROM projects WHERE ${listing})`,
          )
          .bind(...read, version, JSON.stringify(next), addedBy, at),
      );
    }
    if (reopened) {
      statements.push(
        db
          .prepare(
            `INSERT INTO project_status_changes (repo, status, reason, changed_by, changed_at)
             SELECT ?1, 'pending', NULL, ?6, ?7 WHERE EXISTS (SELECT 1 FROM projects WHERE ${listing})`,
          )
          .bind(...read, addedBy, at),
      );
    }
    // The status columns change only for a rejected listing going back to
    // pending. Every other takeover leaves them to whoever sets the status.
    const reopen = reopened
      ? `, status = 'pending', status_reason = NULL, status_changed_by = ?6, status_changed_at = ?9`
      : '';
    const [idChange, ...id] = idsAfter(current.repo, current.settings, next, repoIds);
    statements.push(
      db
        .prepare(
          `UPDATE projects SET source = 'registered', policy_quote = NULL, policy_url = NULL, policy_tier = NULL, policy_post = NULL,
             added_by = ?6, settings_version = ?7, issue_repo = ?8${reopen}, ${setIds('?10', '?11', '?12')}
           WHERE ${listing}`,
        )
        .bind(...read, addedBy, version, issueRepoOf(current.repo, next), reopened ? at : null, idChange, ...id),
    );
    const results = await db.batch(statements);
    if (results.at(-1)?.meta.changes === 1) return { project, changed };
  }
  throw new Error(`${repo} changed ${String(SAVE_ATTEMPTS)} times during one save.`);
}

/** Every save of a project's settings, newest first, each with what it changed. */
export async function settingsHistory(db: D1Database, repo: string): Promise<SettingsVersion[]> {
  const { results } = await db
    .prepare('SELECT * FROM project_settings WHERE repo = ? ORDER BY version')
    .bind(mustParse(repoName, repo, 'repo'))
    .all<SettingsRow>();
  let before: ProjectSettings | null = null;
  const history: SettingsVersion[] = [];
  for (const row of results) {
    const settings = mustParse(projectSettingsSchema, fromJson(row.settings), 'settings');
    history.push(
      mustParse(
        settingsVersionSchema,
        {
          repo: row.repo,
          version: row.version,
          settings,
          changed: changedSettings(before, settings),
          changedBy: row.changed_by,
          changedAt: row.changed_at,
        },
        'settings version',
      ),
    );
    before = settings;
  }
  return history.reverse();
}

/** A project waiting for an admin, with the ID of the status change that put it in the queue. */
export interface PendingProject {
  project: ProjectRecord;
  /** GitHub's ID for the code repo, null for a project stored before IDs. */
  repoId: number | null;
  /** The project's latest status change, which made it pending. */
  changeId: number;
}

function toPendingProject(row: ProjectRow, changeId: number): PendingProject {
  return {
    project: toProject(row),
    repoId: row.repo_id === null ? null : mustParse(githubRepoId, row.repo_id, 'repoId'),
    changeId: mustParse(count, changeId, 'changeId'),
  };
}

/**
 * Every pending project, the one that has waited longest first, each with
 * the ID of the status change that made it pending. A new status change
 * gives it a new ID, so an ID names one wait in the queue.
 */
export async function listPendingProjects(db: D1Database): Promise<PendingProject[]> {
  const { results } = await db
    .prepare(
      `SELECT p.*, s.settings,
         (SELECT MAX(c.id) FROM project_status_changes c WHERE c.repo = p.repo) AS change_id
       FROM projects p
       JOIN project_settings s ON s.repo = p.repo AND s.version = p.settings_version
       WHERE p.status = 'pending'
       ORDER BY p.status_changed_at, p.repo`,
    )
    .all<ProjectRow & { change_id: number }>();
  return results.map((row) => toPendingProject(row, row.change_id));
}

/**
 * The pending project whose latest status change is `changeId`, or null when
 * there is none: no such change, a project that isn't pending, or one whose
 * status changed since.
 */
export async function getPendingProject(db: D1Database, changeId: number): Promise<PendingProject | null> {
  const change = mustParse(count, changeId, 'changeId');
  const row = await db
    .prepare(
      `${SELECT_PROJECT}
       WHERE p.status = 'pending'
         AND p.repo = (SELECT repo FROM project_status_changes WHERE id = ?1)
         AND ?1 = (SELECT MAX(c.id) FROM project_status_changes c WHERE c.repo = p.repo)`,
    )
    .bind(change)
    .first<ProjectRow>();
  return row === null ? null : toPendingProject(row, change);
}

/** Every project listed from its written AI policy, whatever its status, the oldest listing first. */
export async function listPolicyListings(db: D1Database): Promise<ProjectRecord[]> {
  const { results } = await db
    .prepare(`${SELECT_PROJECT} WHERE p.source = 'policy' ORDER BY p.added_at, p.repo`)
    .all<ProjectRow>();
  return results.map(toProject);
}

/** A do-not-list entry for the repo keeps it out of a listing, checked in the same statement as a write. */
const NOT_ON_DO_NOT_LIST = 'NOT EXISTS (SELECT 1 FROM do_not_list WHERE repo = ?1)';

/** So does its maintainers' request to be removed, while it waits. */
const NO_REMOVAL_WAITING = "NOT EXISTS (SELECT 1 FROM removal_requests WHERE repo = ?1 AND status = 'waiting')";

export type Relisting = { ok: true; project: ProjectRecord; changed: SettingKey[] } | { ok: false; problems: FieldProblem[] };

/**
 * An admin lists a repo from its policy again, when it is already listed
 * that way: the new policy replaces the old, and the settings sent replace
 * the listing's, saved as a new version by `by` at `now`. Settings left out
 * keep their value. Its status, who added it, and when stay. A change that
 * changes no setting saves no new version. Null when the repo isn't a
 * project listed from its policy when it saves, is on the do-not-list, or
 * has its maintainers' request to be removed waiting, checked in the same
 * statements as the writes.
 */
export async function relistFromPolicy(
  db: D1Database,
  repo: string,
  listing: { policy: Policy; settings: ProjectSettingsPatch },
  by: number,
  now: number,
  repoIds?: RepoIds,
): Promise<Relisting | null> {
  const policy = mustParse(policySchema, listing.policy, 'policy');
  const changedBy = mustParse(githubId, by, 'by');
  const at = checkTime(now);
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    const current = await getProject(db, repo);
    if (current?.source !== 'policy' || (await getDoNotListEntry(db, current.repo)) !== null) return null;
    if ((await getWaitingRemoval(db, current.repo)) !== null) return null;
    const result = updateProjectSettings(current.settings, listing.settings);
    if (!result.ok) return result;
    const next = result.value;
    const changed = changedSettings(current.settings, next);
    const version = changed.length > 0 ? current.settingsVersion + 1 : current.settingsVersion;
    const project = mustParse(
      projectRecordSchema,
      { ...current, policy, settings: next, settingsVersion: version },
      'project',
    );
    // Both statements check that the project is still the listing read,
    // with no other save since, that the repo isn't on the do-not-list, and
    // that no request to remove it waits, and the batch runs as one
    // transaction. The update runs last, since it
    // changes what they check.
    const still = `repo = ?1 AND source = 'policy' AND settings_version = ?2 AND ${NOT_ON_DO_NOT_LIST} AND ${NO_REMOVAL_WAITING}`;
    const read = [current.repo, current.settingsVersion];
    const statements: D1PreparedStatement[] = [];
    if (changed.length > 0) {
      statements.push(
        db
          .prepare(
            `INSERT INTO project_settings (repo, version, settings, changed_by, changed_at)
             SELECT ?1, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM projects WHERE ${still})`,
          )
          .bind(...read, version, JSON.stringify(next), changedBy, at),
      );
    }
    const [idChange, ...id] = idsAfter(current.repo, current.settings, next, repoIds);
    statements.push(
      db
        .prepare(
          `UPDATE projects SET policy_quote = ?3, policy_url = ?4, policy_tier = ?5, settings_version = ?6,
             issue_repo = ?7, ${setIds('?8', '?9', '?10')}, policy_post = ?11
           WHERE ${still}`,
        )
        .bind(
          ...read,
          policy.quote,
          policy.url,
          policy.tier,
          version,
          issueRepoOf(current.repo, next),
          idChange,
          ...id,
          postJson(policy),
        ),
    );
    const results = await db.batch(statements);
    if (results.at(-1)?.meta.changes === 1) return { ok: true, project, changed };
  }
  throw new Error(`${repo} changed ${String(SAVE_ATTEMPTS)} times during one save.`);
}

/**
 * A maintainer registers again a repo whose registration was rejected, or
 * that was removed at its maintainers' request. Their settings replace the
 * project's, whole, as a new save made by `by` at `now`, with settings they
 * left out at their defaults, and it goes back to `pending`, changed by them,
 * so an admin reviews it again. It names them as who added it, and keeps the
 * time it was first added. A repo on the do-not-list stays on it until an
 * admin approves the registration. Null when the repo isn't a rejected
 * registration when it saves.
 */
export async function reopenRegistration(
  db: D1Database,
  repo: string,
  settings: ProjectSettingsInput,
  by: number,
  now: number,
  repoIds?: RepoIds,
): Promise<ProjectRecord | null> {
  const next = mustParse(projectSettingsSchema, settings, 'settings');
  const addedBy = mustParse(githubId, by, 'by');
  const at = checkTime(now);
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    const current = await getProject(db, repo);
    if (current?.source !== 'registered' || current.status !== 'rejected') return null;
    const [idChange, ...id] = idsAfter(current.repo, current.settings, next, repoIds);
    const changed = changedSettings(current.settings, next);
    const version = changed.length > 0 ? current.settingsVersion + 1 : current.settingsVersion;
    const project = mustParse(
      projectRecordSchema,
      {
        ...current,
        status: 'pending',
        statusReason: null,
        statusChangedBy: addedBy,
        statusChangedAt: at,
        addedBy,
        settings: next,
        settingsVersion: version,
      },
      'project',
    );
    // Every statement checks that the project is still the rejection that
    // was read, with no other save or status change since, and the batch
    // runs as one transaction. The update runs after them, since it changes
    // what they check.
    const rejected = `repo = ?1 AND source = 'registered' AND status = 'rejected' AND settings_version = ?2
      AND status_changed_at = ?3`;
    const read = [current.repo, current.settingsVersion, current.statusChangedAt];
    const statements: D1PreparedStatement[] = [];
    if (changed.length > 0) {
      statements.push(
        db
          .prepare(
            `INSERT INTO project_settings (repo, version, settings, changed_by, changed_at)
             SELECT ?1, ?4, ?5, ?6, ?7 WHERE EXISTS (SELECT 1 FROM projects WHERE ${rejected})`,
          )
          .bind(...read, version, JSON.stringify(next), addedBy, at),
      );
    }
    statements.push(
      db
        .prepare(
          `INSERT INTO project_status_changes (repo, status, reason, changed_by, changed_at)
           SELECT ?1, 'pending', NULL, ?4, ?5 WHERE EXISTS (SELECT 1 FROM projects WHERE ${rejected})`,
        )
        .bind(...read, addedBy, at),
      db
        .prepare(
          `UPDATE projects SET status = 'pending', status_reason = NULL, status_changed_by = ?4,
             status_changed_at = ?5, added_by = ?4, settings_version = ?6, issue_repo = ?7,
             ${setIds('?8', '?9', '?10')}
           WHERE ${rejected}`,
        )
        .bind(...read, addedBy, at, version, issueRepoOf(current.repo, next), idChange, ...id),
    );
    const results = await db.batch(statements);
    if (results.at(-1)?.meta.changes === 1) return project;
  }
  throw new Error(`${repo} changed ${String(SAVE_ATTEMPTS)} times during one save.`);
}

/**
 * A GitHub ID Good First Token stored for a repo's name, with the project
 * that stored it, and since when the project has held the name.
 */
export interface StoredRepoId {
  /** The project that stored it, by its code repo. */
  project: string;
  /** Whether the name is the project's code repo, or the other repo its issues live in. */
  role: 'code' | 'issues';
  /** The repo's name as the project keeps it. */
  repo: string;
  /** GitHub's ID for the repo, or null for a project stored before IDs were kept. */
  id: number | null;
  /**
   * When the project took the name: when it was added, for its code repo,
   * or for its issue repo, the first save of its settings that named the
   * issue repo it has now.
   */
  since: number;
}

/**
 * Every ID stored for any of these repo names, compared without case, as a
 * project's code repo or as the other repo its issues live in, whatever the
 * project's status.
 */
export async function storedRepoIds(db: D1Database, repos: Iterable<string>): Promise<StoredRepoId[]> {
  const names = [...new Set([...repos].map((repo) => mustParse(repoName, repo, 'repo').toLowerCase()))];
  if (names.length === 0) return [];
  // The issue repo's time is the first save after the last one that kept
  // the issues somewhere else.
  const { results } = await db
    .prepare(
      `SELECT p.repo, p.issue_repo, p.repo_id, p.issue_repo_id, p.added_at,
         (SELECT MIN(s.changed_at) FROM project_settings s WHERE s.repo = p.repo AND s.version > COALESCE(
           (SELECT MAX(o.version) FROM project_settings o WHERE o.repo = p.repo
              AND COALESCE(json_extract(o.settings, '$.issueRepo'), o.repo) <> p.issue_repo COLLATE NOCASE), 0))
           AS issue_repo_since
       FROM projects p
       WHERE p.repo IN (SELECT value FROM json_each(?1)) OR p.issue_repo IN (SELECT value FROM json_each(?1))`,
    )
    .bind(JSON.stringify(names))
    .all<{
      repo: string;
      issue_repo: string;
      repo_id: number | null;
      issue_repo_id: number | null;
      added_at: number;
      issue_repo_since: number | null;
    }>();
  const idOf = (id: number | null, field: string) => (id === null ? null : mustParse(githubRepoId, id, field));
  return results.flatMap((row) => {
    const found: StoredRepoId[] = [];
    const [code, issues] = [row.repo.toLowerCase(), row.issue_repo.toLowerCase()];
    if (names.includes(code)) {
      found.push({ project: row.repo, role: 'code', repo: row.repo, id: idOf(row.repo_id, 'repoId'), since: checkTime(row.added_at) });
    }
    if (issues !== code && names.includes(issues)) {
      found.push({
        project: row.repo,
        role: 'issues',
        repo: row.issue_repo,
        id: idOf(row.issue_repo_id, 'issueRepoId'),
        since: checkTime(row.issue_repo_since ?? row.added_at),
      });
    }
    return found;
  });
}

/**
 * Stores GitHub's ID for a repo a project stored with none, while it still
 * has none and the project still keeps the repo under that name. A code
 * repo that also holds the project's issues gets the ID for both.
 */
export function fillRepoIdStatement(
  db: D1Database,
  stored: StoredRepoId,
  id: number,
  approvedBy?: { by: number; at: number },
): D1PreparedStatement {
  const value = mustParse(githubRepoId, id, 'id');
  if (stored.role === 'code') {
    // With approvedBy, the fill lands only when that approval did, in the
    // same transaction, as leaveDoNotListWhenApproved checks itself.
    const guard =
      approvedBy === undefined
        ? ''
        : ` AND EXISTS (SELECT 1 FROM projects WHERE repo = ?1 AND status = 'approved'
             AND status_changed_by = ?3 AND status_changed_at = ?4)`;
    const statement = db.prepare(
      `UPDATE projects SET repo_id = ?2,
         issue_repo_id = CASE WHEN issue_repo = repo THEN COALESCE(issue_repo_id, ?2) ELSE issue_repo_id END
       WHERE repo = ?1 AND repo_id IS NULL${guard}`,
    );
    return approvedBy === undefined
      ? statement.bind(stored.project, value)
      : statement.bind(stored.project, value, mustParse(githubId, approvedBy.by, 'by'), checkTime(approvedBy.at));
  }
  return db
    .prepare('UPDATE projects SET issue_repo_id = ?3 WHERE repo = ?1 AND issue_repo = ?2 AND issue_repo_id IS NULL')
    .bind(stored.project, stored.repo, value);
}

export async function fillRepoId(db: D1Database, stored: StoredRepoId, id: number): Promise<void> {
  await fillRepoIdStatement(db, stored, id).run();
}

/**
 * The names of every project whose code repo has GitHub's ID `id`, whatever
 * its status, the one added first first. There is more than one when the
 * repo was registered again after another repo took its project's name.
 */
export async function projectsWithRepoId(db: D1Database, id: number): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT repo FROM projects WHERE repo_id = ? ORDER BY added_at, repo')
    .bind(mustParse(githubRepoId, id, 'id'))
    .all<{ repo: string }>();
  return results.map((row) => row.repo);
}

/**
 * The name of the project whose code repo has GitHub's ID `id`, whatever
 * its status, or null when no project stored that ID. A repo GitHub renamed
 * keeps its ID, so the project can be under the repo's old name.
 */
export async function projectWithRepoId(db: D1Database, id: number): Promise<string | null> {
  return db
    .prepare('SELECT repo FROM projects WHERE repo_id = ? ORDER BY added_at, repo LIMIT 1')
    .bind(mustParse(githubRepoId, id, 'id'))
    .first<string>('repo');
}

/** A project Good First Token paused on its own, with the ID of the status change that paused it. */
export interface SelfPausedProject {
  project: ProjectRecord;
  /** The project's latest status change, which paused it. */
  changeId: number;
}

/** A pause that names no one, made by Good First Token on its own. */
const SELF_PAUSED = "p.status = 'paused' AND p.status_changed_by IS NULL";

/**
 * Every project Good First Token paused on its own, the sync's pauses and
 * the policy crawler's, the one paused longest ago first, each with the ID
 * of the status change that paused it. A new status change gives it a new
 * ID, so an ID names one pause.
 */
export async function listSelfPausedProjects(db: D1Database): Promise<SelfPausedProject[]> {
  const { results } = await db
    .prepare(
      `SELECT p.*, s.settings,
         (SELECT MAX(c.id) FROM project_status_changes c WHERE c.repo = p.repo) AS change_id
       FROM projects p
       JOIN project_settings s ON s.repo = p.repo AND s.version = p.settings_version
       WHERE ${SELF_PAUSED}
       ORDER BY p.status_changed_at, p.repo`,
    )
    .all<ProjectRow & { change_id: number }>();
  return results.map((row) => ({ project: toProject(row), changeId: mustParse(count, row.change_id, 'changeId') }));
}

/**
 * The project Good First Token paused on its own whose latest status change
 * is `changeId`, or null when there is none: no such change, a project that
 * isn't paused that way, or one whose status changed since.
 */
export async function getSelfPausedProject(db: D1Database, changeId: number): Promise<SelfPausedProject | null> {
  const change = mustParse(count, changeId, 'changeId');
  const row = await db
    .prepare(
      `${SELECT_PROJECT}
       WHERE ${SELF_PAUSED}
         AND p.repo = (SELECT repo FROM project_status_changes WHERE id = ?1)
         AND ?1 = (SELECT MAX(c.id) FROM project_status_changes c WHERE c.repo = p.repo)`,
    )
    .bind(change)
    .first<ProjectRow>();
  return row === null ? null : { project: toProject(row), changeId: change };
}
