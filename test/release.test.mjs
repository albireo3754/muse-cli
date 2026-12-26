import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan } from '../scripts/release.mjs';

test('ordinary merges bump one patch and an already tagged commit is a no-op', () => {
  assert.equal(plan('v0.2.0', '0.2.0', ['Update docs', 'fix: crash']), '0.2.1');
  assert.equal(plan('v0.2.1', '0.2.1', []), null);
});
test('highest conventional change wins across a batch', () => {
  assert.equal(plan('v1.2.3', '1.2.3', ['fix: it', 'feat(cli): export']), '1.3.0');
  for (const message of ['feat!: rename', 'fix(api)!: remove', 'change\n\nBREAKING CHANGE: removed']) {
    assert.equal(plan('v1.2.3', '1.2.3', ['feat: add', message]), '2.0.0');
  }
});
test('retry uses the reserved version and refuses accidental manual drift', () => {
  assert.equal(plan('v0.2.0', '0.2.1', ['chore(release): v0.2.1', 'fix: bug']), '0.2.1');
  assert.throws(() => plan('v0.2.0', '9.0.0', ['fix: typo']));
});
test('a later merge never overwrites an in-flight release', () => {
  assert.equal(plan('v0.2.0', '0.2.1', ['fix: next', 'chore(release): v0.2.1']), '0.2.2');
});
