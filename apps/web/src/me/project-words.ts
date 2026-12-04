import type { ProjectStatus } from '@goodfirsttoken/core';

// The words for a person's projects on /me, which the page and /me.md share
// (docs/specs/add-a-repo.md, under /me). It imports no server code, so the
// page can use it.

/** Each status as the page names it. A pending project is waiting for an admin. */
export const PROJECT_STATUS_NAMES: Record<ProjectStatus, string> = {
  pending: 'waiting for review',
  approved: 'approved',
  paused: 'paused',
  rejected: 'rejected',
};

/** What a rejected project's row says it can do. */
export const REGISTER_AGAIN = 'Register it again';

/** What the section says, on /me and in /me.md, when the projects can't be read. */
export const PROJECTS_UNREADABLE = "Your projects can't be read right now. Load the page again in a minute.";
