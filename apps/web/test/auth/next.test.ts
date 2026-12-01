import { expect, test } from 'vitest';
import { checkNext, comeBackLine, nextFor, signInPath } from '../../src/auth/next';

test.each([
  '/request?repo=acme/widgets',
  '/maintainers/add?repo=acme/widgets',
  '/acme/widgets/settings',
  '/request?repo=a-1/my.repo_2',
  `/request?repo=${'a'.repeat(39)}/${'b'.repeat(100)}`,
  '/a/b./settings',
  '/a/.b/settings',
])('sign-in comes back to %s', (next) => {
  expect(checkNext(next)).toBe(next);
});

test.each([
  ['a path under settings', '/a/b/settings/x'],
  ['settings with a query', '/a/b/settings?x=1'],
  ['a protocol-relative address', '//evil.example'],
  ['another site', 'https://evil.example/request?repo=a/b'],
  ['a backslash host', '/\\evil.example'],
  ['an extra query field', '/request?repo=a/b&x=1'],
  ['an encoded slash', '/request?repo=a%2Fb'],
  ['a repo of dots', '/request?repo=../b'],
  ['a repo named ..', '/a/../settings'],
  ['a repo named .', '/maintainers/add?repo=a/.'],
  ['another page of ours', '/me?next=/admin'],
  ['/me itself', '/me'],
  ['an empty value', ''],
  ['a newline at the end', '/request?repo=a/b\n'],
  ['an owner starting with a dot', '/request?repo=.a/b'],
  ['an owner over 39 characters', `/request?repo=${'a'.repeat(40)}/b`],
  ['a repo over 100 characters', `/request?repo=a/${'b'.repeat(101)}`],
  ['a value over 200 characters', `/request?repo=a/${'b'.repeat(200)}`],
  ['an owner with an underscore', '/request?repo=a_b/c'],
])('sign-in lands on /me for %s', (_, next) => {
  expect(checkNext(next)).toBeNull();
});

test('a value that is not a string is refused', () => {
  expect(checkNext(undefined)).toBeNull();
  expect(checkNext(null)).toBeNull();
  expect(checkNext(['/request?repo=a/b'])).toBeNull();
});

test('a page builds next from the repo it checked, and the result passes the check', () => {
  expect(nextFor('request', 'acme/widgets')).toBe('/request?repo=acme/widgets');
  expect(nextFor('add', 'acme/widgets')).toBe('/maintainers/add?repo=acme/widgets');
  expect(nextFor('settings', 'acme/widgets')).toBe('/acme/widgets/settings');
  for (const page of ['request', 'add', 'settings'] as const) {
    expect(checkNext(nextFor(page, 'acme/widgets'))).not.toBeNull();
  }
});

test('the line under the button names what the person comes back to', () => {
  expect(comeBackLine('/request?repo=acme/widgets')).toBe("You'll come back to request acme/widgets.");
  expect(comeBackLine('/maintainers/add?repo=acme/widgets')).toBe("You'll come back to add acme/widgets.");
  expect(comeBackLine('/acme/widgets/settings')).toBe("You'll come back to manage acme/widgets.");
  expect(comeBackLine('//evil.example')).toBeNull();
});

test('the sign-in page keeps a valid next, and only that', () => {
  expect(signInPath(null)).toBe('/sign-in');
  expect(new URL(signInPath('/request?repo=a/b'), 'https://x.example').searchParams.get('next')).toBe('/request?repo=a/b');
});
