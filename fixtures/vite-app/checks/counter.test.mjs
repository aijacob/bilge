import test from 'node:test';
import assert from 'node:assert/strict';
import { nextCount } from '../src/counter.js';

test('nextCount adds one', () => {
  assert.equal(nextCount(1), 2);
});
