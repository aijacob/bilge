import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildIndex, fileEvidence, clusterFiles, resolveSpecifier, dependencyMentions } from '../src/references.js';
import { listFiles } from '../src/util/fs.js';
import { findWordPressRoots } from '../src/project.js';
import { removeExports } from '../src/edit.js';
import { makeProject, pkg } from './helpers.js';

/**
 * @param {Record<string,string>} files
 */
function indexOf(files) {
  const dir = makeProject({ 'package.json': pkg({}), ...files });
  return { dir, index: buildIndex(dir, listFiles(dir)) };
}

test('dynamic imports mark the folders they may load from', () => {
  const { index } = indexOf({
    'src/a.js': 'export const load = (l) => import(`./locales/${l}.js`);',
    'src/b.js': "export const p = (n) => import('./plugins/' + n);",
    'src/c.js': "const pages = import.meta.glob('./pages/*.tsx');",
    'src/d.js': "const ctx = require.context('./icons', true, /\\.svg$/);",
    'src/e/f.js': 'export const any = (m) => import(m);',
  });
  const dirs = index.dynamic.map((d) => `${d.dir}|${d.how}`);
  assert.ok(dirs.includes('src/locales|import() with a template literal'));
  assert.ok(dirs.includes('src/plugins|import() with string concatenation'));
  assert.ok(dirs.includes('src/pages|import.meta.glob()'));
  assert.ok(dirs.includes('src/icons|require.context()'));
  assert.ok(dirs.includes('src/e|import(m) with a variable'));
});

test('a file under a dynamic import folder is risky; a variable import only flags its own folder', () => {
  const { index } = indexOf({
    'src/loader.js': 'export const load = (l) => import(`./locales/${l}.js`);',
    'src/locales/de.js': 'export default {}',
    'src/runner.js': 'export const run = (m) => import(m);',
    'src/sibling.js': 'export const x = 1;',
    'src/deep/other.js': 'export const y = 1;',
  });
  const ev = fileEvidence(index, ['src/locales/de.js', 'src/sibling.js', 'src/deep/other.js'], []);
  assert.match(ev.get('src/locales/de.js')?.risky.join() || '', /template literal/);
  assert.match(ev.get('src/sibling.js')?.risky.join() || '', /with a variable/);
  assert.equal(ev.get('src/deep/other.js')?.risky.length, 0);
});

test('references from PHP, HTML, CSS and config count as used', () => {
  const { index, dir } = indexOf({
    'wp-content/themes/harbor/style.css': '/*\nTheme Name: Harbor\n*/\nbody { background: url("assets/img/bg.png"); }',
    'wp-content/themes/harbor/functions.php':
      "<?php wp_enqueue_script('menu', get_template_directory_uri() . '/assets/js/menu.js', [], '1.0', true);",
    'wp-content/themes/harbor/assets/js/menu.js': 'document.body.dataset.menu = "on";',
    'index.html': '<script type="module" src="/src/entry.js"></script>',
    'src/entry.js': 'console.log(1)',
    'src/cfg-only.js': 'export default 1',
    'tool.config.json': '{ "entry": "./src/cfg-only.js" }',
    'src/nobody.js': 'export default 2',
  });
  const wp = findWordPressRoots(dir);
  assert.deepEqual(wp, ['wp-content/themes/harbor']);
  const ev = fileEvidence(index, ['wp-content/themes/harbor/assets/js/menu.js', 'src/entry.js', 'src/cfg-only.js', 'src/nobody.js'], wp);
  assert.ok(ev.get('wp-content/themes/harbor/assets/js/menu.js')?.usedBy.length, 'enqueued from PHP');
  assert.ok(ev.get('src/entry.js')?.usedBy.length, 'script src in HTML');
  assert.ok(ev.get('src/cfg-only.js')?.usedBy.length, 'referenced from config');
  assert.equal(ev.get('src/nobody.js')?.usedBy.length, 0);
  assert.equal(ev.get('src/nobody.js')?.risky.length, 0);
});

test('string-built paths in code are risky, references from dead files do not count', () => {
  const { index } = indexOf({
    'main.js': "const preload = path.join(__dirname, 'preload.js');",
    'preload.js': 'console.log("preload")',
    'dead/a.js': "import { b } from './b.js'; export const a = b;",
    'dead/b.js': 'export const b = 1;',
  });
  const ev = fileEvidence(index, ['preload.js', 'dead/a.js', 'dead/b.js'], []);
  assert.match(ev.get('preload.js')?.risky.join() || '', /preload\.js/);
  assert.equal(ev.get('dead/b.js')?.risky.length, 0);
});

test('dead files that import each other are clustered', () => {
  const { index } = indexOf({
    'x/a.js': "import { b } from './b.js'; export const a = b;",
    'x/b.js': "export { c as b } from './c';",
    'x/c.js': 'export const c = 1;',
    'y/solo.js': 'export const s = 1;',
  });
  const clusters = clusterFiles(index, ['x/a.js', 'x/b.js', 'x/c.js', 'y/solo.js']).map((c) => c.join(','));
  assert.deepEqual(clusters.sort(), ['x/a.js,x/b.js,x/c.js', 'y/solo.js']);
  assert.equal(resolveSpecifier('x/a.js', './c', index.allFiles), 'x/c.js');
  assert.equal(resolveSpecifier('x/a.js', './missing', index.allFiles), undefined);
});

test('package names mentioned in config strings are found', () => {
  const { index } = indexOf({ '.babelrc': '{ "presets": ["@babel/preset-env"] }' });
  assert.ok(dependencyMentions(index, '@babel/preset-env').length);
  assert.equal(dependencyMentions(index, 'left-pad').length, 0);
});

test('removeExports deletes unused declarations with their doc comment', () => {
  const dir = makeProject({ 'a.js': 'export const keep = 1;\n\n/** Old. */\nexport function dead() {\n  return 1;\n}\n\nexport const tail = 2;\n' });
  const file = path.join(dir, 'a.js');
  const r = removeExports(file, ['dead']);
  assert.deepEqual(r.removed, ['dead']);
  assert.equal(fs.readFileSync(file, 'utf8'), 'export const keep = 1;\n\nexport const tail = 2;\n');
});

test('removeExports only drops the export keyword when the file still uses the name', () => {
  const dir = makeProject({ 'a.ts': 'export const PREFIX = "x";\nexport type Id = string;\nexport function f(id: Id) { return PREFIX + id; }\n' });
  const file = path.join(dir, 'a.ts');
  removeExports(file, ['PREFIX', 'Id']);
  assert.equal(fs.readFileSync(file, 'utf8'), 'const PREFIX = "x";\ntype Id = string;\nexport function f(id: Id) { return PREFIX + id; }\n');
});

test('removeExports handles specifier lists and skips what it should not touch', () => {
  const dir = makeProject({
    'a.js': 'const a = 1, b = 2;\nconst c = 3;\nexport { a, b as bee, c };\nexport const x = 1, y = 2;\nexport default a;\n',
  });
  const file = path.join(dir, 'a.js');
  const r = removeExports(file, ['bee', 'c', 'y', 'default', 'missing']);
  assert.deepEqual(r.removed, ['bee', 'c']);
  assert.deepEqual(r.skipped.map((s) => s.name), ['y', 'default', 'missing']);
  assert.match(fs.readFileSync(file, 'utf8'), /export \{ a \};/);
});

test('removeExports handles CommonJS exports', () => {
  const dir = makeProject({
    'u.js': [
      "'use strict';",
      '/** Old helper. */',
      'exports.dead = function () { return 1; };',
      '',
      'module.exports.alsoDead = 2;',
      'exports.used = 3;',
      'function keep() { return exports.used; }',
      'exports.keep = keep;',
      '',
    ].join('\n'),
  });
  const file = path.join(dir, 'u.js');
  const r = removeExports(file, ['dead', 'alsoDead', 'used', 'keep']);
  assert.deepEqual(r.removed, ['dead', 'alsoDead']);
  assert.deepEqual(r.skipped.map((s) => s.name), ['used', 'keep']);
  assert.equal(fs.readFileSync(file, 'utf8'), "'use strict';\n\nexports.used = 3;\nfunction keep() { return exports.used; }\nexports.keep = keep;\n");
});

test('a readdir loader marks the listed folder as a dynamic target', () => {
  const { index } = indexOf({
    'app/lib/boot.js': [
      "var dir = path.join(__dirname, '..', 'controllers');",
      'fs.readdirSync(dir).forEach(function (name) { require(path.join(dir, name)); });',
    ].join('\n'),
    'app/controllers/user/index.js': 'exports.show = 1;',
  });
  const ev = fileEvidence(index, ['app/controllers/user/index.js'], []);
  assert.match(ev.get('app/controllers/user/index.js')?.risky.join() || '', /listed with readdir/);
});

test('generic file names only count through full path references', () => {
  const { index } = indexOf({ 'tool.json': '{ "main": "index.js" }', 'deep/index.js': 'x', 'deep/legacy-widget.js': 'y', 'other.json': '{ "w": "legacy-widget.js" }' });
  const ev = fileEvidence(index, ['deep/index.js', 'deep/legacy-widget.js'], []);
  assert.equal(ev.get('deep/index.js')?.risky.length, 0);
  assert.equal(ev.get('deep/legacy-widget.js')?.risky.length, 1);
});

test('extensionless node scripts are indexed and git-style subcommand files are risky', () => {
  const { index } = indexOf({
    'fixtures/pm': "#!/usr/bin/env node\nprogram.command('install', 'x').command('kill', 'y', { executableFile: path.join(import.meta.dirname, 'pm-terminate.js') });\n",
    'fixtures/pm-install.js': 'console.log("install")',
    'fixtures/pm-terminate.js': 'process.kill(process.pid)',
    'fixtures/pm-other.js': 'console.log("other")',
    'notes': 'plain text that mentions pm-other.js',
  });
  assert.ok(index.files.some((f) => f.file === 'fixtures/pm' && f.kind === 'code'));
  assert.ok(!index.files.some((f) => f.file === 'notes'), 'no shebang, not indexed');
  const ev = fileEvidence(index, ['fixtures/pm-install.js', 'fixtures/pm-terminate.js', 'fixtures/pm-other.js'], []);
  assert.match(ev.get('fixtures/pm-install.js')?.risky.join() || '', /executable subcommand "install"/);
  assert.match(ev.get('fixtures/pm-terminate.js')?.risky.join() || '', /pm-terminate\.js/);
  assert.equal(ev.get('fixtures/pm-other.js')?.risky.length, 0);
});
