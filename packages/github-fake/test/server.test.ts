import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, test } from 'vitest';
import type { RecordedCall } from '../src/index.ts';
import { LOCAL_SERVICE_TOKEN } from '../src/local.ts';
import { startGitHubFakeServer, type RunningFake } from '../src/server.ts';

const run = promisify(execFile);
const seedScript = join(import.meta.dirname, '../src/seed.ts');

const running: RunningFake[] = [];
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.close()));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function start(statePath?: string): Promise<RunningFake> {
  const server = await startGitHubFakeServer({ port: 0, statePath });
  running.push(server);
  return server;
}

function tempState(): string {
  const dir = mkdtempSync(join(tmpdir(), 'github-fake-'));
  dirs.push(dir);
  return join(dir, 'state.json');
}

async function createLabel(server: RunningFake, name: string) {
  return fetch(`${server.apiUrl}/repos/meanwhileso/goodfirsttoken/labels`, {
    method: 'POST',
    headers: { authorization: `Bearer ${server.fake.tokenFor('octo-maintainer')}`, 'user-agent': 'test' },
    body: JSON.stringify({ name, color: '000000' }),
  });
}

async function labelNames(server: RunningFake): Promise<string[]> {
  const response = await fetch(`${server.apiUrl}/repos/meanwhileso/goodfirsttoken/labels`, {
    headers: { 'user-agent': 'test' },
  });
  return ((await response.json()) as { name: string }[]).map((l) => l.name);
}

test('the local server answers GitHub calls and lists each one with whose token made it', async () => {
  const server = await start();
  const token = server.fake.tokenFor('ines');

  const me = await fetch(`${server.apiUrl}/user`, { headers: { authorization: `Bearer ${token}` } });
  const calls = (await (await fetch(`${server.webUrl}/_fake/calls`)).json()) as RecordedCall[];

  expect(me.status).toBe(200);
  expect(await me.json()).toMatchObject({ login: 'ines', html_url: `${server.webUrl}/ines` });
  expect(calls).toEqual([expect.objectContaining({ operation: 'GET /user', token, login: 'ines', status: 200 })]);
});

test('local state survives a restart, and pnpm seed resets it to the sample data', async () => {
  const statePath = tempState();
  const first = await start(statePath);
  expect((await createLabel(first, 'kept')).status).toBe(201);
  await first.close();
  running.splice(running.indexOf(first), 1);

  const second = await start(statePath);
  const afterRestart = await labelNames(second);
  await run(process.execPath, [seedScript, '--state', statePath, '--url', second.webUrl]);
  const afterSeed = await labelNames(second);

  expect(afterRestart).toContain('kept');
  expect(afterSeed).not.toContain('kept');
});

test('registration fixtures survive a reused server without resetting unrelated repos', async () => {
  const server = await start();
  const url = `${server.webUrl}/_fake/registration`;
  const repo = 'sample-owner/tiny-lib';
  server.fake.createRepo(repo);
  server.fake.commitFiles(repo, { 'kept.md': 'Local work' }, 'sample-owner');
  const kept = structuredClone(server.fake.state.repos[repo]);
  const prepare = async () => {
    const response = await fetch(url, { method: 'POST' });
    expect(response.status).toBe(200);
    return (await response.json() as { prefix: string }).prefix;
  };

  const first = await prepare();
  const second = await prepare();
  expect(first).not.toBe(second);
  expect((await fetch(`${server.apiUrl}/repos/${first}expired`)).status).toBe(401);
  expect((await fetch(`${server.apiUrl}/repos/${second}tiny-lib`)).status).toBe(200);
  const ledger = server.fake.state.repos['sample-owner/sample-ledger']?.id;
  await fetch(url, { method: 'DELETE', body: first });
  expect((await fetch(`${server.apiUrl}/repos/${first}tiny-lib`)).status).toBe(404);
  expect((await fetch(`${server.apiUrl}/repos/${second}tiny-lib`)).status).toBe(200);
  expect(server.fake.state.repos[repo]).toEqual(kept);
  // The site keeps a repo's ID, so a later run needs the same repo.
  expect(ledger).toBeDefined();
  expect(server.fake.state.repos['sample-owner/sample-ledger']?.id).toBe(ledger);

  await fetch(`${server.webUrl}/_fake/reset`, { method: 'POST' });
  const afterReset = await prepare();
  expect((await fetch(`${server.apiUrl}/repos/${afterReset}no-pulls`)).status).toBe(200);
});

test('the stand-in service token works only while a run of the registration fixtures is on', async () => {
  const server = await start();
  const url = `${server.webUrl}/_fake/registration`;
  const status = async () =>
    (await fetch(`${server.apiUrl}/user`, { headers: { authorization: `Bearer ${LOCAL_SERVICE_TOKEN}` } })).status;
  const prepare = async () => ((await (await fetch(url, { method: 'POST' })).json()) as { prefix: string }).prefix;
  expect(await status()).toBe(401);
  const first = await prepare();
  const second = await prepare();
  await fetch(url, { method: 'DELETE', body: first });
  expect(await status()).toBe(200);
  await fetch(url, { method: 'DELETE', body: second });
  expect(await status()).toBe(401);
});

test('pnpm seed with no fake running removes the saved state, so the next start is sample data', async () => {
  const statePath = tempState();
  const first = await start(statePath);
  await createLabel(first, 'gone');
  const { webUrl } = first;
  await first.close();
  running.splice(running.indexOf(first), 1);

  await run(process.execPath, [seedScript, '--state', statePath, '--url', webUrl]);
  const next = await start(statePath);

  expect(await labelNames(next)).not.toContain('gone');
});

test("the local server sends a renamed repo's redirect back to the client, which follows it itself", async () => {
  const server = await start();
  server.fake.renameRepo('sample-owner/sample-app', 'sample-owner/sample-app-2');

  const manual = await fetch(`${server.apiUrl}/repos/sample-owner/sample-app`, {
    headers: { 'user-agent': 'test' },
    redirect: 'manual',
  });
  const followed = await fetch(`${server.apiUrl}/repos/sample-owner/sample-app`, { headers: { 'user-agent': 'test' } });

  expect(manual.status).toBe(301);
  expect(manual.headers.get('location')).toMatch(/\/repositories\/[0-9]+$/);
  expect(followed.status).toBe(200);
  expect(await followed.json()).toMatchObject({ full_name: 'sample-owner/sample-app-2' });
});

test('the local server sends the OAuth page back to the app with its redirect, for the browser to follow', async () => {
  const server = await start();
  const app = Object.values(server.fake.state.oauthApps)[0];
  if (!app) throw new Error('the sample data has no OAuth app');
  const form = new URLSearchParams({ client_id: app.clientId, redirect_uri: app.callbackUrl, state: 'x', login: 'priya' });

  const response = await fetch(`${server.webUrl}/login/oauth/authorize`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'test' },
    body: form,
    redirect: 'manual',
  });

  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toMatch(new RegExp(`^${app.callbackUrl}\\?`));
});

test('the local server gives a sample person a token of their own, from no OAuth app, as their own tools hold', async () => {
  const server = await start();
  const owner = server.fake.state.accounts['sample-owner'];
  if (!owner) throw new Error('no sample-owner');
  // An organization that approved no OAuth app still takes the person's own token.
  owner.oauthAppRestrictions = { approved: [] };

  const given = await fetch(`${server.webUrl}/_fake/token`, { method: 'POST', body: JSON.stringify({ login: 'priya' }) });
  const { token } = (await given.json()) as { token: string };
  const fork = await fetch(`${server.apiUrl}/repos/sample-owner/sample-app/forks`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'user-agent': 'test' },
    body: '{}',
  });
  const unnamed = await fetch(`${server.webUrl}/_fake/token`, { method: 'POST', body: '{}' });

  expect(given.status).toBe(200);
  expect(server.fake.state.tokens[token]).toMatchObject({ login: 'priya', clientId: null });
  expect(fork.status).toBe(202);
  expect(unnamed.status).toBe(400);
});
