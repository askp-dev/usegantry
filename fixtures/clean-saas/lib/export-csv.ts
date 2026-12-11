import Papa from "papaparse";

// escapeFormulae neutralises leading = + - @ so a cell can't run as a formula.
export function exportRows(rows: Array<Record<string, string>>): string {
  return Papa.unparse(rows, { escapeFormulae: true });
}
