import test from 'node:test';
import assert from 'node:assert/strict';
import { shout } from 'tiny-dev';
import { greet, loadPlugin } from '../src/index.js';
import { withPrefix } from '../src/format.js';

test('greet pads the trimmed name', () => {
  assert.equal(greet('  Ann '), '[Ann]');
  assert.equal(shout(withPrefix('Ann')), 'HELLO ANN');
});

test('plugins load by name', async () => {
  const en = await loadPlugin('en');
  assert.equal(en('you'), 'hello you');
});
