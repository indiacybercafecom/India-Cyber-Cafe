import fs from 'fs';
import path from 'path';
import { getAllPublicUrls } from './publicDataService.js';
export function escapeXml(value) {
    return String(value ?? '').replace(/[<>&'"]/g, c => {
        switch (c) {
            case '<': return '&lt;';
            case '>': return '&gt;';
            case '&': return '&amp;';
            case "'": return '&apos;';
            case '"': return '&quot;';
            default: return c;
        }
    });
}
function resolveAppRoot() {
    const cwd = process.cwd();
    if (fs.existsSync(path.join(cwd, 'package.json')))
        return cwd;
    const parent = path.resolve(cwd, '..');
    if (fs.existsSync(path.join(parent, 'package.json')))
        return parent;
    return cwd;
}
function getDataFileModificationDate(appRoot, filename) {
    try {
        const p = path.join(appRoot, 'public/data', filename);
        if (fs.existsSync(p)) {
            const stat = fs.statSync(p);
            return stat.mtime.toISOString().split('T')[0];
        }
    }
    catch { }
    return new Date().toISOString().split('T')[0];
}
export function generateSitemapXml(baseUrl = 'https://b.indiacybercafe.com', appRoot = resolveAppRoot()) {
    const root = baseUrl.replace(/\/+$/, '');
    const urlList = getAllPublicUrls(root, appRoot);
    const servicesLastMod = getDataFileModificationDate(appRoot, 'services.json');
    const productsLastMod = getDataFileModificationDate(appRoot, 'products.json');
    const documentsLastMod = getDataFileModificationDate(appRoot, 'documents.json');
    const defaultLastMod = new Date().toISOString().split('T')[0];
    const entries = urlList.map(item => {
        let lastmod = defaultLastMod;
        if (item.path.startsWith('/services')) {
            lastmod = servicesLastMod;
        }
        else if (item.path.startsWith('/store')) {
            lastmod = productsLastMod;
        }
        else if (item.path.startsWith('/forms-documents')) {
            lastmod = documentsLastMod;
        }
        return `  <url>
    <loc>${escapeXml(item.fullUrl)}</loc>
    <lastmod>${escapeXml(lastmod)}</lastmod>
    <changefreq>${escapeXml(item.changefreq)}</changefreq>
    <priority>${escapeXml(item.priority)}</priority>
  </url>`;
    });
    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join('\n')}
</urlset>`;
}
export function generateRobotsTxt(baseUrl = 'https://b.indiacybercafe.com') {
    const root = baseUrl.replace(/\/+$/, '');
    // NOTE: One group for every crawler. A separate "User-agent: Googlebot" group would make
    // Googlebot ignore every rule in the "*" group (robots.txt groups do not merge).
    return `# Robots.txt for India Cyber Cafe (Production)
# One rule group applies to all crawlers (Googlebot, Bingbot, etc.)

User-agent: *
Allow: /

# Public data & lookup APIs the pages need to render (allow before the /api/ block)
Allow: /data/
Allow: /api/documents
Allow: /api/document-categories
Allow: /api/share-meta
Allow: /api/og-image

# Private user portals, admin dashboard, checkout & downloads
Disallow: /admin
Disallow: /operator
Disallow: /profile
Disallow: /track$
Disallow: /track/
Disallow: /track-order
Disallow: /my-documents
Disallow: /store/*/checkout
Disallow: /store/order-confirmation
Disallow: /store/download/
Disallow: /api/
Disallow: /*?embed=
Disallow: /*&embed=
Disallow: /*.env

# XML Sitemap
Sitemap: ${root}/sitemap.xml
`;
}
