export function formatTitle(text) {
  return text.trim().replace(/\s+/g, ' ');
}

// Planted dead export.
export function formatDate(date) {
  return new Date(date).toISOString().slice(0, 10);
}
