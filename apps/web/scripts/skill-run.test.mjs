import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { openInTab } from './skill-run.ts';

const TEST_LIMIT_MS = 2_000;
const TEST_DEADLINE_MS = 200;
const TRICKLE_INTERVAL_MS = 20;
const STATE = 'state-value-that-must-stay-out-of-errors';

function withLimit(promise, ms) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`still waiting after ${String(ms)} ms`)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

function startServer(respond) {
  const server = createServer(respond);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

/** The page URL, with a sign-in state in its query string like the real one. */
function pageUrl(server) {
  const { port } = server.address();
  return new URL(`http://127.0.0.1:${String(port)}/approve?state=${STATE}`);
}

/** The error names the page by origin and path, and keeps the query string out. */
function assertNamesPageOnly(error, url) {
  assert.ok(error instanceof Error);
  assert.match(error.message, /did not answer/);
  assert.ok(error.message.includes(`${url.origin}${url.pathname}`), error.message);
  assert.ok(!error.message.includes(STATE), error.message);
  return true;
}

test('openInTab gives up when the server never answers, and closes the connection', async () => {
  let closed;
  const connectionClosed = new Promise((resolve) => {
    closed = resolve;
  });
  const server = await startServer((request) => {
    request.socket.once('close', closed);
  });
  try {
    const url = pageUrl(server);
    await assert.rejects(
      withLimit(openInTab(url, {}, TEST_DEADLINE_MS), TEST_LIMIT_MS),
      (error) => assertNamesPageOnly(error, url),
    );
    // Without the client closing it, the connection stays open until the cleanup below.
    await withLimit(connectionClosed, TEST_LIMIT_MS);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('openInTab gives up when the server stops halfway through the page', async () => {
  const server = await startServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.write('<html><input type="hidden" name="handle" value="x"');
  });
  try {
    const url = pageUrl(server);
    await assert.rejects(
      withLimit(openInTab(url, {}, TEST_DEADLINE_MS), TEST_LIMIT_MS),
      (error) => assertNamesPageOnly(error, url),
    );
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('openInTab gives up when the server keeps sending small chunks', async () => {
  let trickle;
  const server = await startServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    trickle = setInterval(() => response.write('x'), TRICKLE_INTERVAL_MS);
    response.on('close', () => clearInterval(trickle));
  });
  try {
    const url = pageUrl(server);
    // Every chunk arrives well inside the deadline, so only a deadline over the whole answer fires.
    await assert.rejects(
      withLimit(openInTab(url, {}, TEST_DEADLINE_MS), TEST_LIMIT_MS),
      (error) => assertNamesPageOnly(error, url),
    );
  } finally {
    clearInterval(trickle);
    server.closeAllConnections();
    server.close();
  }
});
