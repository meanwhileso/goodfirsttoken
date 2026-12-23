import type { DocsHash, RepoFacts } from '@goodfirsttoken/core';
import { anthropicApiKey, modelDailyBudgetUsd } from '../anthropic';
import {
  getModelRead,
  getModelReading,
  getReaderState,
  lastRejectedFind,
  retirePending,
  setReaderState,
  stagePending,
  type ReadingPurpose,
} from '../db';
import { readsSame, docsBytes, findTier, MAX_DOCS_BYTES, utcDay, type Share } from './reader';
import { READER_VERSION } from './reader/version';
import type { FoundRepo } from './reads';
import type { PolicyFile, RepoLabel } from './rules';

// The crawl consumer's half of the model policy reader
// (docs/specs/model-policy-reader.md, under When the model reads and Where it
// runs). Once the crawler has read a repo's docs, this decides whether the
// model reads them, and if so stages them in D1, with the repo's labels, for
// the hourly run to send through the Message Batches API
// (src/crawl/batches.ts). It makes every GitHub read the reading needs, so
// the batch job never calls GitHub. The model's reading decides
// (src/crawl/decide.ts). Nothing is staged without an ANTHROPIC_API_KEY, or
// with a budget of 0.

/** What the model's half of one crawl run did, for its log line. */
export interface ReaderRun {
  /** Readings staged for the next batch. */
  staged: number;
  /** Docs the model read before, with this reader version, so no model call. */
  cacheHits: number;
  /** Weekly reads of docs the last weekly read read, which decide nothing. */
  same: number;
  /** Seeds whose rejected find has the same docs, which stay out with no model call. */
  rejectedSame: number;
  /** Seeds that take no outside pull requests, left out with no model call. */
  notListable: number;
  /** Repos whose docs are past the size cap, which get no verdict. */
  tooBig: string[];
  /** Repos whose labels GitHub didn't give, so nothing was staged. */
  noLabels: string[];
  /** Calls to GitHub the model's half made for its staging. */
  githubCalls: number;
}

export function newReaderRun(): ReaderRun {
  return { staged: 0, cacheHits: 0, same: 0, rejectedSame: 0, notListable: 0, tooBig: [], noLabels: [], githubCalls: 0 };
}

/** Whether the model reads, and when it doesn't, why. */
export type ReaderStatus = { reads: true } | { reads: false; why: 'no_key' | 'no_budget' };

/** The last UTC day the log said the reader has no key or no budget, so it says so once a day. */
const SAID_WAITING = 'said_waiting_on';

/**
 * Whether the model reads in this run: the key is set, and the day's budget
 * is more than 0. Without the key or the budget, the log says so once a UTC
 * day.
 */
export async function readerStatus(db: D1Database, now: number): Promise<ReaderStatus> {
  const why = anthropicApiKey() === null ? 'no_key' : modelDailyBudgetUsd() <= 0 ? 'no_budget' : null;
  if (why === null) return { reads: true };
  const day = utcDay(now);
  if ((await getReaderState(db, SAID_WAITING)) !== day) {
    await setReaderState(db, SAID_WAITING, day);
    console.warn(
      why === 'no_key'
        ? 'The policy reader read nothing with the model. The ANTHROPIC_API_KEY secret is not set, so seeds wait for an admin to list them by hand, and weekly reads run only the pull request check. docs/self-hosting.md says how to set it.'
        : 'The policy reader read nothing with the model. MODEL_DAILY_BUDGET_USD is 0 or not set, so the model may spend nothing. docs/self-hosting.md says how to set it.',
    );
  }
  return { reads: false, why };
}

/** A repo read whole, with what the staging needs. */
export interface ReadRepo {
  name: string;
  identity: FoundRepo['identity'];
  branch: string | null;
  commit: string | null;
  standing: RepoFacts | null;
  vouch: string | null;
}

/** GitHub reads the staging makes, each once per repo. */
export interface SharedReads {
  /** Why the repo can't be listed, or null when it can. */
  listable: (repo: string) => Promise<string | null>;
  /** The repo's labels, or null when GitHub doesn't show it. Throws RepoFailed. */
  labels: (repo: string) => Promise<RepoLabel[] | null>;
}

/** Each read once per repo, with its answer, or its failure, kept for the next ask. */
export function sharedReads(reads: SharedReads): SharedReads {
  const listable = new Map<string, Promise<string | null>>();
  const labels = new Map<string, Promise<RepoLabel[] | null>>();
  const once = <T>(cache: Map<string, Promise<T>>, read: (repo: string) => Promise<T>) => (repo: string) => {
    const key = repo.toLowerCase();
    let found = cache.get(key);
    if (found === undefined) {
      found = read(repo);
      cache.set(key, found);
    }
    return found;
  };
  return { listable: once(listable, reads.listable), labels: once(labels, reads.labels) };
}

export interface StageDeps {
  db: D1Database;
  now: () => number;
  /** How many calls the run made to GitHub so far, to count the staging's. */
  calls: () => number;
}

interface Stage {
  /** The name the reading is kept under: the repo's for a seed, and the project's for a weekly read, which a rename on GitHub doesn't change. */
  key: string;
  purpose: ReadingPurpose;
  share: Share;
  repo: ReadRepo;
  files: readonly PolicyFile[];
  hash: DocsHash;
  /** For a label check on its own, the kept reading's output. */
  labelsFor?: { readingOutput: unknown };
  /** For a second reading for a pause, on its own, the kept first reading's output. */
  secondFor?: { firstOutput: unknown };
}

/**
 * Stages a reading, or a label check on its own, with the repo's labels.
 * False when GitHub doesn't show the labels. Throws RepoFailed when GitHub
 * fails on them, so the consumer sends the repo back alone.
 */
async function stage(deps: StageDeps, run: ReaderRun, reads: SharedReads, what: Stage): Promise<boolean> {
  const { repo } = what;
  if (repo.commit === null || repo.branch === null || repo.standing === null) return false;
  const labels = await reads.labels(repo.name);
  if (labels === null) {
    run.noLabels.push(repo.name);
    console.warn(`The policy reader staged nothing for ${repo.name}, since GitHub didn't give its labels. It reads it at its next read.`);
    return false;
  }
  await stagePending(
    deps.db,
    {
      repo: what.key,
      purpose: what.purpose,
      share: what.share,
      docsHash: what.hash,
      commit: repo.commit,
      branch: repo.branch,
      facts: what.purpose === 'seed' && repo.identity ? { ...repo.standing, repoId: repo.identity.id } : repo.standing,
      vouch: repo.vouch,
      labels,
      files: what.files,
      ...(what.labelsFor === undefined ? {} : { labelsFor: what.labelsFor }),
      ...(what.secondFor === undefined ? {} : { secondFor: what.secondFor }),
    },
    deps.now(),
  );
  run.staged += 1;
  return true;
}

/** Whether the files are past the size cap, which the log names. */
function tooBig(run: ReaderRun, repo: string, files: readonly PolicyFile[]): boolean {
  const bytes = docsBytes(files);
  if (bytes <= MAX_DOCS_BYTES) return false;
  run.tooBig.push(repo);
  console.warn(
    `The policy reader gave ${repo} no verdict: its docs hold ${bytes.toLocaleString('en-US')} bytes of text, past the ${MAX_DOCS_BYTES.toLocaleString('en-US')} the model reads.`,
  );
  return true;
}

/**
 * Decides whether the model reads a seed's docs, and stages them when it
 * does. Docs it read before with this reader version cost no reading, and
 * when that reading would make a find, they get a fresh label check. A seed
 * whose rejected find has the same docs stays out. Past the size cap, or for
 * a seed that takes no outside pull requests, the model reads nothing. Then
 * it reads the labels, and stages both. Throws RepoFailed when GitHub fails
 * on the labels.
 */
export async function stageSeed(
  deps: StageDeps,
  run: ReaderRun,
  reads: SharedReads,
  what: { repo: ReadRepo; files: readonly PolicyFile[]; hash: DocsHash },
  /** The share of the model's budget it reads within: admin seeds', or requested repos'. */
  share: Extract<Share, 'seeds' | 'requests'> = 'seeds',
): Promise<void> {
  const before = deps.calls();
  try {
    const { repo, files, hash } = what;
    if (files.length === 0) return;
    if (tooBig(run, repo.name, files)) return;
    const kept = await getModelReading(deps.db, repo.name);
    if (readsSame(kept, hash)) {
      run.cacheHits += 1;
      // A reading that would make a find gets a fresh label check, from its kept output, with no new reading,
      // unless the seed stays out: its rejected find has the same docs, or it takes no outside pull requests.
      if (
        kept !== null &&
        kept.output !== null &&
        findTier(kept.reading) !== null &&
        (await lastRejectedFind(deps.db, repo.name))?.docsHash !== hash &&
        (await reads.listable(repo.name)) === null
      ) {
        await stage(deps, run, reads, { ...what, key: repo.name, purpose: 'seed', share, labelsFor: { readingOutput: kept.output } });
      }
      return;
    }
    if ((await lastRejectedFind(deps.db, repo.name))?.docsHash === hash) {
      run.rejectedSame += 1;
      return;
    }
    if ((await reads.listable(repo.name)) !== null) {
      run.notListable += 1;
      return;
    }
    await stage(deps, run, reads, { ...what, key: repo.name, purpose: 'seed', share });
  } finally {
    run.githubCalls += deps.calls() - before;
  }
}

/** What the model's half of a weekly read did with the docs. */
export type RereadStage =
  /** Staged for the next batch. */
  | 'staged'
  /** Read before with this reader version, so the kept reading stands for them. */
  | 'cached'
  /** The docs the last weekly read read, which decide nothing. */
  | 'same'
  /** Past the size cap, which is no verdict. */
  | 'too_big'
  /** Nothing staged: no files, or no labels from GitHub. */
  | 'none';

/**
 * Decides whether the model reads a listed project's docs on its weekly
 * read, and stages them when it does. The docs the last weekly read read,
 * with this reader version, decide nothing. Docs it read before cost no
 * call. Past the size cap is no verdict. Docs whose hash changed get their
 * labels read and are staged.
 */
export async function stageReread(
  deps: StageDeps,
  run: ReaderRun,
  reads: SharedReads,
  what: { project: string; repo: ReadRepo; files: readonly PolicyFile[]; hash: DocsHash },
): Promise<RereadStage> {
  const before = deps.calls();
  try {
    const { repo, files, hash } = what;
    if (files.length === 0) return 'none';
    const last = await getModelRead(deps.db, what.project);
    if (last !== null && last.docsHash === hash && last.readerVersion === READER_VERSION) {
      run.same += 1;
      // A reading of other docs, still waiting, would decide on docs that are no longer the repo's.
      await retirePending(deps.db, what.project);
      return 'same';
    }
    if (tooBig(run, repo.name, files)) return 'too_big';
    // Kept under the project's name, which a rename on GitHub doesn't change.
    const kept = await getModelReading(deps.db, what.project);
    // A kept reading stands only with its output, which the decision reads again against the files.
    if (readsSame(kept, hash) && kept?.output != null) {
      run.cacheHits += 1;
      await retirePending(deps.db, what.project);
      return 'cached';
    }
    return (await stage(deps, run, reads, { ...what, key: what.project, purpose: 'reread', share: 'weekly' })) ? 'staged' : 'none';
  } finally {
    run.githubCalls += deps.calls() - before;
  }
}

/**
 * Stages a second reading of a listed project's docs, on its own, for a
 * pause, when its kept reading of the same docs reads a move into a ban.
 * False when GitHub didn't give the labels.
 */
export async function stageSecondReading(
  deps: StageDeps,
  run: ReaderRun,
  reads: SharedReads,
  what: { project: string; repo: ReadRepo; files: readonly PolicyFile[]; hash: DocsHash; firstOutput: unknown },
): Promise<boolean> {
  return stage(deps, run, reads, { ...what, key: what.project, purpose: 'reread', share: 'weekly', secondFor: { firstOutput: what.firstOutput } });
}
