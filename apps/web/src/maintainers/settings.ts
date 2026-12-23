import {
  changedSettings,
  projectSettingsPatchSchema,
  settingKeys,
  validate,
  type ProjectSettings,
  type SettingKey,
} from '@goodfirsttoken/core';

/** A browser sends each line break in a form as CR LF, and an agent can save either. */
const lineBreaks = (text: string) => text.replace(/\r\n?/g, '\n');

// Keep the strings as typed, including a blank number and the spaces in
// comma-separated lists. Only the copy sent to the tool schema is parsed.
export function settingsFields(settings: ProjectSettings) {
  return {
    choices: settings.tags,
    tags: settings.tags,
    otherTags: '',
    excludedTags: settings.excludedTags.join(', '),
    issueRepo: settings.issueRepo ?? '',
    prMode: settings.prMode,
    trailer: settings.disclosure.trailer ?? '',
    prBody: lineBreaks(settings.disclosure.prBody ?? ''),
    personWrittenDescription: settings.personWrittenDescription,
    claUrl: settings.claUrl ?? '',
    whoCanClaim: settings.whoCanClaim,
    claimsPerIssue: String(settings.claimsPerIssue),
    openPrsPerDonor: String(settings.openPrsPerDonor),
    agentNotes: lineBreaks(settings.agentNotes),
  };
}

export type SettingsFields = Omit<ReturnType<typeof settingsFields>, 'prMode' | 'whoCanClaim'> & {
  prMode: string;
  whoCanClaim: string;
};

export function readFields(form: FormData): SettingsFields {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? lineBreaks(value) : '';
  };
  const labels = (name: string) => form.getAll(name).filter((tag): tag is string => typeof tag === 'string');
  const tags = labels('tags');
  return {
    // Browsers leave unchecked boxes out. Keep the choices for a retry.
    choices: [...new Set([...labels('choice'), ...tags])],
    tags,
    otherTags: text('otherTags'),
    excludedTags: text('excludedTags'),
    issueRepo: text('issueRepo'),
    prMode: text('prMode'),
    trailer: text('trailer'),
    prBody: text('prBody'),
    personWrittenDescription: form.has('personWrittenDescription'),
    claUrl: text('claUrl'),
    whoCanClaim: text('whoCanClaim'),
    claimsPerIssue: text('claimsPerIssue'),
    openPrsPerDonor: text('openPrsPerDonor'),
    agentNotes: text('agentNotes'),
  };
}

/**
 * The labels in a comma-separated list. GitHub allows a comma in a label's
 * name, so a `known` label that has one stays whole.
 */
function splitLabels(value: string, known: readonly string[]): string[] {
  if (value.trim() === '') return [];
  const parts = value.split(',');
  const whole = known.filter((label) => label.includes(',')).map((label) => ({ label, names: label.split(',') }));
  const labels: string[] = [];
  for (let at = 0; at < parts.length; ) {
    const match = whole.find(({ names }) => names.every((name, i) => parts[at + i]?.trim() === name.trim()));
    labels.push(match?.label ?? parts[at] ?? '');
    at += match?.names.length ?? 1;
  }
  return labels;
}

/** The fields as the tools take them. `known` is the excluded labels the form was filled with. */
export function settingsInput(fields: SettingsFields, known: readonly string[] = []): Record<SettingKey, unknown> {
  return {
    tags: [...fields.tags, ...splitLabels(fields.otherTags, [])],
    excludedTags: splitLabels(fields.excludedTags, known),
    issueRepo: fields.issueRepo || null,
    prMode: fields.prMode,
    disclosure: { trailer: fields.trailer || null, prBody: fields.prBody || null },
    personWrittenDescription: fields.personWrittenDescription,
    claUrl: fields.claUrl || null,
    whoCanClaim: fields.whoCanClaim,
    claimsPerIssue: Number(fields.claimsPerIssue),
    openPrsPerDonor: Number(fields.openPrsPerDonor),
    agentNotes: fields.agentNotes,
  };
}

/**
 * The settings the person changed from what the page loaded, as typed, for
 * update_project's schema to check. An edit that parses to the value the page
 * loaded, like a space after a comma, isn't a change, so it can't undo
 * someone else's.
 */
export function settingsPatch(loaded: ProjectSettings, fields: SettingsFields): Partial<Record<SettingKey, unknown>> {
  const before = settingsInput(settingsFields(loaded), loaded.excludedTags);
  const after = settingsInput(fields, loaded.excludedTags);
  const isChange = (key: SettingKey) => {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) return false;
    const parsed = validate(projectSettingsPatchSchema, { [key]: after[key] });
    return !parsed.ok || changedSettings(loaded, { ...loaded, ...parsed.value }).length > 0;
  };
  return Object.fromEntries(settingKeys.filter(isChange).map((key) => [key, after[key]]));
}

/**
 * The fields for a retry: what the person typed for the settings they
 * changed, and the project's settings now for the rest, so a problem that
 * someone else's save caused shows beside the value that caused it.
 */
export function retryFields(loaded: ProjectSettings, typed: SettingsFields, now: ProjectSettings): SettingsFields {
  const changed = settingsPatch(loaded, typed);
  const { choices, tags, otherTags, trailer, prBody, ...others } = typed;
  return {
    ...settingsFields(now),
    ...('tags' in changed && { choices, tags, otherTags }),
    ...('disclosure' in changed && { trailer, prBody }),
    ...Object.fromEntries(Object.entries(others).filter(([key]) => key in changed)),
  };
}
