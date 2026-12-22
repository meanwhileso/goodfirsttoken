import { createServerFn } from '@tanstack/react-start';
import { getRequest } from '@tanstack/react-start/server';
import { registrationPage, type AddPage } from './page';

// The server function can only propose. Only the route's POST takes settings.
export const getRegistration = createServerFn({ method: 'GET' })
  .validator((repo: unknown) => typeof repo === 'string' ? repo : '')
  .handler(({ data }): Promise<AddPage> => registrationPage(getRequest(), data));
