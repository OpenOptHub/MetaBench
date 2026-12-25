import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Columns3 } from 'lucide-react';
import {
  flexRender, getCoreRowModel, getPaginationRowModel, getSortedRowModel, useReactTable,
  type ColumnDef, type SortingState, type VisibilityState,
} from '@tanstack/react-table';
import { numeric } from '../../lib/config';
import type { Cell, ExportColumn, ExportRow } from '../../lib/export';
import { ExportMenu } from './Controls';

export type DisplayColumn = ExportColumn & {
  help?: string; numeric?: boolean; fixed?: boolean; defaultHidden?: boolean; render?: (value: Cell, row: ExportRow) => ReactNode;
};
type SelectRows = { selected: string[]; change: (ids: string[]) => void };
export function ResearchTable({ label, columns, rows, configuration, fileName, select, children }: {
  label: string; columns: DisplayColumn[]; rows: ExportRow[]; configuration: Record<string, string | number>;
  fileName?: string; select?: SelectRows; children?: ReactNode;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnVisibility, setVisibility] = useState<VisibilityState>(() =>
    Object.fromEntries(columns.filter(column => column.defaultHidden).map(column => [column.key, false])));
  const [compact, setCompact] = useState(false);
  const selected = useMemo(() => new Set(select?.selected), [select?.selected]);
  const definitions = useMemo(() => columns.map<ColumnDef<ExportRow>>(column => ({
    id: column.key, accessorFn: row => row[column.key] ?? undefined, header: column.label, sortUndefined: 'last',
    enableHiding: !column.fixed,
    cell: ({ row, getValue }) => {
      const value = getValue<Cell>();
      if (column.render) return column.render(value, row.original);
      if (typeof value !== 'number') return value ?? <span className="na">N/A</span>;
      return <span className={value === column.best ? 'best-value' : undefined} title={String(value)}>{numeric(value)}</span>;
    },
  })), [columns]);
  const table = useReactTable({
    data: rows, columns: definitions, state: { sorting, columnVisibility }, onSortingChange: setSorting,
    onColumnVisibilityChange: setVisibility, getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(), getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageIndex: 0, pageSize: 15 } },
    getRowId: (row, index) => String(row.id ?? index),
  });
  const visible = new Set(table.getVisibleLeafColumns().map(column => column.id));
  const exportRows = table.getSortedRowModel().rows.map(row => row.original).filter(row => !selected.size || selected.has(String(row.id)));
  const selectedHere = rows.filter(row => selected.has(String(row.id))).length;
  return <section className="table-card" aria-label={label}>
    <div className="table-toolbar">
      <div className="toolbar">
        <strong>{label}</strong>
        <span className="hint">{rows.length} {rows.length === 1 ? 'row' : 'rows'}{selectedHere > 0 ? ' · ' + selectedHere + ' selected' : ''}</span>
      </div>
      <div className="toolbar">
        {children}
        <details className="popover">
          <summary className="button button-small"><Columns3 size={15} aria-hidden="true" /> Columns</summary>
          <div className="popover-body">
            {table.getAllLeafColumns().map(column => <label className="check" key={column.id}>
              <input type="checkbox" checked={column.getIsVisible()} disabled={!column.getCanHide()}
                onChange={column.getToggleVisibilityHandler()} /> {columns.find(item => item.key === column.id)?.label}
            </label>)}
          </div>
        </details>
        <button className="button button-small" aria-pressed={compact} type="button" onClick={() => setCompact(value => !value)}>Compact</button>
        <ExportMenu columns={columns.filter(column => visible.has(column.key))} rows={exportRows} configuration={configuration} fileName={fileName} caption={label} />
      </div>
    </div>
    <div className="table-scroll" tabIndex={0} role="region" aria-label={label + ' scrollable table'}>
      <table className={compact ? 'compact-table' : undefined}>
        <caption className="sr-only">{label}</caption>
        <thead>{table.getHeaderGroups().map(group => <tr key={group.id}>
          {select && <th className="select-cell" scope="col"><input aria-label="Select all rows in view" type="checkbox"
            checked={rows.length > 0 && selectedHere === rows.length} onChange={event =>
              select.change(event.target.checked ? rows.map(row => String(row.id)) : [])} /></th>}
          {group.headers.map(header => {
            const spec = columns.find(column => column.key === header.column.id);
            const sorted = header.column.getIsSorted();
            return <th key={header.id} scope="col" className={spec?.numeric ? 'numeric-cell' : spec?.fixed ? 'fixed-cell' : undefined}
              aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'}>
              <button type="button" title={spec?.help ?? 'Sort by ' + spec?.label} onClick={header.column.getToggleSortingHandler()}>
                {flexRender(header.column.columnDef.header, header.getContext())}
                {sorted === 'asc' ? <ArrowUp size={12} aria-hidden="true" /> :
                  sorted === 'desc' ? <ArrowDown size={12} aria-hidden="true" /> : <ArrowUpDown size={12} aria-hidden="true" />}
              </button>
            </th>;
          })}
        </tr>)}</thead>
        <tbody>
          {table.getRowModel().rows.map(row => <tr key={row.id} data-selected={selected.has(row.id)}>
            {select && <td className="select-cell"><input type="checkbox" checked={selected.has(row.id)}
              aria-label={'Select ' + (row.original.algorithm ?? row.id)} onChange={event =>
                select.change(event.target.checked ? [...selected, row.id] : [...selected].filter(id => id !== row.id))} /></td>}
            {row.getVisibleCells().map(cell => {
              const spec = columns.find(column => column.key === cell.column.id);
              return <td key={cell.id} className={spec?.numeric ? 'numeric-cell' : spec?.fixed ? 'fixed-cell' : undefined}>
                {flexRender(cell.column.columnDef.cell, cell.getContext())}
              </td>;
            })}
          </tr>)}
          {rows.length === 0 && <tr><td colSpan={visible.size + (select ? 1 : 0)} className="table-empty">No rows match the current view.</td></tr>}
        </tbody>
      </table>
    </div>
    <div className="table-pagination">
      <label className="toolbar"><span>Rows per page</span><select aria-label="Rows per page" value={table.getState().pagination.pageSize}
        onChange={event => table.setPageSize(Number(event.target.value))}>
        {[15, 30, 60].map(size => <option key={size}>{size}</option>)}
      </select></label>
      <span>Page {table.getState().pagination.pageIndex + 1} of {Math.max(1, table.getPageCount())}</span>
      <div className="toolbar">
        <button className="icon-button" aria-label="Previous page" type="button" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}><ChevronLeft size={17} /></button>
        <button className="icon-button" aria-label="Next page" type="button" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}><ChevronRight size={17} /></button>
      </div>
    </div>
  </section>;
}
