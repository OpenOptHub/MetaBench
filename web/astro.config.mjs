import { defineConfig } from 'astro/config';
import react from '@astrojs/react';

const base = '/' + (process.env.PAGES_BASE ?? '').replace(/^\/+|\/+$/g, '');
const site = process.env.PAGES_SITE || 'https://openopthub.github.io';

export default defineConfig({
  site,
  base,
  output: 'static',
  build: { format: 'directory' },
  integrations: [react()],
  vite: { build: { sourcemap: false } },
  devToolbar: { enabled: false },
});
