const YEAR = 365 * 24 * 60 * 60 * 1000;
const UNITS: [number, string][] = [
  [YEAR, 'year'],
  [30 * 24 * 60 * 60 * 1000, 'month'],
  [24 * 60 * 60 * 1000, 'day'],
  [60 * 60 * 1000, 'hour'],
  [60 * 1000, 'minute'],
];

/** How long ago, like `3 hours`, from the time the page was read, so the server and the page agree. */
export function span(then: string, now: number): string {
  const elapsed = Math.max(0, now - Date.parse(then));
  for (const [size, unit] of UNITS) {
    const n = Math.floor(elapsed / size);
    if (n >= 1) return `${String(n)} ${unit}${n === 1 ? '' : 's'}`;
  }
  return 'under a minute';
}
