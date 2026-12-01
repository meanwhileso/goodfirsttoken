import { describe, expect, test } from 'vitest';
import { isDemoted, pastClaimsOf, POOL, rankIssues, weightedOrder, type Candidate, type PastClaim } from '../../src/donor/pick';

// How suggest_issues orders the issues waiting for an agent. Every project
// and issue here is made up.

function candidate(issue: string, rest: Partial<Candidate> = {}): Candidate {
  return {
    issue,
    project: issue.slice(0, issue.indexOf('#')),
    title: 'Fix a thing',
    labels: ['help wanted'],
    language: null,
    holding: 0,
    estimate: null,
    ...rest,
  };
}

describe('ranking against interests', () => {
  test("issues in a project the donor named come first, then ones in their language, then ones matching kinds of work they like", () => {
    const issues = [
      candidate('sample-owner/sample-app#1'),
      candidate('sample-owner/sample-docs#2', { title: 'Documentation for the rewrite rules' }),
      candidate('sample-owner/sample-harbor#3', { language: 'Go' }),
      candidate('sample-owner/sample-bundler#4'),
    ];

    const ranked = rankIssues(issues, { projects: ['sample-bundler'], languages: ['go'], kinds: ['docs'] });

    expect(ranked.map((c) => c.issue)).toEqual([
      'sample-owner/sample-bundler#4',
      'sample-owner/sample-harbor#3',
      'sample-owner/sample-docs#2',
      'sample-owner/sample-app#1',
    ]);
  });

  test('a project is named by owner/name, by its name alone, or by its issue repo, and a language can be a label', () => {
    const inIssueRepo = candidate('sample-owner/sample-issues#1', { project: 'sample-owner/sample-app' });
    const labelled = candidate('sample-owner/sample-tools#2', { labels: ['help wanted', 'rust'] });
    const other = candidate('sample-owner/sample-desktop#3');

    expect(rankIssues([other, inIssueRepo], { projects: ['Sample-Owner/Sample-Issues'], languages: [], kinds: [] })[0]).toBe(inIssueRepo);
    expect(rankIssues([other, inIssueRepo], { projects: ['sample-app'], languages: [], kinds: [] })[0]).toBe(inIssueRepo);
    expect(rankIssues([other, labelled], { projects: [], languages: ['Rust'], kinds: [] })[0]).toBe(labelled);
  });

  test('a kind of work of several words matches those words in a row, in the title or a label', () => {
    const inTitle = candidate('sample-owner/sample-app#1', { title: 'Better error handling in rewrites' });
    const inLabel = candidate('sample-owner/sample-app#2', { labels: ['help wanted', 'error-handling'] });
    const apart = candidate('sample-owner/sample-app#3', { title: 'Log the error when handling a rewrite' });
    const interests = { projects: [], languages: [], kinds: ['Error Handling'] };

    const ranked = rankIssues([apart, inTitle, inLabel], interests);

    expect(ranked).toEqual([inTitle, inLabel, apart]);
  });

  test('among equal matches, the issue with fewer claims holding a slot comes first, then the order given', () => {
    const busy = candidate('sample-owner/sample-app#1', { holding: 2 });
    const quiet = candidate('sample-owner/sample-app#2');
    const alsoQuiet = candidate('sample-owner/sample-app#3');

    expect(rankIssues([busy, quiet, alsoQuiet], null)).toEqual([quiet, alsoQuiet, busy]);
  });
});

describe('the random order', () => {
  const ranked = Array.from({ length: POOL + 3 }, (_, rank) => `rank ${String(rank)}`);

  /** Which issue leads the order for each of `draws` first draws spread evenly from 0 up to 1. */
  function leaders(draws: number): Map<string, number> {
    const led = new Map<string, number>();
    for (let i = 0; i < draws; i++) {
      let first = true;
      const random = () => {
        const value = first ? (i + 0.5) / draws : 0;
        first = false;
        return value;
      };
      const [leader = ''] = weightedOrder(ranked, random);
      led.set(leader, (led.get(leader) ?? 0) + 1);
    }
    return led;
  }

  test('the order holds every issue in the ranking once, so a pick that fails gives way to the rest of the ranking', () => {
    const order = weightedOrder(ranked, Math.random);

    expect([...order].sort()).toEqual([...ranked].sort());
  });

  test('an issue below the top 12 is drawn only as the ones above it are placed', () => {
    // A draw at the top of its range places the last of the 12 issues
    // in the draw, and each place lets the next issue down join them.
    const order = [...weightedOrder(ranked, () => 0.999_999)];

    expect(order.slice(0, 4)).toEqual(['rank 11', 'rank 12', 'rank 13', 'rank 14']);
    expect([...weightedOrder(ranked, () => 0)]).toEqual(ranked);
  });

  test('a walk that stops after a few issues makes one draw for each, however many issues wait', () => {
    const waiting = Array.from({ length: 40_000 }, (_, rank) => `rank ${String(rank)}`);
    let draws = 0;
    const random = () => {
      draws += 1;
      return 0.5;
    };

    const taken: string[] = [];
    for (const issue of weightedOrder(waiting, random)) {
      taken.push(issue);
      if (taken.length === 3) break;
    }

    expect(taken).toHaveLength(3);
    expect(draws).toBe(3);
  });

  test('every issue at the top can lead, and the higher an issue ranks, the more often it leads', () => {
    const led = leaders(1000);
    const counts = ranked.slice(0, POOL).map((issue) => led.get(issue) ?? 0);

    expect(ranked.slice(POOL).some((issue) => led.has(issue))).toBe(false);
    expect(counts.every((n) => n > 0)).toBe(true);
    for (let rank = 1; rank < counts.length; rank++) {
      expect(counts[rank], `rank ${String(rank)}`).toBeLessThan(counts[rank - 1] ?? 0);
    }
  });

  test('two donors with different draws get different orders, so they spread out', () => {
    const draws = (seed: number) => {
      let state = seed;
      return () => {
        state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
        return state / 2_147_483_648;
      };
    };

    const first = (seed: number) => [...weightedOrder(ranked, draws(seed))].slice(0, 3);

    expect(first(1)).not.toEqual(first(2));
  });
});

describe('what past claims took', () => {
  const MINUTE = 60_000;
  /** A claim made at 0 that submitted after `minutes`, and is in `state` now. */
  const took = (minutes: number, state = 'pr_opened'): PastClaim => ({ claimedAt: 0, submittedAt: minutes * MINUTE, state });

  test('the estimate is the median of the minutes from claim to submit, the mean of the middle two for an even count', () => {
    expect(pastClaimsOf([took(10), took(100), took(30)])).toEqual({ minutes: 30, claims: 3 });
    expect(pastClaimsOf([took(100), took(10), took(30), took(50)])).toEqual({ minutes: 40, claims: 4 });
  });

  test('fewer than 2 claims that submitted work give no estimate', () => {
    expect(pastClaimsOf([])).toBeNull();
    expect(pastClaimsOf([took(500)])).toBeNull();
    expect(pastClaimsOf([took(500), { claimedAt: 0, submittedAt: null, state: 'active' }])).toBeNull();
  });

  test('released and expired claims are ignored, and a claim still working has nothing to count', () => {
    const working: PastClaim = { claimedAt: 0, submittedAt: null, state: 'paused' };

    expect(pastClaimsOf([took(20), took(40), took(1_000, 'released'), took(2_000, 'expired'), working])).toEqual({
      minutes: 30,
      claims: 2,
    });
    expect(pastClaimsOf([took(20), took(1_000, 'released'), took(2_000, 'expired')])).toBeNull();
  });
});

describe('fitting the session', () => {
  test('an estimate more than twice the time left demotes an issue, and exactly twice does not', () => {
    expect(isDemoted({ estimate: 60.1 }, 30)).toBe(true);
    expect(isDemoted({ estimate: 60 }, 30)).toBe(false);
    // The time left counts, not the budget the session began with.
    expect(isDemoted({ estimate: 50 }, 20)).toBe(true);
    expect(isDemoted({ estimate: 50 }, 25)).toBe(false);
  });

  test('an issue with no estimate, or a session with no time budget, demotes nothing', () => {
    expect(isDemoted({ estimate: null }, 1)).toBe(false);
    expect(isDemoted({ estimate: 10_000 }, null)).toBe(false);
  });

  test('a demoted issue ranks below every issue that fits, whatever its interest score', () => {
    const match = candidate('sample-owner/sample-bundler#1', { estimate: 500 });
    const fits = candidate('sample-owner/sample-app#2', { estimate: 20 });
    const unknown = candidate('sample-owner/sample-docs#3');
    const interests = { projects: ['sample-bundler'], languages: [], kinds: [] };

    expect(rankIssues([match, fits, unknown], interests, 30)).toEqual([fits, unknown, match]);
  });

  test('sessions with no time budget rank as before', () => {
    const match = candidate('sample-owner/sample-bundler#1', { estimate: 500 });
    const fits = candidate('sample-owner/sample-app#2', { estimate: 20 });
    const interests = { projects: ['sample-bundler'], languages: [], kinds: [] };

    expect(rankIssues([fits, match], interests, null)).toEqual([match, fits]);
    expect(rankIssues([fits, match], interests)).toEqual([match, fits]);
  });

  test('the draw places every demoted issue after every issue that fits, whatever it draws', () => {
    const fit = Array.from({ length: 4 }, (_, i) => `fits ${String(i)}`);
    const slow = Array.from({ length: 4 }, (_, i) => `slow ${String(i)}`);
    const demoted = (item: string) => item.startsWith('slow');
    for (let seed = 0; seed < 200; seed++) {
      let state = seed + 1;
      const random = () => {
        state = (state * 48_271) % 2_147_483_647;
        return state / 2_147_483_647;
      };
      const order = [...weightedOrder([...fit.slice(0, 2), ...slow.slice(0, 2), ...fit.slice(2), ...slow.slice(2)], random, demoted)];

      expect(order.slice(0, 4).every((item) => !demoted(item))).toBe(true);
      expect(order.slice(4).every(demoted)).toBe(true);
      expect([...order].sort()).toEqual([...fit, ...slow].sort());
    }
    // Even the draw that favors the bottom of the pool keeps them apart.
    expect([...weightedOrder(['slow', 'fits'], () => 0, demoted)]).toEqual(['fits', 'slow']);
  });
});
