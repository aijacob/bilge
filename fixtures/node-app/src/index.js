import { pad } from 'tiny-used';
import { formatName } from './format.js';
import { loadPlugin, colorize } from './plugins.js';

export function greet(name) {
  return pad(formatName(name));
}

export { loadPlugin, colorize };
