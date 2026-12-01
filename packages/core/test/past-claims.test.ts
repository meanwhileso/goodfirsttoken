import { describe, expect, test } from 'vitest';
import { describePastClaims } from '../src/tools/text';

// The line suggest_issues shows for what past claims on an issue took.

describe('describePastClaims', () => {
  test('names the units in both halves, with minutes to the nearest 5', () => {
    expect(describePastClaims({ minutes: 47, claims: 3, minutesLeft: 31 })).toBe(
      'Past claims took about 45 minutes (3 claims). This session has 30 minutes left.',
    );
  });

  test('says hours, to the nearest half hour, past 90 minutes, and still says 90 minutes at 90', () => {
    expect(describePastClaims({ minutes: 90, claims: 2, minutesLeft: 10 })).toContain('about 90 minutes');
    expect(describePastClaims({ minutes: 100, claims: 2, minutesLeft: 10 })).toContain('about 1.5 hours');
    expect(describePastClaims({ minutes: 185, claims: 2, minutesLeft: 125 })).toBe(
      'Past claims took about 3 hours (2 claims). This session has 2 hours left.',
    );
  });

  test('never rounds a short time to nothing', () => {
    expect(describePastClaims({ minutes: 1, claims: 2, minutesLeft: 2 })).toBe(
      'Past claims took about 1 minute (2 claims). This session has 2 minutes left.',
    );
  });
});
