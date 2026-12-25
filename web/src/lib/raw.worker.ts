import { archiveValues, type RawMetric } from './raw';

async function readLimited(stream: ReadableStream<Uint8Array>, limit: number) {
  const reader = stream.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error('This archive exceeds the browser analysis limit. Download it for offline analysis.');
      }
      chunks.push(new Uint8Array(chunk.value));
    }
  } finally { reader.releaseLock(); }
  return new Blob(chunks);
}

self.onmessage = async (event: MessageEvent<{
  url: string; ids: string[]; metric: RawMetric; expected: Parameters<typeof archiveValues>[3];
}>) => {
  try {
    const { url, ids, metric, expected } = event.data;
    const response = await fetch(url, { credentials: 'omit' });
    if (!response.ok || !response.body) throw new Error('The trial archive is unavailable from the dataset host.');
    const archive = await readLimited(response.body, 8 * 1024 * 1024);
    const header = new Uint8Array(await archive.slice(0, 2).arrayBuffer());
    const csv = header[0] === 31 && header[1] === 139
      ? await readLimited(archive.stream().pipeThrough(new DecompressionStream('gzip')), 32 * 1024 * 1024)
      : archive;
    self.postMessage({ result: archiveValues(await csv.text(), ids, metric, expected) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Archive analysis is unavailable.' });
  }
};
