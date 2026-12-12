import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { stageFixture } from './helpers.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (/** @type {string} */ f) => fs.readFileSync(path.join(root, f), 'utf8');
const AUTHOR = 'Athul Iyju Jacob';

test('package, plugin, marketplace and action metadata agree', () => {
  const pkg = JSON.parse(read('package.json'));
  const plugin = JSON.parse(read('.claude-plugin/plugin.json'));
  const market = JSON.parse(read('.claude-plugin/marketplace.json'));
  const action = YAML.parse(read('action.yml'));
  assert.equal(pkg.name, '@aijacob/bilge');
  assert.deepEqual(Object.keys(pkg.bin), ['bilge'], 'the command is still called bilge');
  assert.equal(pkg.author, `${AUTHOR} <aijacob@oldport.ae>`);
  assert.equal(pkg.license, 'MIT');
  assert.equal(plugin.name, 'bilge');
  assert.equal(plugin.version, pkg.version);
  assert.equal(plugin.author.name, AUTHOR);
  assert.equal(plugin.author.email, 'aijacob@oldport.ae');
  assert.equal(market.plugins[0].name, plugin.name, 'marketplace entry name matches the manifest');
  assert.equal(market.plugins[0].source, './');
  assert.equal(action.author, `${AUTHOR} <aijacob@oldport.ae>`);
  assert.ok(action.branding.icon && action.branding.color);
  assert.equal(action.runs.using, 'composite');
  for (const i of ['fail-on', 'changed-only', 'config', 'keep', 'ignore', 'max-image-kb', 'production', 'sarif', 'comment']) {
    assert.ok(action.inputs[i], `action input ${i}`);
  }
  assert.match(read('LICENSE'), /Copyright \(c\) 2026 Athul Iyju Jacob/);
  assert.ok(!fs.existsSync(path.join(root, 'bin')), 'no top-level bin/ (it would land on the plugin PATH)');
});

test('skill frontmatter: name and a description under 200 characters', () => {
  const md = read('skills/bilge/SKILL.md');
  const fm = YAML.parse(/** @type {string} */ (md.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1]));
  assert.equal(fm.name, 'bilge');
  assert.ok(fm.description.length < 200, `description is ${fm.description.length} chars`);
  assert.match(md, /never delete files, exports or dependencies outside the prune branch/i);
  const cmd = read('commands/bilge-prune.md');
  assert.match(cmd, /^---\r?\ndescription: /);
  assert.match(cmd, /\$ARGUMENTS/);
});

test('action runner writes markdown, SARIF and outputs from one analysis', () => {
  const dir = stageFixture('node-app');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bilge-action-'));
  const out = path.join(tmp, 'out.txt');
  const r = spawnSync(process.execPath, [path.join(root, 'action', 'run.js')], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      BILGE_WORKING_DIRECTORY: '.',
      BILGE_FAIL_ON: 'error',
      BILGE_CHANGED_ONLY: 'auto',
      BILGE_BASE_REF: '',
      BILGE_SARIF_FILE: path.join(tmp, 'b.sarif'),
      BILGE_MD_FILE: path.join(tmp, 'b.md'),
      GITHUB_OUTPUT: out,
      GITHUB_STEP_SUMMARY: path.join(tmp, 'summary.md'),
    },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /src\/old-helper\.js/);
  const outputs = fs.readFileSync(out, 'utf8');
  assert.match(outputs, /^exit-code=1$/m);
  assert.match(outputs, /^findings=\d+$/m);
  assert.match(fs.readFileSync(path.join(tmp, 'b.md'), 'utf8'), /### bilge report/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'b.sarif'), 'utf8')).version, '2.1.0');
  assert.ok(fs.existsSync(path.join(tmp, 'summary.md')));
});

/**
 * Run action/comment.js against a fake GitHub API and record the requests.
 * @param {any[]} existing comments already on the pull request
 * @param {string} md report markdown
 */
async function commentRun(existing, md) {
  /** @type {{method: string, url: string, body: any}[]} */
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      calls.push({ method: String(req.method), url: String(req.url), body: body ? JSON.parse(body) : null });
      res.setHeader('content-type', 'application/json');
      if (req.method === 'GET') res.end(JSON.stringify(existing));
      else res.end(JSON.stringify({ id: 99, html_url: 'http://example/c/99' }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(null)));
  const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bilge-comment-'));
  fs.writeFileSync(path.join(tmp, 'event.json'), JSON.stringify({ pull_request: { number: 7 } }));
  fs.writeFileSync(path.join(tmp, 'b.md'), md);
  const child = spawn(process.execPath, [path.join(root, 'action', 'comment.js')], {
    env: {
      ...process.env,
      BILGE_TOKEN: 't',
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_API_URL: `http://127.0.0.1:${port}`,
      GITHUB_EVENT_PATH: path.join(tmp, 'event.json'),
      BILGE_MD_FILE: path.join(tmp, 'b.md'),
    },
  });
  await new Promise((r) => child.on('exit', r));
  server.close();
  return calls;
}

test('PR comment is created once, then updated in place instead of stacking', async () => {
  const first = await commentRun([{ id: 1, body: 'unrelated comment' }], '### bilge report\n\n2 finding(s)\n');
  assert.deepEqual(first.map((c) => c.method), ['GET', 'POST']);
  assert.equal(first[1].url, '/repos/o/r/issues/7/comments');
  assert.ok(first[1].body.body.startsWith('<!-- bilge-report -->'));

  const second = await commentRun([{ id: 5, body: '<!-- bilge-report -->\nold' }], '### bilge report\n\n1 finding(s)\n');
  assert.deepEqual(second.map((c) => `${c.method} ${c.url}`), ['GET /repos/o/r/issues/7/comments?per_page=100&page=1', 'PATCH /repos/o/r/issues/comments/5']);

  const clean = await commentRun([], '### bilge report\n\nNo dead files, exports or dependencies found.\n');
  assert.deepEqual(clean.map((c) => c.method), ['GET'], 'a clean report does not open a new comment');
});
