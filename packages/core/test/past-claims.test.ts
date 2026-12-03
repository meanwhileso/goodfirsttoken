import { describe, expect, test } from 'vitest';
import { describePastClaims, describeTimeLeft } from '../src/tools/text';

// The line suggest_issues shows for what past claims on an issue took.

describe('describePastClaims', () => {
  test('names the units in both halves, with minutes to the nearest 5', () => {
    expect(describePastClaims({ minutes: 47, claims: 3, minutesLeft: 31 })).toBe(
      'Past claims took about 45 minutes (3 claims). This session has at least 30 minutes left.',
    );
  });

  test('says hours, to the nearest half hour, past 90 minutes, and still says 90 minutes at 90', () => {
    expect(describePastClaims({ minutes: 90, claims: 2, minutesLeft: 10 })).toContain('about 90 minutes');
    expect(describePastClaims({ minutes: 100, claims: 2, minutesLeft: 10 })).toContain('about 1.5 hours');
    expect(describePastClaims({ minutes: 185, claims: 2, minutesLeft: 125 })).toBe(
      'Past claims took about 3 hours (2 claims). This session has at least 2 hours left.',
    );
  });

  test('never rounds a short time to nothing', () => {
    expect(describePastClaims({ minutes: 1, claims: 2, minutesLeft: 2 })).toBe(
      'Past claims took about 1 minute (2 claims). This session has 2 minutes left.',
    );
  });
});

describe('describeTimeLeft', () => {
  test('gives the exact minutes under 5', () => {
    expect(describeTimeLeft(1)).toBe('This session has 1 minute left.');
    expect(describeTimeLeft(3)).toBe('This session has 3 minutes left.');
    expect(describeTimeLeft(4)).toBe('This session has 4 minutes left.');
    expect(describeTimeLeft(4.9)).toBe('This session has 4 minutes left.');
  });

  test('rounds down to the 5 below from 5 minutes, never up', () => {
    expect(describeTimeLeft(5)).toBe('This session has 5 minutes left.');
    expect(describeTimeLeft(6)).toBe('This session has at least 5 minutes left.');
    expect(describeTimeLeft(9)).toBe('This session has at least 5 minutes left.');
    expect(describeTimeLeft(9.9)).toBe('This session has at least 5 minutes left.');
    expect(describeTimeLeft(10)).toBe('This session has 10 minutes left.');
    expect(describeTimeLeft(89)).toBe('This session has at least 85 minutes left.');
    expect(describeTimeLeft(90)).toBe('This session has 90 minutes left.');
  });

  test('rounds down to the half hour below past 90 minutes', () => {
    expect(describeTimeLeft(91)).toBe('This session has at least 1.5 hours left.');
    expect(describeTimeLeft(105)).toBe('This session has at least 1.5 hours left.');
    expect(describeTimeLeft(119)).toBe('This session has at least 1.5 hours left.');
    expect(describeTimeLeft(120)).toBe('This session has 2 hours left.');
    expect(describeTimeLeft(1440)).toBe('This session has 24 hours left.');
  });

  test('says the session is ending under a minute, never 0 minutes or 1 minute', () => {
    expect(describeTimeLeft(0.5)).toBe('This session is ending.');
    expect(describeTimeLeft(0)).toBe('This session is ending.');
    expect(describePastClaims({ minutes: 20, claims: 2, minutesLeft: 0 })).toBe(
      'Past claims took about 20 minutes (2 claims). This session is ending.',
    );
  });
});
