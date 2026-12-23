import type { ProjectSettings, SettingKey } from '../projects';

// Helpers for the plain-text side of tool results. The views MCP Apps hosts
// show use them too, as @goodfirsttoken/core/text, so this file imports
// nothing that runs: a view's script holds it without zod.

/** A time as `2026-09-26 13:02 UTC`. */
export function when(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/** `1 issue`, `3 issues`. */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** Minutes the way a person says them: to the nearest 5, and in hours past 90. */
export function describeMinutes(minutes: number): string {
  if (minutes > 90) {
    const hours = Math.round(minutes / 30) / 2;
    return plural(hours, 'hour');
  }
  const rounded = Math.round(minutes / 5) * 5;
  return plural(rounded === 0 ? Math.max(1, minutes) : rounded, 'minute');
}

/**
 * The time a session has left, never more than it has: the exact minutes
 * under 5, down to the 5 below up to 90, and down to the half hour below
 * past 90, said as "at least" when rounding took some off. Under a minute,
 * the session is ending.
 */
export function describeTimeLeft(minutesLeft: number): string {
  const whole = Math.floor(minutesLeft);
  if (whole < 1) return 'This session is ending.';
  const shown = whole > 90 ? Math.floor(whole / 30) * 30 : whole < 5 ? whole : Math.floor(whole / 5) * 5;
  const amount = whole > 90 ? plural(shown / 60, 'hour') : plural(shown, 'minute');
  return `This session has ${shown < whole ? 'at least ' : ''}${amount} left.`;
}

export function describePastClaims(past: { minutes: number; claims: number; minutesLeft: number }): string {
  return `Past claims took about ${describeMinutes(past.minutes)} (${plural(past.claims, 'claim')}). ${describeTimeLeft(past.minutesLeft)}`;
}

/** What a follow-up is, by the fields the tools give, which the tools and the review queue view both say. */
export interface FollowUpShape {
  kind: 'review' | 'line' | 'conversation' | 'checks' | 'conflict';
  reviewer: string | null;
  authorKind: 'maintainer' | 'bot' | null;
  path: string | null;
}

/** Who a follow-up comes from: `@login` for a maintainer, `@login[bot]` for a bot, as GitHub shows it, or GitHub for checks and a conflict. */
export function followUpSource(followUp: Pick<FollowUpShape, 'reviewer' | 'authorKind'>): string {
  if (followUp.reviewer === null || followUp.authorKind === null) return 'GitHub';
  return followUp.authorKind === 'bot' ? `@${followUp.reviewer}[bot]` : `@${followUp.reviewer}`;
}

/** A follow-up's kind, who it comes from, and where, like `line: @octocat commented on the file "src/a.ts"`. */
export function followUpWhat(followUp: FollowUpShape): string {
  const from = followUpSource(followUp);
  switch (followUp.kind) {
    case 'review':
      return `review: ${from} reviewed the PR`;
    case 'line':
      // A path is repo text, so it shows as a quoted string.
      return `line: ${from} commented on the file ${JSON.stringify(followUp.path ?? '')}`;
    case 'conversation':
      return `conversation: ${from} commented on the PR`;
    case 'checks':
      return `checks: ${from} shows checks failed on the PR's head`;
    case 'conflict':
      return `conflict: ${from} shows the PR conflicts with its base branch`;
  }
}

/** What the PR job read of a PR it read in part, naming only what it read in part. */
export function readInPartText(item: {
  reviews: number;
  reviewsRead: number;
  commentsLeftOut: number;
  conversation: number;
  conversationRead: number;
}): string {
  const read = [
    (item.reviews > item.reviewsRead || item.commentsLeftOut > 0) &&
      `${String(item.reviewsRead)} of the PR's ${plural(item.reviews, 'review')}${
        item.commentsLeftOut > 0 ? ` and left out ${plural(item.commentsLeftOut, 'comment')} on lines` : ''
      }`,
    item.conversation > item.conversationRead &&
      `${String(item.conversationRead)} of the PR's ${plural(item.conversation, 'conversation comment')}`,
  ].filter((part) => typeof part === 'string');
  return read.map((part, i) => `${i === 0 ? 'Good First Token read' : 'It read'} ${part}.`).join(' ');
}

export function listOrNone(items: readonly string[]): string {
  return items.length > 0 ? items.join(', ') : 'none';
}

/** Indents every line of `text`. */
export function indent(text: string, spaces: number): string {
  const pad = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => (line ? pad + line : line))
    .join('\n');
}

/** Joins the parts that are present, one per line. */
export function lines(...parts: (string | false | null | undefined)[]): string {
  return parts.filter((part): part is string => typeof part === 'string').join('\n');
}

/** A numbered list, with each item's first line after its number. */
export function numbered<T>(items: readonly T[], render: (item: T) => string): string {
  const width = String(items.length).length;
  return items
    .map((item, i) => {
      const [first = '', ...rest] = render(item).split('\n');
      const number = String(i + 1).padStart(width);
      return lines(`${number}  ${first}`, rest.length > 0 && indent(rest.join('\n'), width + 2));
    })
    .join('\n');
}

/** Each setting's name, in the order the settings are shown. */
export const SETTING_LABELS: Record<SettingKey, string> = {
  tags: 'Tags',
  excludedTags: 'Excluded tags',
  issueRepo: 'Issue repo',
  prMode: 'PR mode',
  whoCanClaim: 'Who can claim',
  disclosure: 'Disclosure',
  personWrittenDescription: 'Person-written PR description',
  claUrl: 'CLA',
  agentNotes: 'Notes for agents',
  claimsPerIssue: 'Claims per issue',
  openPrsPerDonor: 'Open PRs per donor',
};

export function describeDisclosure(settings: ProjectSettings): string {
  const { trailer, prBody } = settings.disclosure;
  const inBody = prBody === null ? null : `this in the PR body: "${prBody}"`;
  if (trailer !== null && inBody !== null) return `${trailer} trailer on each commit, and ${inBody}`;
  if (trailer !== null) return `${trailer} trailer on each commit`;
  return inBody ?? '';
}

/** A setting's value in words. The notes for agents only say whether there are any. */
export function settingValue(settings: ProjectSettings, key: SettingKey, quoteLabels = false): string {
  const labels = (names: readonly string[]) => listOrNone(quoteLabels ? names.map((name) => JSON.stringify(name)) : names);
  switch (key) {
    case 'tags':
      return labels(settings.tags);
    case 'excludedTags':
      return labels(settings.excludedTags);
    case 'issueRepo':
      return settings.issueRepo ?? 'same as the code repo';
    case 'prMode':
      return settings.prMode;
    case 'whoCanClaim':
      return settings.whoCanClaim === 'vouched' ? 'vouched donors only' : 'anyone';
    case 'disclosure':
      return describeDisclosure(settings);
    case 'personWrittenDescription':
      return settings.personWrittenDescription ? 'yes' : 'no';
    case 'claUrl':
      return settings.claUrl ?? 'none';
    case 'agentNotes':
      return settings.agentNotes ? 'below' : 'none';
    case 'claimsPerIssue':
      return String(settings.claimsPerIssue);
    case 'openPrsPerDonor':
      return String(settings.openPrsPerDonor);
  }
}

/**
 * Every setting on its own line, with the reason for any the server proposed.
 * With `quoteLabels`, each label name is in quotes, as for labels a repo
 * named and no person chose.
 */
export function renderSettings(
  settings: ProjectSettings,
  reasons: readonly { setting: SettingKey; reason: string }[] = [],
  { quoteLabels = false }: { quoteLabels?: boolean } = {},
): string {
  const width = Math.max(...Object.values(SETTING_LABELS).map((label) => label.length)) + 2;
  const rows = (Object.keys(SETTING_LABELS) as SettingKey[]).map((key) => {
    const reason = reasons.find((r) => r.setting === key)?.reason;
    const value = settingValue(settings, key, quoteLabels);
    return SETTING_LABELS[key].padEnd(width) + (reason ? `${value} (${reason})` : value);
  });
  return lines(
    ...rows,
    settings.agentNotes !== '' && `Notes for agents, word for word:\n${indent(settings.agentNotes, 2)}`,
  );
}
