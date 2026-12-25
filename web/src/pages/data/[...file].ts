import type { APIRoute, GetStaticPaths } from 'astro';
import { includesPilots, pilotFiles, readPilot } from '../../lib/static-data';

export const getStaticPaths: GetStaticPaths = () => includesPilots()
  ? pilotFiles().map(file => ({ params: { file } }))
  : [];

export const GET: APIRoute = ({ params }) => {
  const file = params.file;
  if (!file) return new Response(null, { status: 404 });
  const type = file.endsWith('.json') ? 'application/json' : file.endsWith('.gz') ? 'application/gzip' : 'text/plain';
  return new Response(new Uint8Array(readPilot(file)), { headers: { 'Content-Type': type } });
};
