import { useEffect, useRef, useState } from 'react';
import { Download, ZoomOut } from 'lucide-react';
import { init, use, type EChartsType, type EChartsCoreOption } from 'echarts/core';
import { BarChart, BoxplotChart, CustomChart, LineChart } from 'echarts/charts';
import { AriaComponent, DataZoomComponent, GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { downloadBlob } from '../../lib/export';
import { listenToTheme } from './hooks';

use([BarChart, BoxplotChart, CustomChart, LineChart, AriaComponent, DataZoomComponent, GridComponent, LegendComponent,
  TooltipComponent, SVGRenderer]);

export function chartColor(token: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(token).trim();
}

export default function Chart({ option, label, file, context, reset }: {
  option: () => EChartsCoreOption; label: string; file: string; context: string; reset?: boolean;
}) {
  const element = useRef<HTMLDivElement>(null);
  const instance = useRef<EChartsType | null>(null);
  const current = useRef(option);
  current.current = option;
  const [message, setMessage] = useState('');
  function draw(chart: EChartsType) {
    chart.setOption({
      backgroundColor: chartColor('--surface'),
      textStyle: { fontFamily: 'Inter, system-ui, sans-serif', color: chartColor('--subtle') },
      animation: !matchMedia('(prefers-reduced-motion: reduce)').matches,
      animationDuration: 280, animationDurationUpdate: 200,
      aria: { enabled: true, label: { description: label } },
      ...current.current(),
    }, { notMerge: true });
  }
  useEffect(() => {
    if (!element.current) return;
    const chart = init(element.current, undefined, { renderer: 'svg' });
    instance.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(element.current);
    const unlisten = listenToTheme(() => draw(chart));
    return () => { observer.disconnect(); unlisten(); chart.dispose(); instance.current = null; };
  }, []);
  useEffect(() => { if (instance.current) draw(instance.current); }, [option, label]);
  async function exportImage(kind: 'svg' | 'png') {
    const svg = element.current?.querySelector('svg');
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const desc = document.createElementNS('http://www.w3.org/2000/svg', 'desc');
    desc.textContent = label + ' · ' + context;
    clone.prepend(desc);
    const text = new XMLSerializer().serializeToString(clone);
    if (kind === 'svg') {
      downloadBlob(text, file + '.svg', 'image/svg+xml;charset=utf-8');
    } else {
      const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml;charset=utf-8' }));
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement('canvas');
        const ratio = 2;
        canvas.width = image.width * ratio;
        canvas.height = (image.height + 35) * ratio;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        ctx.scale(ratio, ratio);
        ctx.fillStyle = chartColor('--surface');
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0);
        ctx.fillStyle = chartColor('--text');
        ctx.font = '12px system-ui, sans-serif';
        ctx.fillText(context, 12, image.height + 19, Math.max(100, image.width - 24));
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('PNG unavailable');
        downloadBlob(blob, file + '.png');
      } finally { URL.revokeObjectURL(url); }
    }
  }
  const save = (kind: 'svg' | 'png') => void exportImage(kind).then(() => setMessage(kind.toUpperCase() + ' downloaded'))
    .catch(() => setMessage('Chart export is unavailable in this browser.'));
  return <>
    <div ref={element} className="scientific-chart" data-chart="echarts" role="img" aria-label={label} />
    <div className="chart-toolbar toolbar">
      {reset && <button className="button button-small" type="button" onClick={() =>
        instance.current?.dispatchAction({ type: 'dataZoom', start: 0, end: 100 })}><ZoomOut size={15} /> Reset zoom</button>}
      <button className="button button-small" type="button" onClick={() => save('svg')}><Download size={15} /> SVG</button>
      <button className="button button-small" type="button" onClick={() => save('png')}><Download size={15} /> PNG</button>
      <span className="hint" role="status">{message}</span>
    </div>
  </>;
}
