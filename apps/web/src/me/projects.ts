import type { ProjectStatus } from '@goodfirsttoken/core';
import { getPerson, listOwnRegistrations } from '../db';
import { hasPage } from '../project/shown';

// The projects the signed-in person registered, for /me and /me.md
// (docs/specs/add-a-repo.md, under /me). They are read from the database
// alone, with no role checked on GitHub, since these are the person's own
// registrations and the reasons on them were written to them.

/** The most projects /me lists. */
const PROJECTS_SHOWN = 50;

/** One project the person registered, with where it stands now. */
export interface OwnProject {
  repo: string;
  status: ProjectStatus;
  /** Why it was rejected or paused, in the words of whoever did. */
  reason: string | null;
  /** The login of who paused it now, when it is paused and someone did. */
  pausedBy: string | null;
  /** When it was registered, for a project waiting for review, or when it got its status. */
  at: number;
  /** The project page, when the repo has one, by the rule the project page uses. */
  projectUrl: string | null;
}

/** The person's own registrations, newest first. */
export async function ownProjects(db: D1Database, person: number, origin: string): Promise<OwnProject[]> {
  const projects = await listOwnRegistrations(db, person, PROJECTS_SHOWN);
  return Promise.all(
    projects.map(async (project) => {
      // A login can change hands, so people show by the login they have now.
      const by = project.status === 'paused' && project.statusChangedBy !== null ? await getPerson(db, project.statusChangedBy) : null;
      return {
        repo: project.repo,
        status: project.status,
        reason: project.statusReason,
        pausedBy: by?.login ?? null,
        at: project.status === 'pending' ? project.addedAt : project.statusChangedAt,
        projectUrl: (await hasPage(db, project)) ? `${origin}/${project.repo}` : null,
      };
    }),
  );
}
