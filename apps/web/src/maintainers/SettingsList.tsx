import type { ProjectSettings, SettingKey } from '@goodfirsttoken/core';
import { SETTING_LABELS, settingValue } from '@goodfirsttoken/core/text';

/** A project's settings to read, with the names and values the project's page gives them. */
export function SettingsList({ settings }: { settings: ProjectSettings }) {
  return (
    <dl className="settings-list">
      {(Object.keys(SETTING_LABELS) as SettingKey[]).map((key) => (
        <div className="maintainers-rule" key={key}>
          <dt className="maintainers-rule__name">{SETTING_LABELS[key]}</dt>
          <dd className="maintainers-rule__text">
            {key === 'agentNotes' ? settings.agentNotes || 'none' : settingValue(settings, key)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
