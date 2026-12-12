const DEFAULT_NAME = 'friend';

export function formatName(name) {
  return (name || DEFAULT_NAME).trim();
}

/** Uppercase formatter from the first version of the app. */
export function formatLegacy(name) {
  return String(name).toUpperCase();
}

export const GREETING_PREFIX = 'Hello';

export function withPrefix(name) {
  return `${GREETING_PREFIX} ${name}`;
}
