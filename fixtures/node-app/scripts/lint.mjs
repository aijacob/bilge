// A tiny stand-in for a real linter: fails on debugger statements.
import fs from 'node:fs';
import path from 'node:path';

const bad = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith('.js') && /\bdebugger\b/.test(fs.readFileSync(p, 'utf8'))) bad.push(p);
  }
};
walk('src');
if (bad.length) {
  console.error('debugger statement in', bad.join(', '));
  process.exit(1);
}
console.log('lint ok');
