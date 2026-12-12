import fs from 'node:fs';
import path from 'node:path';
import { readJson, readText } from './util/fs.js';

/**
 * @typedef {'npm'|'pnpm'|'yarn'|'yarn-berry'|'bun'} PackageManager
 *
 * @typedef {object} Project
 * @property {string} root absolute path
 * @property {any} pkg parsed package.json
 * @property {PackageManager} pm
 * @property {string | null} lockfile relative name of the lockfile
 * @property {string[]} frameworks detected framework ids
 * @property {Record<string,string>} dependencies
 * @property {Record<string,string>} devDependencies
 * @property {string[]} wpRoots relative dirs of WordPress themes and plugins
 */

const PKG_NAME = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;

export class ProjectError extends Error {}

/**
 * @param {string} root
 * @returns {Project}
 */
export function loadProject(root) {
  const pkgFile = path.join(root, 'package.json');
  const pkg = readJson(pkgFile);
  if (!pkg) throw new ProjectError(`No readable package.json in ${root}`);
  const { pm, lockfile } = detectPackageManager(root, pkg);
  const dependencies = pkg.dependencies || {};
  const devDependencies = pkg.devDependencies || {};
  const wpRoots = findWordPressRoots(root);
  return {
    root,
    pkg,
    pm,
    lockfile,
    dependencies,
    devDependencies,
    wpRoots,
    frameworks: detectFrameworks({ ...dependencies, ...devDependencies }, wpRoots),
  };
}

/**
 * @param {string} root
 * @param {any} pkg
 * @returns {{pm: PackageManager, lockfile: string | null}}
 */
export function detectPackageManager(root, pkg) {
  const has = (/** @type {string} */ f) => fs.existsSync(path.join(root, f));
  const field = typeof pkg.packageManager === 'string' ? pkg.packageManager.split('@')[0] : '';
  /** @type {[PackageManager, string][]} */
  const locks = [
    ['bun', 'bun.lock'],
    ['bun', 'bun.lockb'],
    ['pnpm', 'pnpm-lock.yaml'],
    ['yarn', 'yarn.lock'],
    ['npm', 'package-lock.json'],
    ['npm', 'npm-shrinkwrap.json'],
  ];
  let found = locks.find(([pm, f]) => (field ? pm === field : true) && has(f));
  if (!found) found = locks.find(([, f]) => has(f));
  /** @type {PackageManager} */
  let pm = found ? found[0] : field === 'pnpm' || field === 'yarn' || field === 'bun' ? field : 'npm';
  const lockfile = found ? found[1] : null;
  if (pm === 'yarn') {
    const major = Number((pkg.packageManager || '').split('@')[1]?.split('.')[0]);
    const lockText = lockfile ? readText(path.join(root, lockfile), 64 * 1024) : '';
    if (major >= 2 || lockText.includes('__metadata:')) pm = 'yarn-berry';
  }
  return { pm, lockfile };
}

/**
 * Shell commands for the package manager.
 * @param {Project} project
 */
export function pmCommands(project) {
  const { pm, lockfile } = project;
  switch (pm) {
    case 'pnpm':
      return {
        install: lockfile ? 'pnpm install --frozen-lockfile' : 'pnpm install',
        remove: (/** @type {string} */ n) => `pnpm remove ${safeName(n)}`,
        run: (/** @type {string} */ s) => `pnpm run ${s}`,
      };
    case 'yarn':
      return {
        install: lockfile ? 'yarn install --frozen-lockfile' : 'yarn install',
        remove: (/** @type {string} */ n) => `yarn remove ${safeName(n)}`,
        run: (/** @type {string} */ s) => `yarn run ${s}`,
      };
    case 'yarn-berry':
      return {
        install: lockfile ? 'yarn install --immutable' : 'yarn install',
        remove: (/** @type {string} */ n) => `yarn remove ${safeName(n)}`,
        run: (/** @type {string} */ s) => `yarn run ${s}`,
      };
    case 'bun':
      return {
        install: lockfile ? 'bun install --frozen-lockfile' : 'bun install',
        remove: (/** @type {string} */ n) => `bun remove ${safeName(n)}`,
        run: (/** @type {string} */ s) => `bun run ${s}`,
      };
    default:
      return {
        install: lockfile === 'package-lock.json' || lockfile === 'npm-shrinkwrap.json'
          ? 'npm ci --no-audit --no-fund'
          : 'npm install --no-audit --no-fund',
        remove: (/** @type {string} */ n) => `npm uninstall --no-audit --no-fund ${safeName(n)}`,
        run: (/** @type {string} */ s) => `npm run ${s}`,
      };
  }
}

/**
 * Package names go into a shell command, so only accept valid npm names.
 * @param {string} name
 */
export function safeName(name) {
  if (!PKG_NAME.test(name)) throw new ProjectError(`Refusing to pass an invalid package name to the shell: ${name}`);
  return name;
}

const NPM_PLACEHOLDER_TEST = /no test specified/;

/**
 * Verification steps in run order. A step is skipped when it has no script
 * and no config override, or when config sets it to false.
 * @param {Project} project
 * @param {import('./config.js').Commands} overrides
 * @returns {{step: 'install'|'typecheck'|'lint'|'build'|'test', command: string}[]}
 */
export function verificationSteps(project, overrides = {}) {
  const scripts = project.pkg.scripts || {};
  const cmds = pmCommands(project);
  const pick = (/** @type {string[]} */ names) => names.find((n) => typeof scripts[n] === 'string');
  /** @type {Record<string, string | undefined>} */
  const detected = {
    install: cmds.install,
    typecheck: pick(['typecheck', 'type-check', 'check-types', 'tsc', 'types']),
    lint: pick(['lint']),
    build: pick(['build']),
    test: pick(['test']) && !NPM_PLACEHOLDER_TEST.test(scripts.test) ? 'test' : undefined,
  };
  /** @type {{step: any, command: string}[]} */
  const out = [];
  for (const step of /** @type {const} */ (['install', 'typecheck', 'lint', 'build', 'test'])) {
    const o = overrides[step];
    if (o === false) continue;
    if (typeof o === 'string' && o.trim()) {
      out.push({ step, command: o });
      continue;
    }
    const d = detected[step];
    if (!d) continue;
    out.push({ step, command: step === 'install' ? d : cmds.run(d) });
  }
  return out;
}

/**
 * @param {Record<string,string>} deps
 * @param {string[]} wpRoots
 * @returns {string[]}
 */
export function detectFrameworks(deps, wpRoots) {
  const names = Object.keys(deps);
  const has = (/** @type {string} */ n) => names.includes(n);
  const out = [];
  if (has('next')) out.push('next');
  if (has('vite') || names.some((n) => n.startsWith('@vitejs/'))) out.push('vite');
  if (has('astro')) out.push('astro');
  if (names.some((n) => n.startsWith('@remix-run/')) || has('@react-router/dev')) out.push('remix');
  if (has('nuxt') || has('nuxt3')) out.push('nuxt');
  if (has('express')) out.push('express');
  if (has('electron')) out.push('electron');
  if (has('@capacitor/core') || has('@capacitor/cli')) out.push('capacitor');
  if (wpRoots.length) out.push('wordpress');
  if (!out.length) out.push('node');
  return out;
}

/**
 * WordPress themes have a style.css with a "Theme Name:" header; plugins have
 * a PHP file with a "Plugin Name:" header. Looks two directory levels deep.
 * @param {string} root
 * @returns {string[]}
 */
export function findWordPressRoots(root) {
  /** @type {string[]} */
  const found = [];
  const visit = (/** @type {string} */ dir, /** @type {number} */ depth) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isFile()) {
        const full = path.join(root, dir, e.name);
        if (e.name === 'style.css' && /Theme Name:/i.test(readText(full, 64 * 1024).slice(0, 4096))) found.push(dir);
        else if (e.name.endsWith('.php') && /Plugin Name:/i.test(readText(full, 256 * 1024).slice(0, 8192))) found.push(dir);
      } else if (e.isDirectory() && depth < 3 && !['node_modules', '.git', 'vendor'].includes(e.name)) {
        visit(dir ? `${dir}/${e.name}` : e.name, depth + 1);
      }
    }
  };
  visit('', 0);
  return [...new Set(found)];
}
