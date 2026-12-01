import { createServerFn } from '@tanstack/react-start';
import { appendResponseHeader, getRequest, setResponseHeader } from '@tanstack/react-start/server';
import { noticeParams } from '../auth/notice-params';
import { loadRequestPage, type RequestPage, type RequestSearch } from './page';

export type { RequestPage, RequestSearch, RequestView } from './page';

/** The repo as typed and the notice a form left, from a /request address, leaving out anything else. */
export function requestSearch(search: unknown): RequestSearch {
  const repo = typeof search === 'object' && search !== null ? (search as Record<string, unknown>).repo : undefined;
  return { ...(typeof repo === 'string' ? { repo } : {}), ...noticeParams(search) };
}

// Runs on the server when /request loads. It answers on its own URL under
// /_serverFn/ too, which anyone can call, so loadRequestPage reads the
// session itself: for someone signed out it reads nothing from GitHub, and
// for anyone it records nothing. Any cookie Better Auth set while it checked
// the session goes back with the response.
export const getRequestPage = createServerFn({ method: 'GET' })
  .validator((search: unknown): RequestSearch => requestSearch(search))
  .handler(async ({ data }): Promise<RequestPage> => {
    const { page, setCookies } = await loadRequestPage(getRequest(), data);
    for (const cookie of setCookies) appendResponseHeader('set-cookie', cookie);
    // The page holds what the signed-in person's token read, so no browser or cache keeps it.
    setResponseHeader('cache-control', 'no-store');
    return page;
  });
