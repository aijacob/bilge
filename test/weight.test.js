import test from 'node:test';
import assert from 'node:assert/strict';
import { lockfileVersions, duplicates, heavyPackages, largeImages, installSize } from '../src/weight.js';
import { listFiles } from '../src/util/fs.js';
import { makeProject } from './helpers.js';

const dup = (/** @type {string} */ name, /** @type {Record<string,string>} */ files) =>
  duplicates(lockfileVersions(makeProject(files, { commit: false }), name));

test('npm lockfile v3 duplicates', () => {
  const lock = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'x' },
      'node_modules/debug': { version: '4.3.4' },
      'node_modules/a/node_modules/debug': { version: '2.6.9' },
      'node_modules/ms': { version: '2.1.2' },
      'node_modules/linked': { link: true },
    },
  };
  assert.deepEqual(dup('package-lock.json', { 'package-lock.json': JSON.stringify(lock) }), [{ name: 'debug', versions: ['2.6.9', '4.3.4'] }]);
});

test('npm lockfile v1 duplicates', () => {
  const lock = { lockfileVersion: 1, dependencies: { debug: { version: '4.3.4', dependencies: {} }, a: { version: '1.0.0', dependencies: { debug: { version: '2.6.9' } } } } };
  assert.deepEqual(dup('package-lock.json', { 'package-lock.json': JSON.stringify(lock) }), [{ name: 'debug', versions: ['2.6.9', '4.3.4'] }]);
});

test('pnpm lockfile duplicates (v6 and v9 keys)', () => {
  const v9 = "lockfileVersion: '9.0'\n\npackages:\n\n  debug@2.6.9:\n    resolution: {integrity: x}\n\n  debug@4.3.4(supports-color@8.1.1):\n    resolution: {integrity: y}\n\n  '@babel/core@7.24.0':\n    resolution: {integrity: z}\n";
  assert.deepEqual(dup('pnpm-lock.yaml', { 'pnpm-lock.yaml': v9 }), [{ name: 'debug', versions: ['2.6.9', '4.3.4'] }]);
  const v6 = "lockfileVersion: '6.0'\n\npackages:\n\n  /debug@2.6.9:\n    resolution: {integrity: x}\n\n  /debug@4.3.4:\n    resolution: {integrity: y}\n";
  assert.deepEqual(dup('pnpm-lock.yaml', { 'pnpm-lock.yaml': v6 }), [{ name: 'debug', versions: ['2.6.9', '4.3.4'] }]);
});

test('yarn classic and berry duplicates', () => {
  const classic = '# yarn lockfile v1\n\ndebug@^2.6.9:\n  version "2.6.9"\n\ndebug@^4.1.0, debug@^4.3.4:\n  version "4.3.4"\n\n"@scope/x@^1.0.0":\n  version "1.0.0"\n';
  assert.deepEqual(dup('yarn.lock', { 'yarn.lock': classic }), [{ name: 'debug', versions: ['2.6.9', '4.3.4'] }]);
  const berry = '__metadata:\n  version: 8\n\n"debug@npm:^2.6.9":\n  version: 2.6.9\n\n"debug@npm:^4.3.4":\n  version: 4.3.4\n';
  assert.deepEqual(dup('yarn.lock', { 'yarn.lock': berry }), [{ name: 'debug', versions: ['2.6.9', '4.3.4'] }]);
});

test('bun.lock duplicates', () => {
  const bun = '{\n  "lockfileVersion": 1,\n  "packages": {\n    "debug": ["debug@4.3.4", "", {}, "sha512-x"],\n    "a/debug": ["debug@2.6.9", "", {}, "sha512-y"],\n  }\n}\n';
  assert.deepEqual(dup('bun.lock', { 'bun.lock': bun }), [{ name: 'debug', versions: ['2.6.9', '4.3.4'] }]);
});

test('missing or binary lockfiles give no duplicates', () => {
  assert.deepEqual(dup('bun.lockb', { 'bun.lockb': 'binary' }), []);
  assert.equal(lockfileVersions(makeProject({}, { commit: false }), null).size, 0);
});

test('heavy packages are suggestions with alternatives', () => {
  assert.deepEqual(heavyPackages({ moment: '2', react: '18', request: '2' }).map((h) => h.name), ['moment', 'request']);
});

test('large images in source folders, not in build output', () => {
  const big = Buffer.alloc(700 * 1024, 1);
  const dir = makeProject({ 'src/assets/hero.png': big, 'src/assets/icon.png': Buffer.alloc(10), 'dist/hero.png': big, 'src/photo.webp': big, '.gitignore': '' });
  assert.deepEqual(largeImages(dir, listFiles(dir), 500).map((i) => i.file), ['src/assets/hero.png']);
});

test('install size reads node_modules when present', () => {
  const dir = makeProject({ 'node_modules/a/index.js': 'x'.repeat(2000), 'node_modules/@s/b/index.js': 'y'.repeat(1000) }, { commit: false });
  const s = installSize(dir, ['a', '@s/b', 'missing']);
  assert.ok(Number(s.total) >= 3000);
  assert.deepEqual(Object.keys(s.packages).sort(), ['@s/b', 'a']);
  assert.equal(installSize(makeProject({}, { commit: false })).total, null);
});
