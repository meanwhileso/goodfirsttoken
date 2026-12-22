import type { ProjectSettings } from '@goodfirsttoken/core';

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
    prBody: settings.disclosure.prBody ?? '',
    personWrittenDescription: settings.personWrittenDescription,
    claUrl: settings.claUrl ?? '',
    whoCanClaim: settings.whoCanClaim,
    claimsPerIssue: String(settings.claimsPerIssue),
    openPrsPerDonor: String(settings.openPrsPerDonor),
    agentNotes: settings.agentNotes,
  };
}

export type SettingsFields = Omit<ReturnType<typeof settingsFields>, 'prMode' | 'whoCanClaim'> & {
  prMode: string;
  whoCanClaim: string;
};

export function readFields(form: FormData): SettingsFields {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value.replaceAll('\r\n', '\n') : '';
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

export function settingsInput(fields: SettingsFields) {
  const labels = (value: string) => value.trim() === '' ? [] : value.split(',');
  return {
    tags: [...fields.tags, ...labels(fields.otherTags)],
    excludedTags: labels(fields.excludedTags),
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
