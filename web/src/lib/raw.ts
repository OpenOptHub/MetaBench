export function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  function endRow() {
    row.push(cell);
    if (row.some(Boolean)) rows.push(row);
    row = [];
    cell = '';
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.length === 0) {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error('The trial archive contains an unterminated CSV field.');
  if (row.length || cell) endRow();
  return rows;
}

export type RawMetric = 'best_fitness' | 'absolute_error' | 'wall_seconds' | 'actual_fe';
export type RawResponse = { values: [string, number[]][]; nonSuccess: number; missing: number };
export function archiveValues(csv: string, ids: string[], metric: RawMetric, expected: {
  release: string; groupCase: string; popSize: number; manifest: string;
}): RawResponse {
  const [header, ...records] = parseCSV(csv);
  const values = new Map(ids.map(id => [id, [] as number[]]));
  const fields = ['algorithm_id', 'status', metric, 'release_id', 'case_id', 'pop_size', 'release_manifest_id'];
  const indexes = fields.map(field => header?.indexOf(field) ?? -1);
  if (indexes.some(index => index < 0)) throw new Error('The archive does not match the published trial schema.');
  let nonSuccess = 0, missing = 0;
  for (const row of records) {
    if (row.length !== header.length) throw new Error('A CSV trial row does not match its header.');
    const [id, status, value, release, groupCase, popSize, manifest] = indexes.map(index => row[index]);
    if (release !== expected.release || groupCase !== expected.groupCase || Number(popSize) !== expected.popSize ||
      manifest !== expected.manifest) throw new Error('The trial archive does not match the selected release and configuration.');
    const selected = values.get(id);
    if (!selected) continue;
    if (status !== 'ok') { nonSuccess++; continue; }
    const number = Number(value);
    if (value.trim() && Number.isFinite(number)) selected.push(number);
    else missing++;
  }
  return { values: [...values], nonSuccess, missing };
}
