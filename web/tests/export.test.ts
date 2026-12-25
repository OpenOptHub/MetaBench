import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { formatExport } from '../src/lib/export';
import { archiveValues, parseCSV } from '../src/lib/raw';

const fields = [{ key: 'name', label: 'Algorithm' }, { key: 'mean', label: 'Mean', best: 1e-8, stdKey: 'std' }];
const rows = [{ name: 'me_al%py', mean: 1e-8, std: 1e-9 }, { name: 'Missing | data', mean: null }];
const config = { Release: 'pilot-002', Function: 'f01', Population: 30 };
const options = { precision: 4, caption: 'Mean & SD', label: 'tab:cec_2022', bold: true, deviation: true };

describe('research exports', () => {
  it('keeps numeric scientific values and nulls in JSON', () => {
    const output = JSON.parse(formatExport('json', fields, rows, config, options));
    expect(output).toEqual({
      configuration: config, rows: [{ name: 'me_al%py', mean: 1e-8 }, { name: 'Missing | data', mean: null }],
    });
  });
  it('adds configuration to CSV and TSV, escaping delimiters and formula-like text', () => {
    expect(formatExport('csv', fields, [...rows, { name: 'a,b' }], config, options)).toContain('pilot-002,f01,30,"a,b",');
    expect(formatExport('tsv', fields, [{ name: '=2+2' }], config, options)).toContain("'=2+2");
    expect(formatExport('md', fields, rows, config, options)).toContain('Missing \\| data');
  });
  it('formats booktabs LaTeX with scientific notation, best result, and escaped metadata', () => {
    const output = formatExport('tex', fields, rows, config, options);
    expect(output).toContain('\\toprule');
    expect(output).toContain('me\\_al\\%py');
    expect(output).toContain('\\mathbf{1.000\\times 10^{-8} \\pm 1.000\\times 10^{-9}}');
    expect(output).toContain('\\caption{Mean \\& SD}');
    expect(output).toContain('\\label{tab:cec-2022}');
  });
});

describe('raw archive handling', () => {
  it('parses quoted CSV cells and line breaks and rejects malformed CSV', () => {
    expect(parseCSV('a,b\r\n"1,2","3\n4"\r\n')).toEqual([['a','b'],['1,2','3\n4']]);
    expect(() => parseCSV('a,"b')).toThrow('unterminated');
  });
  it('filters the real archive to selected algorithms and validates release identity', () => {
    const releaseRoot = 'example-public-data/releases/pilot-002/';
    const index = JSON.parse(readFileSync(releaseRoot + 'index.json', 'utf8'));
    const expected = { release: 'pilot-002', groupCase: 'cec2022/d0010/f01', popSize: 30, manifest: index.manifest_id };
    const csv = gunzipSync(readFileSync(releaseRoot + 'cec2022/d0010/f01/p0030/runs.csv.gz')).toString('utf8');
    const ids = ['mealpy.swarm_based.GWO.OriginalGWO'];
    const values = archiveValues(csv, ids, 'best_fitness', expected);
    expect(values.values[0][1]).toHaveLength(3);
    expect(values.nonSuccess).toBe(0);
    expect(() => archiveValues(csv, ids, 'best_fitness', { ...expected, release: 'pilot-001' })).toThrow('does not match');
  });
});
