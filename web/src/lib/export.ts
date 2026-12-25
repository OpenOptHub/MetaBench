export type Cell = string | number | null | undefined;
export type ExportRow = Record<string, Cell>;
export type ExportColumn = { key: string; label: string; best?: number; stdKey?: string };
export type ExportOptions = { precision: number; caption: string; label: string; bold: boolean; deviation: boolean };
export type Format = 'csv' | 'tsv' | 'json' | 'md' | 'tex';
export const formatNames = { csv: 'CSV', tsv: 'TSV', json: 'JSON', md: 'Markdown', tex: 'LaTeX' };
const display = (cell: Cell): string => cell == null ? 'N/A' : String(cell);

function delimited(cell: Cell, splitter: string) {
  if (cell == null) return '';
  const value = typeof cell === 'string' && /^[\s\u0000-\u001f]*[=+@-]/.test(cell) ? "'" + cell : String(cell);
  return value.includes(splitter) || /["\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
}

const escapes: Record<string, string> = {
  '\\': '\\textbackslash{}', '&': '\\&', '%': '\\%', '$': '\\$', '#': '\\#',
  '_': '\\_', '{': '\\{', '}': '\\}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
};
const tex = (value: string) => value.replace(/[\\&%$#_{}~^]/g, char => escapes[char]).replace(/\s+/g, ' ');
const markdown = (value: Cell) => display(value).replaceAll('\\', '\\\\').replaceAll('|', '\\|').replace(/\r?\n/g, ' ');
function texNumber(value: number, precision: number) {
  const text = value.toPrecision(precision);
  const [mantissa, exponent] = text.split('e');
  return exponent ? mantissa + '\\times 10^{' + Number(exponent) + '}' : text;
}

export function formatExport(
  format: Format, columns: ExportColumn[], rows: ExportRow[], context: Record<string, string | number>, options: ExportOptions,
) {
  const labels = columns.map(column => column.label);
  const data = rows.map(row => columns.map(column => row[column.key]));
  if (format === 'json') {
    return JSON.stringify({ configuration: context, rows: rows.map(row =>
      Object.fromEntries(columns.map(column => [column.key, row[column.key] ?? null]))) }, null, 2) + '\n';
  }
  const metadata = Object.entries(context);
  if (format === 'csv' || format === 'tsv') {
    const splitter = format === 'csv' ? ',' : '\t';
    const headers = [...metadata.map(([key]) => key), ...labels];
    const records = data.map(row => [...metadata.map(([,value]) => value), ...row]);
    return [headers, ...records].map(row => row.map(cell => delimited(cell, splitter)).join(splitter)).join('\r\n') + '\r\n';
  }
  if (format === 'md') {
    const line = (row: Cell[]) => '| ' + row.map(markdown).join(' | ') + ' |';
    return [...metadata.map(([key, value]) => '**' + markdown(key) + '** ' + markdown(value) + '  '), '',
      line(labels), line(columns.map(() => '---')), ...data.map(line)].join('\n') + '\n';
  }
  const precision = Math.min(12, Math.max(2, Math.floor(options.precision || 4)));
  const lineEnd = ' ' + '\\\\';
  const lines = rows.map(row => columns.map(column => {
    const value = row[column.key];
    if (typeof value !== 'number') return tex(display(value));
    const std = column.stdKey && options.deviation ? row[column.stdKey] : null;
    const number = texNumber(value, precision) + (typeof std === 'number' ? ' \\pm ' + texNumber(std, precision) : '');
    return options.bold && value === column.best ? '\\bfseries $\\mathbf{' + number + '}$' : '$' + number + '$';
  }).join(' & ') + lineEnd);
  return ['% Requires \\usepackage{booktabs}', ...metadata.map(([key,value]) => '% ' + tex(key) + ' ' + tex(String(value))),
    '\\begin{table}', '\\centering', '\\caption{' + tex(options.caption) + '}',
    '\\label{' + (options.label.replace(/[^A-Za-z0-9:.-]/g, '-') || 'tab:metabench') + '}',
    '\\begin{tabular}{' + columns.map(column => rows.some(row => typeof row[column.key] === 'number') ? 'r' : 'l').join('') + '}',
    '\\toprule', labels.map(tex).join(' & ') + lineEnd, '\\midrule', ...lines, '\\bottomrule',
    '\\end{tabular}', '\\end{table}', ''].join('\n');
}

export function downloadBlob(value: string | Blob, name: string, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(value instanceof Blob ? value : new Blob([value], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
