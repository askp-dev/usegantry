import Papa from "papaparse";

// SEC-31: user-supplied rows exported to CSV with no formula neutralisation.
export function exportRows(rows: Array<Record<string, string>>): string {
  return Papa.unparse(rows);
}
