// Planted dead file: nothing imports it.
export function slugify(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-');
}
