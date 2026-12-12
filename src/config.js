import fs from 'node:fs';
import path from 'node:path';
import { RULE_MAP } from './rules.js';

export const CONFIG_FILE = 'bilge.config.json';

/**
 * @typedef {object} Commands
 * @property {string | false} [install]
 * @property {string | false} [typecheck]
 * @property {string | false} [lint]
 * @property {string | false} [build]
 * @property {string | false} [test]
 *
 * @typedef {object} Config
 * @property {string[]} keep globs that are never removed
 * @property {string[]} ignore globs whose findings are hidden entirely
 * @property {string[]} ignoreDependencies package names never reported
 * @property {Commands} commands overrides for the verification commands
 * @property {'error'|'warning'|'info'|'none'} failOn
 * @property {('proven'|'likely'|'risky')[]} accept confidence levels prune commits
 * @property {number} maxImageKB
 * @property {Record<string, 'error'|'warning'|'info'|'off'>} rules
 * @property {number} timeoutSeconds per verification command
 * @property {boolean} production also run the production pass (dev/runtime dependency rules)
 */

/** @type {Config} */
export const DEFAULTS = {
  keep: [],
  ignore: [],
  ignoreDependencies: [],
  commands: {},
  failOn: 'error',
  accept: ['proven'],
  maxImageKB: 500,
  rules: {},
  timeoutSeconds: 600,
  production: true,
};

export class ConfigError extends Error {}

/**
 * Load bilge.config.json (if present) and apply CLI overrides.
 * @param {string} root
 * @param {Partial<Config> & {config?: string}} [overrides]
 * @returns {Config}
 */
export function loadConfig(root, overrides = {}) {
  const file = overrides.config ? path.resolve(root, overrides.config) : path.join(root, CONFIG_FILE);
  /** @type {any} */
  let fromFile = {};
  if (fs.existsSync(file)) {
    try {
      fromFile = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      throw new ConfigError(`Could not parse ${path.basename(file)}: ${/** @type {Error} */ (e).message}`);
    }
  } else if (overrides.config) {
    throw new ConfigError(`Config file not found: ${overrides.config}`);
  }
  delete fromFile.$schema;
  /** @type {any} */
  const cfg = { ...DEFAULTS, ...fromFile };
  cfg.commands = { ...(fromFile.commands || {}) };
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined || k === 'config') continue;
    if (k === 'commands') cfg.commands = { ...cfg.commands, .../** @type {object} */ (v) };
    else if (Array.isArray(v) && Array.isArray(cfg[k]) && k !== 'accept') cfg[k] = [...cfg[k], ...v];
    else cfg[k] = v;
  }
  validate(cfg);
  return cfg;
}

/**
 * @param {any} cfg
 */
function validate(cfg) {
  const sev = ['error', 'warning', 'info', 'none'];
  if (!sev.includes(cfg.failOn)) throw new ConfigError(`failOn must be one of ${sev.join(', ')}`);
  for (const a of cfg.accept) {
    if (!['proven', 'likely', 'risky'].includes(a)) throw new ConfigError(`accept contains unknown level "${a}"`);
  }
  for (const [id, level] of Object.entries(cfg.rules)) {
    if (!RULE_MAP.has(id)) throw new ConfigError(`rules contains unknown rule id "${id}"`);
    if (!['error', 'warning', 'info', 'off'].includes(/** @type {string} */ (level))) {
      throw new ConfigError(`rules.${id} must be error, warning, info or off`);
    }
  }
  for (const k of ['keep', 'ignore', 'ignoreDependencies']) {
    if (!Array.isArray(cfg[k])) throw new ConfigError(`${k} must be an array`);
  }
  if (typeof cfg.maxImageKB !== 'number' || cfg.maxImageKB <= 0) throw new ConfigError('maxImageKB must be a positive number');
}
