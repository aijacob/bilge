// Planted dead file.
export function slug(text) {
  return String(text).toLowerCase().replace(/\s+/g, '-');
}
