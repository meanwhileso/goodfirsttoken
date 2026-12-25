import { createServerFn } from '@tanstack/react-start';
import { getRequest } from '@tanstack/react-start/server';
import { noticeParams, type NoticeParams } from '../auth/notice-params';
import { isProjectPath, type ProjectPath } from '../project/data';
import { registrationPage, type AddPage } from './page';
import { loadSettings, type SettingsPageResult } from './project-settings';

// The server function can only propose. Only the route's POST takes settings.
export const getRegistration = createServerFn({ method: 'GET' })
  .validator((repo: unknown) => typeof repo === 'string' ? repo : '')
  .handler(({ data }): Promise<AddPage> => registrationPage(getRequest(), data));

// Reads a project's settings page. Only the route's POST saves.
export const getSettings = createServerFn({ method: 'GET' })
  .validator((sent: unknown): ProjectPath & NoticeParams => ({
    ...(isProjectPath(sent) ? { owner: sent.owner, repo: sent.repo } : { owner: '', repo: '' }),
    ...noticeParams(sent),
  }))
  .handler(({ data }): Promise<SettingsPageResult> => loadSettings(getRequest(), data.owner, data.repo, data));
