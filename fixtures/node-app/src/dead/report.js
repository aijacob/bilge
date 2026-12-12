// Planted dead cluster: report.js is unused and is the only importer of table.js.
import { renderTable } from './table.js';

export function printReport(rows) {
  return renderTable(rows);
}
