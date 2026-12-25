import assert from 'node:assert/strict';
import { test } from 'node:test';
import { report } from './accessibility.mjs';

function page(url, impact) {
  const violation = {
    id: 'button-name',
    impact,
    help: 'Buttons must have discernible text',
    nodes: [{ target: ['#save'] }, { target: ['#cancel'] }],
  };
  return { url, violations: impact ? [violation] : [] };
}

test('minor and moderate violations appear in the report and pass', () => {
  const { failed, text } = report([page('/', 'minor'), page('/maintainers', 'moderate')]);
  assert.equal(failed, false);
  assert.match(text, /minor/);
  assert.match(text, /moderate/);
});

for (const impact of ['serious', 'critical']) {
  test(`a ${impact} violation fails the check and the report still covers the next page`, () => {
    const { failed, text } = report([page('/project', impact), page('/maintainers')]);
    assert.equal(failed, true);
    assert.match(text, /\/project/);
    assert.match(text, /button-name/);
    assert.match(text, /#save/);
    assert.match(text, /#cancel/);
    assert.match(text, /\/maintainers/);
  });
}
