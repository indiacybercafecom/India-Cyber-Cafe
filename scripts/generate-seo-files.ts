/**
 * Regenerates the static robots.txt and sitemap.xml from the live public data
 * (public/data/*.json) so the files served directly by the web server never go stale.
 *
 * Usage: npm run seo:files
 * Runs (non-fatally) at the end of `npm run build`.
 */
import fs from 'fs';
import path from 'path';
import { generateRobotsTxt, generateSitemapXml } from '../src/server/sitemapService';

const appRoot = process.cwd();
const baseUrl = (process.env.APP_URL || 'https://b.indiacybercafe.com').replace(/\/+$/, '');

const robots = generateRobotsTxt(baseUrl);
const sitemap = generateSitemapXml(baseUrl, appRoot);

for (const dir of ['public', 'dist']) {
  const target = path.join(appRoot, dir);
  if (!fs.existsSync(target)) continue;
  fs.writeFileSync(path.join(target, 'robots.txt'), robots, 'utf-8');
  fs.writeFileSync(path.join(target, 'sitemap.xml'), sitemap, 'utf-8');
  console.log(`[seo] wrote ${dir}/robots.txt and ${dir}/sitemap.xml (${(sitemap.match(/<loc>/g) || []).length} URLs)`);
}
