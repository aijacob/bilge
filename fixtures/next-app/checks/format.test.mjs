import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTitle } from '../lib/format.js';
import { messages } from '../lib/i18n.js';

test('formatTitle collapses whitespace', () => {
  assert.equal(formatTitle('  a   b '), 'a b');
});

test('messages load by locale', async () => {
  assert.equal((await messages('de')).welcome.trim(), 'Willkommen');
});
