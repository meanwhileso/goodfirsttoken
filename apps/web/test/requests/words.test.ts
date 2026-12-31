import { describe, expect, test } from 'vitest';
import { pushedAgo, repoFacts } from '../../src/requests/words';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 6, 1);

describe('pushedAgo', () => {
  test('a repo pushed 720 to 729 days ago stays in months instead of saying 1 years ago', () => {
    expect(pushedAgo(NOW, NOW - 719 * DAY)).toBe('pushed 23 months ago');
    expect(pushedAgo(NOW, NOW - 720 * DAY)).toBe('pushed 24 months ago');
    expect(pushedAgo(NOW, NOW - 729 * DAY)).toBe('pushed 24 months ago');
    expect(pushedAgo(NOW, NOW - 730 * DAY)).toBe('pushed 2 years ago');
  });

  test('today, single day, days, months, future timestamps, and missing push date stay unchanged', () => {
    expect(pushedAgo(NOW, NOW + DAY)).toBe('pushed today');
    expect(pushedAgo(NOW, NOW)).toBe('pushed today');
    expect(pushedAgo(NOW, NOW - DAY)).toBe('pushed 1 day ago');
    expect(pushedAgo(NOW, NOW - 59 * DAY)).toBe('pushed 59 days ago');
    expect(pushedAgo(NOW, NOW - 60 * DAY)).toBe('pushed 2 months ago');
    expect(repoFacts(NOW, 312, null)).toBe('★ 312');
    expect(repoFacts(NOW, 312, NOW - 2 * DAY)).toBe('★ 312 · pushed 2 days ago');
  });
});
