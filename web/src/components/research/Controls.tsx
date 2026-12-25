import { Component, useId, useMemo, useState, type ReactNode } from 'react';
import { ArrowDownToLine, ChevronDown, CircleAlert, Copy, Search, X } from 'lucide-react';
import type { Catalog, Group } from '../../lib/schema';
import { algorithmColor, algorithmFamily, algorithmName, functionLabel, numeric, profileLabel, suiteLabel, type Configuration, type QueryValues } from '../../lib/config';
import { isMetric, metricKeys, metrics, type Metric } from '../../lib/ranking';
import { downloadBlob, formatExport, formatNames, type ExportColumn, type ExportRow, type Format } from '../../lib/export';
import type { Load } from './hooks';

export class ViewBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <Notice title="This view could not render" kind="error">
      <button className="button button-small" onClick={() => location.reload()}>Reload page</button>
    </Notice> : this.props.children;
  }
}

export function Notice({ title, children, kind = 'neutral' }: { title: string; children?: ReactNode; kind?: 'neutral' | 'warning' | 'error' }) {
  return <div className={'notice notice-' + kind} role={kind === 'error' ? 'alert' : 'status'}>
    <CircleAlert size={18} aria-hidden="true" /><div><strong>{title}</strong>{children && <div>{children}</div>}</div>
  </div>;
}
export function Loading({ label = 'Loading data…', compact = false }: { label?: string; compact?: boolean }) {
  return <div role="status" className={'loading' + (compact ? ' compact-loading' : '')}><span className="loading-dot" />{label}
    <span aria-hidden="true" className="skeleton-line" /><span aria-hidden="true" className="skeleton-line" />
  </div>;
}
export function Resource<T>({ load, children, label, compact }: {
  load: Load<T> & { retry: () => void }; children: (value: T) => ReactNode; label?: string; compact?: boolean;
}) {
  if (load.state === 'loading') return <Loading label={label} compact={compact} />;
  if (load.state === 'error') return <Notice kind="error" title="Data unavailable"><p>{load.error}</p>
    <button className="button button-small" type="button" onClick={load.retry}>Retry</button></Notice>;
  return <>{children(load.value)}</>;
}

export type Choice = { value: string | number; label: string; disabled?: boolean };
export function Select({ label, value, options, onChange, disabled }: {
  label: string; value: string | number; options: Choice[]; onChange: (value: string) => void; disabled?: boolean;
}) {
  return <label className="field"><span>{label}</span>
    <select value={value} onChange={event => onChange(event.target.value)} disabled={disabled || options.length === 0}>
      {!options.length && <option value="">Unavailable</option>}
      {options.map(item => <option key={item.value} value={item.value} disabled={item.disabled}>{item.label}</option>)}
    </select>
  </label>;
}
export function ReleasePicker({ catalog, current, change }: {
  catalog: Catalog; current: string; change: (values: QueryValues) => void;
}) {
  return <Select label="Dataset release" value={current} onChange={release => change({ release, detail: null })}
    options={[...catalog.releases].reverse().map(entry => ({
      value: entry.release_id, label: entry.release_id + ' · ' + profileLabel(entry.profile),
    }))} />;
}
export function ConfigurationPicker({ config, change, group, onGroup, all = false }: {
  config: Configuration; change: (values: QueryValues) => void; group?: string; onGroup?: (value: string) => void; all?: boolean;
}) {
  const reset = { function: null, group: null, detail: null };
  return <>
    <Select label="Benchmark suite" value={config.suite ?? ''} options={config.suites.map(s => ({ value: s, label: suiteLabel(s) }))}
      onChange={suite => change({ suite, dimension: null, population: null, ...reset })} />
    <Select label="Dimension" value={config.dimension ?? ''} options={config.dimensions.map(d => ({ value: d, label: d + ' dimensions' }))}
      onChange={dimension => change({ dimension, population: null, ...reset })} />
    <Select label="Population size" value={config.population ?? ''} options={config.populations.map(p => ({ value: p, label: String(p) }))}
      onChange={population => change({ population, ...reset })} />
    {onGroup && <Select label="Benchmark function" value={group ?? ''} onChange={onGroup} options={[
      ...(all ? [{ value: '', label: 'All functions' }] : []),
      ...config.groups.map(choice => ({ value: choice.group_id, label: functionLabel(choice) + ' · ' + choice.function_name.replace(/^F\d+:\s*/, '') })),
    ]} />}
  </>;
}

export function SearchField({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  return <label className="input-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label={label}
    placeholder={label} value={value} onChange={event => change(event.target.value)} /></label>;
}

export function Selection({ items, selected, change, label, searchLabel }: {
  items: { id: string; name: string; detail?: string }[]; selected: string[]; change: (ids: string[]) => void; label: string; searchLabel?: string;
}) {
  const [query, setQuery] = useState('');
  const chosen = useMemo(() => new Set(selected), [selected]);
  const shown = items.filter(item => (item.name + ' ' + item.detail).toLowerCase().includes(query.toLowerCase().trim()));
  return <details className="selection">
    <summary>{label} <span className="mono">{selected.length}/{items.length}</span> <ChevronDown size={16} aria-hidden="true" /></summary>
    {searchLabel && <SearchField label={searchLabel} value={query} change={setQuery} />}
    <div className="selection-actions">
      <button className="button button-small" type="button" onClick={() => change(items.map(item => item.id))}>Select all</button>
      <button className="button button-small" type="button" onClick={() => change([])}>Clear all</button>
    </div>
    <div className="option-list">
      {shown.length === 0 && <p>No matching entries.</p>}
      {shown.map(({ id, name, detail }) => <label key={id}><input type="checkbox" checked={chosen.has(id)}
        onChange={event => change(event.target.checked ? [...selected, id] : selected.filter(item => item !== id))} />
        <span>{name}{detail && <small>{detail}</small>}</span>
      </label>)}
    </div>
  </details>;
}
export function AlgorithmPicker({ ids, selected, change, chips = false }: {
  ids: string[]; selected: string[]; change: (ids: string[]) => void; chips?: boolean;
}) {
  return <>
    <Selection label="Select algorithms" searchLabel="Search algorithms" items={ids.map(id => ({
      id, name: algorithmName(id), detail: algorithmFamily(id) + ' · ' + id.split('.').slice(0, -1).join('.'),
    }))} selected={selected} change={change} />
    {chips && selected.length > 0 && <div className="chips" aria-label="Selected algorithms">{selected.map(id =>
      <button className="chip" type="button" key={id} onClick={() => change(selected.filter(item => item !== id))}
        aria-label={'Remove ' + algorithmName(id)} title={id}>
        <Color id={id} />{algorithmName(id)} <X size={14} aria-hidden="true" />
      </button>)}</div>}
  </>;
}
export function FunctionPicker({ groups, selected, change }: { groups: Group[]; selected: string[]; change: (ids: string[]) => void }) {
  return <Selection label="Select function blocks" items={groups.map(group => ({
    id: group.group_id, name: functionLabel(group), detail: group.function_name,
  }))} selected={selected} change={change} />;
}
export function Color({ id }: { id: string }) {
  return <span aria-hidden="true" className="color-dot" style={{ backgroundColor: algorithmColor(id) }} />;
}
export function Badge({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'good' | 'warn' | 'violet' | 'error' }) {
  return <span className={'badge badge-' + tone}>{children}</span>;
}
export function MetricPicker({ metric, change, target, targets, available = metricKeys }: {
  metric: Metric; change: (change: QueryValues) => void; target: number; targets: number[]; available?: Metric[];
}) {
  return <>
    <Select label="Ranking metric" options={available.map(value => ({ value, label: metrics[value].label }))}
      value={metric} onChange={value => change({ metric: value })} />
    {(metric === 'success' || metric === 'ert') &&
      <Select label="Error target" options={targets.map(value => ({ value, label: numeric(value) }))} value={target}
        onChange={value => change({ target: value })} />}
  </>;
}
export function readMetric(query: URLSearchParams, targets: number[]) {
  const name = query.get('metric');
  const metric = isMetric(name) ? name : 'mean';
  const requested = query.has('target') ? Number(query.get('target')) : 1e-8;
  const target = targets.includes(requested) ? requested : targets.at(-1) ?? 1e-8;
  return { metric, target };
}

export function Share() {
  const [feedback, setFeedback] = useState('');
  async function copy() {
    try { await navigator.clipboard.writeText(location.href); setFeedback('Link copied'); }
    catch { setFeedback('Copy the link from the address bar.'); }
  }
  return <span className="share-control"><button className="button button-small" type="button" onClick={() => void copy()}>
    <Copy size={14} aria-hidden="true" /> Share view</button><span className="hint" role="status">{feedback}</span></span>;
}

export function ExportMenu({ columns, rows, configuration, fileName = 'metabench', caption: defaultCaption = 'MetaBench results' }: {
  columns: ExportColumn[]; rows: ExportRow[]; configuration: Record<string, string | number>; fileName?: string; caption?: string;
}) {
  const [format, setFormat] = useState<Format>('csv');
  const [precision, setPrecision] = useState(4);
  const [caption, setCaption] = useState(defaultCaption);
  const [label, setLabel] = useState('tab:metabench');
  const [bold, setBold] = useState(true);
  const [deviation, setDeviation] = useState(false);
  const [feedback, setFeedback] = useState('');
  const titleId = useId();
  const value = (type: Format) => formatExport(type, columns, rows, configuration, { precision, caption, label, bold, deviation });
  async function copy() {
    try { await navigator.clipboard.writeText(value('tsv')); setFeedback('TSV copied'); }
    catch { setFeedback('Clipboard unavailable. Download TSV below.'); }
  }
  return <details className="popover export-menu">
    <summary className="button button-small" aria-describedby={titleId}><ArrowDownToLine size={15} aria-hidden="true" /> Export</summary>
    <div className="popover-body">
      <strong id={titleId}>{rows.length} selected view {rows.length === 1 ? 'row' : 'rows'}</strong>
      <Select label="File format" value={format} onChange={type => setFormat(type as Format)}
        options={Object.entries(formatNames).map(([value, label]) => ({ value, label }))} />
      {format === 'tex' && <div className="export-config">
        <label className="field"><span>Significant digits</span><input type="number" min={2} max={12} value={precision}
          onChange={event => setPrecision(event.target.valueAsNumber || 4)} /></label>
        <label className="field"><span>Caption</span><input value={caption} onChange={event => setCaption(event.target.value)} /></label>
        <label className="field"><span>Label</span><input value={label} onChange={event => setLabel(event.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={bold} onChange={event => setBold(event.target.checked)} /> Bold best results</label>
        {columns.some(column => column.stdKey) && <label className="check"><input type="checkbox" checked={deviation}
          onChange={event => setDeviation(event.target.checked)} /> Mean ± standard deviation where available</label>}
      </div>}
      <div className="toolbar">
        <button type="button" className="button button-small button-primary" disabled={!rows.length} onClick={() => {
          downloadBlob(value(format), fileName + '.' + format);
          setFeedback(formatNames[format] + ' downloaded');
        }}>Download {formatNames[format]}</button>
        <button type="button" className="button button-small" disabled={!rows.length} onClick={() => void copy()}>Copy TSV</button>
      </div>
      <span className="hint" role="status">{feedback}</span>
    </div>
  </details>;
}
