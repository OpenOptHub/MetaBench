import type { APIRoute } from 'astro';
import { mainNav, projectNav, route } from '../lib/site';

export const GET: APIRoute = ({ site }) => {
  const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  const pages = [route(), ...mainNav.map(page => page.href), ...projectNav.map(page => page.href)];
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    pages.map(href => '<url><loc>' + escape(new URL(href, site).href) + '</loc></url>').join('') + '</urlset>\n';
  return new Response(xml, { headers: { 'Content-Type': 'application/xml' } });
};
