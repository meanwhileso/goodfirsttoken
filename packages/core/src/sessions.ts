import { z } from 'zod';
import { agentName, count, epochMs, githubId, id, issueRef, wholeNumber } from './primitives';

// A donor's session (spec section 7): one run of spending tokens, from
// start_session until the budget runs out or the harness stops.

/** How much the donor wants to spend this session. */
export const budgetSchema = z.discriminatedUnion(
  'kind',
  [
    z.object({ kind: z.literal('issues'), count: wholeNumber(1, 100) }),
    z.object({ kind: z.literal('time'), minutes: wholeNumber(1, 24 * 60) }),
    z.object({ kind: z.literal('until_limit') }),
  ],
  { error: 'must be a number of issues, a number of minutes, or until_limit' },
);
export type Budget = z.infer<typeof budgetSchema>;

/** The most picks a session's queue holds. */
export const MAX_QUEUE = 20;

/** The donor's picks waiting in a session, in order. Each is claimed only when the agent reaches it. */
export const queueSchema = z.array(issueRef).max(MAX_QUEUE, `must list at most ${String(MAX_QUEUE)} issues`);

/** A stored session. Time spent is counted from `startedAt`. */
export const sessionRecordSchema = z.object({
  id,
  /** The donor. */
  githubId,
  agent: agentName,
  budget: budgetSchema,
  startedAt: epochMs,
  /** When the session last called suggest_issues or claim_issue, or when it started. */
  activeAt: epochMs,
  /** Issues claimed in this session, counted against a budget of issues. */
  issuesClaimed: count,
  /** The donor's picks not claimed yet, in order. */
  queue: queueSchema,
});
export type SessionRecord = z.infer<typeof sessionRecordSchema>;

/** What is left of a session's budget at a moment. */
export interface BudgetLeft {
  /** True once the budget allows no new claim. */
  spent: boolean;
  /** Issues the session can still claim, or null unless its budget is a number of issues. */
  issuesLeft: number | null;
  /** When a budget of time runs out, or null for any other budget. */
  endsAt: number | null;
}

/**
 * What is left of the session's budget at `now`. A budget of issues is spent
 * once that many were claimed in the session. A budget of time is spent once
 * that many minutes have passed since the session started. Until the limit
 * is never spent: the session runs until the harness stops.
 */
export function budgetLeft(
  session: Pick<SessionRecord, 'budget' | 'startedAt' | 'issuesClaimed'>,
  now: number,
): BudgetLeft {
  const { budget } = session;
  switch (budget.kind) {
    case 'issues': {
      const issuesLeft = Math.max(0, budget.count - session.issuesClaimed);
      return { spent: issuesLeft === 0, issuesLeft, endsAt: null };
    }
    case 'time': {
      const endsAt = session.startedAt + budget.minutes * 60_000;
      return { spent: now >= endsAt, issuesLeft: null, endsAt };
    }
    case 'until_limit':
      return { spent: false, issuesLeft: null, endsAt: null };
  }
}

/**
 * How long an until_limit session's queue keeps its picks out of the
 * donor's other sessions after it last called suggest_issues or
 * claim_issue. A session with an issues or time budget keeps its picks out
 * while it has budget, however long it idles.
 */
export const SESSION_IDLE_MS = 24 * 60 * 60 * 1000;

/** A skill's version, its plugin's, like 0.6.7. */
export const skillVersionSchema = z.string().regex(/^\d+\.\d+\.\d+$/, 'must be a version like 0.6.7');

/**
 * What start_session tells an agent on an older skill. The whole notice is
 * in the structured result, since Claude Code hands its agent that result
 * and leaves out the text.
 */
export const skillUpdateSchema = z.object({
  latest: skillVersionSchema,
  /** Null for a skill that sent no version, as skills before the field did. */
  yours: skillVersionSchema.nullable(),
  /** What to tell the donor, how to update in each harness, and when to go on. */
  message: z.string(),
  /** The commands the message names, each list run in order. */
  commands: z.object({
    /** The Claude Code plugin. Restart Claude Code after them. */
    claudeCode: z.array(z.string()),
    /** Skills added with npx skills, as in Codex, run in the folder they were added in. */
    npxSkills: z.array(z.string()),
    /** Skills added with npx skills globally. */
    npxSkillsGlobal: z.array(z.string()),
  }),
});
export type SkillUpdate = z.infer<typeof skillUpdateSchema>;

/** The notice for a skill at `yours`, when `latest` is out. */
export function skillUpdate(latest: string, yours: string | null): SkillUpdate {
  const commands = {
    claudeCode: ['claude plugin marketplace update goodfirsttoken', 'claude plugin update goodfirsttoken@goodfirsttoken'],
    npxSkills: ['npx skills update'],
    npxSkillsGlobal: ['npx skills update -g'],
  };
  const run = (list: string[]) => list.map((command) => `\`${command}\``).join(', then ');
  return {
    latest,
    yours,
    message: [
      `A newer Good First Token skill is out: ${latest}. ${
        yours === null ? 'This one is older and sent no version.' : `This one is ${yours}.`
      } Tell the donor before you claim anything. Work submitted with an old skill can be refused.`,
      `To update in Claude Code, run ${run(commands.claudeCode)}, then restart Claude Code.`,
      `For skills added with npx skills, as in Codex, run ${run(commands.npxSkills)} in the folder they were added in, or ${run(commands.npxSkillsGlobal)} for global ones.`,
      'Then start a new session. Go on with this one only when the donor says to.',
    ].join('\n'),
    commands,
  };
}
