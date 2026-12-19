import {
  DEFAULT_CLAIMS_PER_ISSUE,
  DEFAULT_OPEN_PRS_PER_DONOR,
  DEFAULT_PR_MODE,
  DEFAULT_WHO_CAN_CLAIM,
  MAX_AGENT_NOTES,
  MAX_CLAIMS_PER_ISSUE,
  MAX_OPEN_PRS_PER_DONOR,
  MAX_PR_BODY_DISCLOSURE,
  MIN_CLAIMS_PER_ISSUE,
  MIN_OPEN_PRS_PER_DONOR,
  defaultDisclosure,
  type FieldProblem,
  type SettingKey,
} from '@goodfirsttoken/core';
import type { ReactNode } from 'react';
import { Marker } from '../components/Marker';
import { SplitBadge } from '../components/SplitBadge';
import type { Proposal } from '../projects/proposal';
import type { SettingsFields } from './settings';

interface SettingsFormProps {
  action: string;
  fields: SettingsFields;
  reasons?: Proposal['reasons'];
  problems?: FieldProblem[];
  children: ReactNode;
}

/** Registration and settings have the same fields. The page supplies the action and submit button. */
export function SettingsForm({ action, fields, reasons = [], problems = [], children }: SettingsFormProps) {
  const errors = new Map<string, string>();
  for (const problem of problems) {
    // A label's index belongs to its list. The two disclosure inputs have their own errors.
    const key = problem.field.replace(/^settings\./, '').replace(/\[\d+\]$/, '');
    errors.set(key, [errors.get(key), problem.message].filter(Boolean).join(' '));
  }
  function invalid(key: string) {
    if (!errors.has(key)) return {};
    return { 'aria-invalid': true, 'aria-describedby': `${key}-error` } as const;
  }
  function error(key: string) {
    return errors.has(key) && <p className="settings-error small" role="alert" id={`${key}-error`}>{errors.get(key)}</p>;
  }
  function row(key: SettingKey, label: string, controls: ReactNode, badge?: ReactNode) {
    const reason = reasons.find((item) => item.setting === key);
    const grouped = key === 'tags' || key === 'prMode' || key === 'whoCanClaim' || key === 'disclosure';
    return (
      <div className="maintainers-rule">
        {grouped
          ? <span className="maintainers-rule__name" id={key}>{label}</span>
          : <label className="maintainers-rule__name" htmlFor={key}>{label}</label>}
        <div className="settings-controls" role={grouped ? 'group' : undefined} aria-labelledby={grouped ? key : undefined}>
          {controls}
          {error(key)}
          {reason && <p className="small muted">{reason.reason}.</p>}
        </div>
        {badge}
      </div>
    );
  }
  function radios(key: 'prMode' | 'whoCanClaim', options: string[]) {
    return (
      <div className="cluster">
        {options.map((option) => (
          <label key={option}>
            <input type="radio" name={key} value={option} defaultChecked={fields[key] === option} {...invalid(key)} />
            {option}
          </label>
        ))}
      </div>
    );
  }
  function count(key: 'claimsPerIssue' | 'openPrsPerDonor', min: number, max: number) {
    return (
      <div className="cluster">
        <input className="account-input" type="number" id={key} name={key} defaultValue={fields[key]} min={min} max={max} required {...invalid(key)} />
        <span className="small muted">{min} to {max}</span>
      </div>
    );
  }

  return (
    <form className="settings-form" method="post" action={action} noValidate>
      <section>
        <Marker as="h2">which issues</Marker>
        {row('tags', 'Tags', <>
          <div className="cluster">
            {fields.choices.map((tag) => (
              <label key={tag}>
                <input type="hidden" name="choice" value={tag} />
                <input type="checkbox" name="tags" value={tag} defaultChecked={fields.tags.includes(tag)} {...invalid('tags')} />
                {tag}
              </label>
            ))}
            <label className="settings-other">Other tags
              <input className="account-input" name="otherTags" placeholder="comma-separated" defaultValue={fields.otherTags} {...invalid('tags')} />
            </label>
          </div>
          <p className="small muted">
            If you choose goodfirsttoken and the label is missing, Good First Token adds it using your GitHub account.
          </p>
        </>, <SplitBadge rule="tags" value="required" strict />)}
        {row('excludedTags', 'Excluded tags',
          <input className="account-input" id="excludedTags" name="excludedTags" placeholder="comma-separated" defaultValue={fields.excludedTags} {...invalid('excludedTags')} />,
        )}
        {row('issueRepo', 'Issue repo',
          <input className="account-input account-input--mono" id="issueRepo" name="issueRepo" placeholder="same as the code repo" defaultValue={fields.issueRepo} {...invalid('issueRepo')} />,
        )}
      </section>

      <section>
        <Marker as="h2">pull requests</Marker>
        {row('prMode', 'PR mode', radios('prMode', ['reviewed', 'automatic']),
          <SplitBadge rule="default" value={DEFAULT_PR_MODE} strict={DEFAULT_PR_MODE === 'reviewed'} />,
        )}
        {row('disclosure', 'Disclosure',
          <div className="settings-disclosure">
            <div>
              <label htmlFor="trailer">Commit trailer</label>
              <input className="account-input account-input--mono" id="trailer" name="trailer" defaultValue={fields.trailer} {...invalid('disclosure')} {...invalid('disclosure.trailer')} />
              {error('disclosure.trailer')}
            </div>
            <div>
              <label htmlFor="prBody">PR body</label>
              <textarea className="account-textarea" id="prBody" name="prBody" rows={2} maxLength={MAX_PR_BODY_DISCLOSURE} defaultValue={fields.prBody} {...invalid('disclosure')} {...invalid('disclosure.prBody')} />
              {error('disclosure.prBody')}
            </div>
          </div>,
          <div className="settings-defaults">
            {defaultDisclosure.trailer && <SplitBadge rule="default" value={defaultDisclosure.trailer} />}
            {defaultDisclosure.prBody && <SplitBadge rule="disclose" value="in the PR body" />}
          </div>,
        )}
        {row('personWrittenDescription', 'Person-written PR description',
          <input type="checkbox" id="personWrittenDescription" name="personWrittenDescription" defaultChecked={fields.personWrittenDescription} {...invalid('personWrittenDescription')} />,
        )}
        {row('claUrl', 'CLA',
          <input className="account-input" type="url" id="claUrl" name="claUrl" placeholder="https://" defaultValue={fields.claUrl} {...invalid('claUrl')} />,
          <SplitBadge rule="default" value="none" />,
        )}
      </section>

      <section>
        <Marker as="h2">who and how many</Marker>
        {row('whoCanClaim', 'Who can claim', radios('whoCanClaim', ['anyone', 'vouched']),
          <SplitBadge rule="default" value={DEFAULT_WHO_CAN_CLAIM} strict={DEFAULT_WHO_CAN_CLAIM === 'vouched'} />,
        )}
        {row('claimsPerIssue', 'Claims per issue', count('claimsPerIssue', MIN_CLAIMS_PER_ISSUE, MAX_CLAIMS_PER_ISSUE),
          <SplitBadge rule="default" value={String(DEFAULT_CLAIMS_PER_ISSUE)} />,
        )}
        {row('openPrsPerDonor', 'Open PRs per donor', count('openPrsPerDonor', MIN_OPEN_PRS_PER_DONOR, MAX_OPEN_PRS_PER_DONOR),
          <SplitBadge rule="default" value={String(DEFAULT_OPEN_PRS_PER_DONOR)} />,
        )}
      </section>

      <section className="settings-controls">
        <Marker as="h2">notes for agents</Marker>
        <textarea className="account-textarea" name="agentNotes" aria-label="Notes for agents" defaultValue={fields.agentNotes} maxLength={MAX_AGENT_NOTES} {...invalid('agentNotes')} />
        {error('agentNotes')}
        <p className="small muted">Up to {MAX_AGENT_NOTES.toLocaleString('en-US')} characters.</p>
      </section>
      {children}
    </form>
  );
}
