import { useEffect, useEffectEvent, useState } from 'react';
import { getClient, selectRelease } from '../../lib/data';
import { updateQuery, type QueryValues } from '../../lib/config';

export type Load<T> = { state: 'loading' } | { state: 'ready'; value: T } | { state: 'error'; error: string };
export function useLoad<T>(key: string | null, loader: (signal: AbortSignal) => Promise<T>) {
  const [generation, setGeneration] = useState(0);
  const [record, setRecord] = useState<{ key: string; generation: number; result: Load<T> }>();
  const load = useEffectEvent(loader);
  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    async function run() {
      try {
        const value = await load(controller.signal);
        if (!controller.signal.aborted) setRecord({ key: key!, generation, result: { state: 'ready', value } });
      } catch (error) {
        if (!controller.signal.aborted) setRecord({ key: key!, generation, result: {
          state: 'error', error: error instanceof Error ? error.message : 'Could not load the requested data.',
        } });
      }
    }
    void run();
    return () => controller.abort();
  }, [key, generation]);
  const result: Load<T> = record?.key === key && record.generation === generation ? record.result : { state: 'loading' };
  return { ...result, retry: () => setGeneration(value => value + 1) };
}

export function useQuery() {
  const [search, setSearch] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setSearch(location.search);
    read();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);
  const change = (values: QueryValues) => {
    const next = updateQuery(new URLSearchParams(location.search), values).toString();
    const url = new URL(location.href);
    url.search = next;
    history.replaceState(history.state, '', url);
    setSearch(url.search);
  };
  return { query: new URLSearchParams(search ?? ''), hydrated: search !== null, change };
}

export function useReleaseSession(requiresManifest = true) {
  const { query, change, hydrated } = useQuery();
  const catalog = useLoad(hydrated ? 'catalog' : null, signal => getClient().catalog(signal));
  const requested = query.get('release');
  const current = catalog.state === 'ready' ? selectRelease(catalog.value, requested) : undefined;
  const release = useLoad(current?.release_id ?? null, async signal => {
    const result = await getClient().release(current!, signal);
    const manifest = requiresManifest ? await getClient().manifest(result, signal) : undefined;
    return { release: result, manifest };
  });
  return { query, change, catalog, release, current, requested };
}

export function listenToTheme(callback: () => void) {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}
