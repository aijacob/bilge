import fs from 'node:fs';
import path from 'node:path';
import { parseSync } from 'oxc-parser';

/**
 * @typedef {{start: number, end: number, text?: string}} Edit
 * @typedef {{changed: boolean, removed: string[], skipped: {name: string, reason: string}[]}} EditResult
 */

/**
 * Remove unused exports from one file. A declaration that nothing else in the
 * file uses is deleted outright (with its leading doc comment), so the change
 * does not leave behind an unused local that lint or the compiler would flag.
 * A declaration that the file still uses only loses its `export` keyword.
 * Default exports and multi-declarator statements are left for a human.
 * @param {string} file absolute path
 * @param {string[]} names
 * @returns {EditResult}
 */
export function removeExports(file, names) {
  /** @type {EditResult} */
  const result = { changed: false, removed: [], skipped: [] };
  const code = fs.readFileSync(file, 'utf8');
  let parsed;
  try {
    parsed = parseSync(path.basename(file), code, { sourceType: 'module' });
  } catch (e) {
    for (const n of names) result.skipped.push({ name: n, reason: `could not parse: ${/** @type {Error} */ (e).message}` });
    return result;
  }
  if (parsed.errors?.length) {
    for (const n of names) result.skipped.push({ name: n, reason: 'file has syntax the parser could not read' });
    return result;
  }
  const body = /** @type {any[]} */ (parsed.program.body);
  const comments = /** @type {{start: number, end: number}[]} */ (parsed.comments || []);
  /** @type {Edit[]} */
  const edits = [];

  /** @type {Map<any, Set<number>>} specifier indexes to drop, per export statement */
  const specDrops = new Map();
  for (const name of names) {
    if (name === 'default') {
      result.skipped.push({ name, reason: 'default exports are left for a human to review' });
      continue;
    }
    const plan = planOne(code, body, comments, name);
    if ('reason' in plan) result.skipped.push({ name, reason: plan.reason });
    else {
      if ('node' in plan) specDrops.set(plan.node, (specDrops.get(plan.node) || new Set()).add(plan.index));
      else edits.push(plan);
      result.removed.push(name);
    }
  }
  // Specifier lists: rebuild each `export { ... }` once, without the dropped names.
  for (const [node, drop] of specDrops) {
    const specs = /** @type {any[]} */ (node.specifiers);
    const kept = specs.filter((_, i) => !drop.has(i));
    if (!kept.length) edits.push(statementRange(code, comments, node.start, node.end));
    else edits.push({ start: specs[0].start, end: specs[specs.length - 1].end, text: kept.map((k) => code.slice(k.start, k.end)).join(', ') });
  }
  if (!edits.length) return result;

  // Apply from the end so earlier offsets stay valid; drop overlaps.
  edits.sort((a, b) => b.start - a.start);
  let out = code;
  let lastStart = Infinity;
  for (const e of edits) {
    if (e.end > lastStart) continue;
    out = out.slice(0, e.start) + (e.text || '') + out.slice(e.end);
    lastStart = e.start;
  }
  if (out !== code) {
    fs.writeFileSync(file, out);
    result.changed = true;
  }
  return result;
}

/**
 * @param {string} code
 * @param {any[]} body
 * @param {{start: number, end: number}[]} comments
 * @param {string} name
 * @returns {Edit | {node: any, index: number} | {reason: string}}
 */
function planOne(code, body, comments, name) {
  for (const node of body) {
    if (node.type !== 'ExportNamedDeclaration') continue;
    const decl = node.declaration;
    if (decl) {
      const declared = declaredNames(decl);
      if (!declared.includes(name)) continue;
      if (declared.length > 1) return { reason: 'declared together with other names in one statement' };
      const usedLocally = countOutside(code, name, node.start, node.end) > 0;
      if (usedLocally) return { start: node.start, end: decl.start };
      return statementRange(code, comments, node.start, node.end);
    }
    const specs = /** @type {any[]} */ (node.specifiers || []);
    const idx = specs.findIndex((s) => exportedName(s) === name);
    if (idx === -1) continue;
    return { node, index: idx };
  }
  // CommonJS: `exports.name = ...` or `module.exports.name = ...`
  for (const node of body) {
    if (node.type !== 'ExpressionStatement' || node.expression?.type !== 'AssignmentExpression') continue;
    const left = node.expression.left;
    if (left?.type !== 'MemberExpression' || memberName(left) !== name || !isExportsObject(left.object)) continue;
    // Any other mention (exports.name(), a local function of the same name) means a human should decide.
    const re = new RegExp(`(?<![\\w$])${name.replace(/[$]/g, '\\$')}(?![\\w$])`, 'g');
    const elsewhere = [...code.matchAll(re)].some((m) => (m.index ?? 0) < node.start || (m.index ?? 0) >= node.end);
    if (elsewhere) return { reason: 'CommonJS export whose name is still used in the file; left for a human' };
    return statementRange(code, comments, node.start, node.end);
  }
  if (/\bmodule\.exports\s*=\s*\{/.test(code)) return { reason: 'exported through a module.exports object literal; left for a human' };
  return { reason: 'export statement not found in the file' };
}

/**
 * @param {any} m MemberExpression
 */
function memberName(m) {
  if (!m.computed && m.property?.type === 'Identifier') return m.property.name;
  if (m.property?.type === 'Literal' || m.property?.type === 'StringLiteral') return String(m.property.value);
  return undefined;
}

/**
 * `exports` or `module.exports`.
 * @param {any} o
 */
function isExportsObject(o) {
  if (o?.type === 'Identifier') return o.name === 'exports';
  return o?.type === 'MemberExpression' && o.object?.type === 'Identifier' && o.object.name === 'module' && memberName(o) === 'exports';
}

/**
 * @param {any} s
 */
function exportedName(s) {
  const e = s.exported;
  if (!e) return undefined;
  return e.type === 'Literal' ? String(e.value) : e.name;
}

/**
 * @param {any} decl
 * @returns {string[]}
 */
function declaredNames(decl) {
  if (decl.type === 'VariableDeclaration') {
    return decl.declarations.flatMap((/** @type {any} */ d) => (d.id?.type === 'Identifier' ? [d.id.name] : ['<pattern>']));
  }
  if (decl.id?.name) return [decl.id.name];
  if (decl.id?.type === 'Literal') return [String(decl.id.value)];
  return [];
}

/**
 * How often `name` appears as a whole word outside [start, end).
 * @param {string} code
 * @param {string} name
 * @param {number} start
 * @param {number} end
 */
function countOutside(code, name, start, end) {
  const re = new RegExp(`(?<![\\w$.])${name.replace(/[$]/g, '\\$')}(?![\\w$])`, 'g');
  let n = 0;
  for (const m of code.matchAll(re)) {
    const i = m.index ?? 0;
    if (i < start || i >= end) n++;
  }
  return n;
}

/**
 * Full line range of a statement, including a doc comment right above it and
 * the line break after it.
 * @param {string} code
 * @param {{start: number, end: number}[]} comments
 * @param {number} start
 * @param {number} end
 * @returns {Edit}
 */
function statementRange(code, comments, start, end) {
  let s = start;
  const lead = comments.filter((c) => c.end <= s).sort((a, b) => b.end - a.end)[0];
  if (lead && /^\s*$/.test(code.slice(lead.end, s)) && code.slice(lead.end, s).split('\n').length <= 2) s = lead.start;
  // extend to the start of the line when only whitespace precedes
  const lineStart = code.lastIndexOf('\n', s - 1) + 1;
  if (/^[ \t]*$/.test(code.slice(lineStart, s))) s = lineStart;
  let e = end;
  const rest = code.slice(e).match(/^[ \t]*;?[ \t]*(\r?\n)?/);
  if (rest) e += rest[0].length;
  // Do not leave two blank lines where the statement used to be.
  const blankBefore = s === 0 || /\n[ \t]*\r?\n$/.test(code.slice(0, s)) || /^\s*$/.test(code.slice(0, s));
  const blankAfter = code.slice(e).match(/^[ \t]*\r?\n/);
  if (blankBefore && blankAfter) e += blankAfter[0].length;
  return { start: s, end: e };
}
