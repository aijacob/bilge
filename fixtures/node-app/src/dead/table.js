export function renderTable(rows) {
  return rows.map((r) => r.join(' | ')).join('\n');
}
