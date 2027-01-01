import { getPublicData, findService, findSubservice, findProduct, findProductCategory, findDocument, slugify, getAllPublicUrls, } from './publicDataService.js';
import { buildSeoTitle, buildSeoDescription, buildSubserviceDescription, buildSubserviceFaqs, buildFaqStructuredData, buildDocumentDescription, buildFormsCategoryDescription, buildStoreCategoryDescription, productUrlSlug, truncateAtWord, ICC_BUSINESS, buildLocalBusinessStructuredData, getToolSeoPage, buildToolStructuredData, } from '../utils/seoContent.js';
import { buildOgImageUrl, OG_IMAGE_PATH, OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT } from './ogImageService.js';
export const DEFAULT_ICC_IMAGE = 'https://indiacybercafe.com/wp-content/uploads/2026/02/icc-logo-bgremoved.png';
export const DEFAULT_ICC_TITLE = 'India Cyber Cafe - Digital Services, CSC & Online Form Portal';
export const DEFAULT_ICC_DESC = 'Apply for Government Services, CSC Online Forms, PAN Card, Aadhaar UCL, Certificates & Digital Products online at India Cyber Cafe. Fast, secure, and reliable digital partner.';
export const PRODUCTION_DOMAIN = 'https://b.indiacybercafe.com';
/** A usable share/OG image URL (absolute http(s) image, not a video), upgraded to https. */
export function pickShareImage(raw) {
    const url = String(raw ?? '').trim();
    if (!/^https?:\/\//i.test(url))
        return undefined;
    if (/\.(mp4|webm|mov|m3u8)(\?|$)/i.test(url))
        return undefined;
    return url.replace(/^http:\/\//i, 'https://');
}
export function escapeHtml(str) {
    if (str === null || str === undefined)
        return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}
export function cleanText(text, maxLength = 160) {
    if (!text)
        return '';
    const cleaned = String(text)
        .replace(/<[^>]*>/g, '')
        .replace(/[#*_`~>[\]]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (cleaned.length <= maxLength)
        return cleaned;
    return cleaned.slice(0, maxLength - 3).trim() + '...';
}
export function safeJsonForHtml(value) {
    return JSON.stringify(value)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}
function renderHeader(activePath) {
    const navItems = [
        { href: '/', label: 'Home' },
        { href: '/services', label: 'Services' },
        { href: '/price-list', label: 'Price List' },
        { href: '/store', label: 'Store' },
        { href: '/forms-documents', label: 'Forms & Documents' },
        { href: '/tools', label: 'Tools' },
        { href: '/pay', label: 'Pay Online' },
        { href: '/about', label: 'About Us' },
        { href: '/contact', label: 'Contact' },
    ];
    const linksHtml = navItems
        .map(item => {
        const isActive = item.href === '/'
            ? activePath === '/'
            : activePath.startsWith(item.href);
        return `<a href="${item.href}" class="px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${isActive ? 'text-primary font-bold bg-primary/10' : 'text-slate-700 hover:text-navy hover:bg-slate-100'}">${escapeHtml(item.label)}</a>`;
    })
        .join('');
    return `
    <header class="fixed top-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200">
      <div class="max-w-[1440px] mx-auto px-4 sm:px-6 h-[72px] flex items-center justify-between gap-4">
        <a href="/" class="flex items-center gap-3 shrink-0" aria-label="India Cyber Cafe Home">
          <img src="${DEFAULT_ICC_IMAGE}" alt="India Cyber Cafe Logo" class="w-10 h-10 object-contain rounded-lg" width="40" height="40" />
          <div class="flex flex-col">
            <span class="font-extrabold text-navy text-base sm:text-lg leading-tight tracking-tight">India Cyber Cafe</span>
            <span class="text-[11px] text-slate-500 font-medium">Digital Services &amp; CSC Portal</span>
          </div>
        </a>
        <nav class="hidden md:flex items-center gap-1" aria-label="Main Navigation">
          ${linksHtml}
        </nav>
        <div class="flex items-center gap-2">
          <a href="/login" class="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-primary text-white hover:bg-primary-dark transition-all shadow-sm">
            Sign In / Login
          </a>
        </div>
      </div>
    </header>
  `;
}
function renderBreadcrumbs(crumbs) {
    const itemsHtml = crumbs
        .map((crumb, idx) => {
        const isLast = idx === crumbs.length - 1;
        if (isLast || !crumb.href) {
            return `<li class="font-semibold text-navy truncate" aria-current="page">${escapeHtml(crumb.label)}</li>`;
        }
        return `
        <li>
          <a href="${crumb.href}" class="text-slate-500 hover:text-primary transition-colors">${escapeHtml(crumb.label)}</a>
        </li>
        <li class="text-slate-400 select-none" aria-hidden="true">/</li>
      `;
    })
        .join('');
    return `
    <nav aria-label="Breadcrumb" class="mb-6 py-2 px-1">
      <ol class="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-slate-600">
        ${itemsHtml}
      </ol>
    </nav>
  `;
}
function renderFooter() {
    return `
    <footer class="mt-20 border-t border-slate-200 bg-slate-900 text-slate-300">
      <div class="max-w-[1440px] mx-auto px-4 sm:px-6 py-12 lg:py-16">
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
          <div class="space-y-4">
            <div class="flex items-center gap-3">
              <span class="text-lg font-bold text-white">India Cyber Cafe</span>
            </div>
            <p class="text-xs text-slate-400 leading-relaxed">
              Your trusted digital partner for government forms, CSC applications, PAN card, Aadhaar UCL, smart PVC cards, and official document assistance.
            </p>
            <div class="text-xs text-slate-400 space-y-1">
              <p>📍 Jobgarh, Singrauli Madhya Pradesh 486886, India</p>
              <p>📞 +91 9203251821</p>
              <p>✉️ icc@indiacybercafe.com</p>
              <p>🕒 Mon–Sat: 09:00 AM – 08:00 PM</p>
            </div>
          </div>
          <div>
            <h3 class="text-sm font-semibold text-white uppercase tracking-wider mb-4">Digital Services</h3>
            <ul class="space-y-2 text-xs">
              <li><a href="/services" class="hover:text-white transition-colors">All Services Catalog</a></li>
              <li><a href="/services/pan-card" class="hover:text-white transition-colors">PAN Card Services</a></li>
              <li><a href="/services/aadhaar-ucl-opretor" class="hover:text-white transition-colors">Aadhaar UCL Operator</a></li>
              <li><a href="/price-list" class="hover:text-white transition-colors">Official Service Rates &amp; Fees</a></li>
              <li><a href="/forms-documents" class="hover:text-white transition-colors">Free PDF Form Downloads</a></li>
              <li><a href="/tools" class="hover:text-white transition-colors">Free PDF &amp; Image Tools</a></li>
            </ul>
          </div>
          <div>
            <h3 class="text-sm font-semibold text-white uppercase tracking-wider mb-4">Store &amp; Payments</h3>
            <ul class="space-y-2 text-xs">
              <li><a href="/store" class="hover:text-white transition-colors">ICC Online Store</a></li>
              <li><a href="/store/t-shirts" class="hover:text-white transition-colors">Custom Printed T-Shirts</a></li>
              <li><a href="/store/medical-books-pdf-guides" class="hover:text-white transition-colors">Medical Reference Books</a></li>
              <li><a href="/pay" class="hover:text-white transition-colors">Online Payment (Pay by Link)</a></li>
              <li><a href="/privacy-request" class="hover:text-white transition-colors">Grievance &amp; Privacy Portal</a></li>
            </ul>
          </div>
          <div>
            <h3 class="text-sm font-semibold text-white uppercase tracking-wider mb-4">Legal &amp; Compliance</h3>
            <ul class="space-y-2 text-xs">
              <li><a href="/about" class="hover:text-white transition-colors">About Us</a></li>
              <li><a href="/contact" class="hover:text-white transition-colors">Contact &amp; Grievance Officer</a></li>
              <li><a href="/legal/terms" class="hover:text-white transition-colors">Terms &amp; Conditions</a></li>
              <li><a href="/legal/privacy" class="hover:text-white transition-colors">Privacy Notice (DPDP Act)</a></li>
              <li><a href="/legal/refund" class="hover:text-white transition-colors">Refund &amp; Cancellation Policy</a></li>
              <li><a href="/legal/disclaimer" class="hover:text-white transition-colors">Non-Affiliation Disclaimer</a></li>
            </ul>
          </div>
        </div>
        <div class="mt-12 pt-6 border-t border-slate-800 flex items-center justify-center text-center text-xs text-slate-500">
          <p class="text-center">© 2026 India Cyber Cafe. All rights reserved. Managed with strict consumer protection &amp; DPDP 2023 compliance.</p>
        </div>
      </div>
    </footer>
  `;
}
export function renderUniversalPage(rawPath, baseUrl = PRODUCTION_DOMAIN, appRoot) {
    const cleanPath = (rawPath || '/').split('?')[0].replace(/\/+$/, '') || '/';
    const rootUrl = baseUrl.replace(/\/+$/, '');
    const data = getPublicData(appRoot);
    const headerHtml = renderHeader(cleanPath);
    const footerHtml = renderFooter();
    // Helper for assembling full page
    const buildResult = (status, title, description, canonicalPath, bodyContentHtml, options = {}) => {
        const safeTitle = escapeHtml(buildSeoTitle(title));
        const safeDesc = escapeHtml(status === 200
            ? buildSeoDescription(description, 'Apply online for government services, CSC forms and documents with India Cyber Cafe - fast, secure and reliable')
            : cleanText(description));
        const canonicalUrl = canonicalPath === '/' ? `${rootUrl}/` : `${rootUrl}${canonicalPath}`;
        // Page-specific share image goes through the optimiser (1200x630 JPEG) so WhatsApp shows it.
        const safeImage = escapeHtml(options.image ? buildOgImageUrl(rootUrl, options.image) : DEFAULT_ICC_IMAGE);
        const robots = options.robots || (status === 200 ? 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1' : 'noindex, nofollow');
        const ogType = options.ogType || 'website';
        const initialDataScript = options.omitInitialData
            ? ''
            : `<script>window.__INITIAL_DATA__ = ${safeJsonForHtml(data)};</script>`;
        const ldJsonScript = options.structuredData
            ? `<script type="application/ld+json">${safeJsonForHtml(options.structuredData)}</script>`
            : '';
        const rootInnerHtml = `
      <div class="min-h-screen bg-slate-50 flex flex-col">
        ${headerHtml}
        <main class="flex-grow pt-[100px] pb-20 px-[3%] sm:px-[5%] w-full max-w-[1440px] mx-auto">
          ${bodyContentHtml}
        </main>
        ${footerHtml}
      </div>
    `;
        return {
            status,
            is404: Boolean(options.is404 || status === 404),
            metadata: {
                title: safeTitle,
                description: safeDesc,
                canonicalUrl,
                robots,
                ogType,
                image: safeImage,
            },
            html: `
        <!-- SSR METADATA INJECTION -->
        <!-- TITLE: ${safeTitle} -->
        <!-- DESC: ${safeDesc} -->
        <!-- CANONICAL: ${canonicalUrl} -->
        <!-- ROBOTS: ${robots} -->
        <!-- OG_TYPE: ${ogType} -->
        <!-- OG_IMAGE: ${safeImage} -->
        ${ldJsonScript}
        ${initialDataScript}
        <div id="ssr-root-replacement">${rootInnerHtml}</div>
      `,
        };
    };
    // 1. HOMEPAGE
    if (cleanPath === '/') {
        const popularServices = data.services.slice(0, 3);
        const popularProducts = data.products.filter(p => p.inStock).slice(0, 3);
        const servicesGridHtml = popularServices
            .map(s => `
        <a href="/services/${escapeHtml(s.id)}" class="card group cursor-pointer p-4 sm:p-6 block">
          <div class="flex items-center justify-center mx-auto mb-3 sm:mb-4 transition-all ${s.icon && s.icon.startsWith('http')
            ? 'w-full h-40 sm:h-48 rounded-xl border border-slate-200 overflow-hidden'
            : 'w-12 h-12 sm:w-16 sm:h-16 bg-gradient-to-br from-primary/10 to-navy/10 rounded-full group-hover:rotate-12 overflow-hidden'}">
            ${s.icon && s.icon.startsWith('http')
            ? `<img src="${escapeHtml(s.icon)}" alt="${escapeHtml(s.name)}" class="w-full h-full object-cover" width="200" height="200" loading="lazy" />`
            : `<span class="text-primary font-bold text-lg">⚡</span>`}
          </div>
          <h3 class="text-base sm:text-lg font-bold text-navy mb-1">${escapeHtml(s.name)}</h3>
          <p class="text-slate-500 text-[10px] sm:text-xs line-clamp-2">${escapeHtml(cleanText(s.description, 130))}</p>
        </a>
      `)
            .join('');
        const productsGridHtml = popularProducts
            .map(p => `
        <a href="/store/${escapeHtml(p.category)}/${escapeHtml(productUrlSlug(p))}" class="group cursor-pointer bg-white rounded-xl sm:rounded-2xl overflow-hidden border border-slate-200 hover:border-primary hover:shadow-lg transition-all block">
          <div class="relative aspect-square overflow-hidden bg-slate-100">
            ${p.images && p.images[0]
            ? `<img src="${escapeHtml(p.images[0])}" alt="${escapeHtml(p.name)}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" width="300" height="300" loading="lazy" />`
            : `<span class="text-3xl">📦</span>`}
            ${p.discountedPrice && p.price > p.discountedPrice
            ? `<div class="absolute top-2 right-2 bg-red-500 text-white px-2 sm:px-3 py-1 rounded-full text-xs sm:text-sm font-bold">${Math.round(((p.price - p.discountedPrice) / p.price) * 100)}% OFF</div>`
            : ''}
          </div>
          <div class="p-3 sm:p-4">
            <h3 class="text-xs sm:text-sm font-bold text-navy mb-1 sm:mb-2 line-clamp-2 group-hover:text-primary transition-colors">${escapeHtml(p.name)}</h3>
            <p class="text-[9px] sm:text-xs text-slate-500 mb-2 sm:mb-3 line-clamp-1">${escapeHtml(cleanText(p.shortDescription, 80))}</p>
            <div class="flex items-center gap-2">
              <span class="text-xs sm:text-sm font-bold text-navy">₹${p.discountedPrice || p.price}</span>
              ${p.discountedPrice && p.price > p.discountedPrice ? `<span class="text-[8px] sm:text-[9px] text-slate-400 line-through">₹${p.price}</span>` : ''}
            </div>
          </div>
        </a>
      `)
            .join('');
        const bodyHtml = `
      <div class="space-y-8 sm:space-y-12">
        <!-- Hero Section -->
        <section class="bg-white p-6 sm:p-10 lg:p-12 rounded-3xl shadow-xl flex flex-col md:flex-row items-center justify-between gap-6 md:gap-10 border border-slate-100">
          <div class="flex-1 space-y-3 sm:space-y-5 text-center md:text-left">
            <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">
              <span class="w-2 h-2 rounded-full bg-emerald-500"></span> Verified CSC &amp; Digital Seva Portal
            </span>
            <h1 class="text-3xl sm:text-4xl lg:text-5xl font-extrabold text-navy leading-tight">
              India Cyber Cafe <br />
              <span class="text-primary">Digital Seva Simplified</span>
            </h1>
            <p class="text-sm sm:text-base lg:text-lg text-slate-600 max-w-md mx-auto md:mx-0">
              Apply for Government Services, Jobs &amp; Documents online with India&#039;s trusted digital partner. Fast, secure, and reliable digital solutions.
            </p>
            <div class="flex flex-col sm:flex-row flex-wrap gap-3 justify-center md:justify-start pt-2">
              <a href="/services" class="btn-primary text-sm sm:text-base px-6 sm:px-8 py-2.5 sm:py-3 text-center inline-block">Apply Now</a>
              <a href="/track" class="btn-outline text-sm sm:text-base px-6 sm:px-8 py-2.5 sm:py-3 text-center inline-block">Track Status</a>
              <a href="/price-list" class="btn-outline text-sm sm:text-base px-6 sm:px-8 py-2.5 sm:py-3 text-center inline-block">Price List</a>
            </div>
          </div>
          <div class="hidden md:flex items-center justify-center shrink-0 w-[280px] h-[280px] bg-gradient-to-br from-primary/5 to-navy/5 rounded-3xl p-6 text-center">
            <div class="space-y-3">
              <div class="w-20 h-20 mx-auto rounded-2xl bg-white shadow-md flex items-center justify-center text-4xl">🏛️</div>
              <div class="font-extrabold text-navy text-lg">One-Stop Digital Hub</div>
              <p class="text-xs text-slate-500">Government forms, PVC cards &amp; verified legal assistance</p>
            </div>
          </div>
        </section>

        <!-- Stats Section -->
        <section class="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          <div class="bg-white p-4 sm:p-8 rounded-2xl text-center shadow-md border-t-4 border-primary">
            <h3 class="text-xl sm:text-3xl font-bold text-navy mb-1">12645+</h3>
            <p class="text-[10px] sm:text-sm text-slate-500 font-medium uppercase tracking-wider">Active Users</p>
          </div>
          <div class="bg-white p-4 sm:p-8 rounded-2xl text-center shadow-md border-t-4 border-primary">
            <h3 class="text-xl sm:text-3xl font-bold text-navy mb-1">88468+</h3>
            <p class="text-[10px] sm:text-sm text-slate-500 font-medium uppercase tracking-wider">Applications</p>
          </div>
          <div class="bg-white p-4 sm:p-8 rounded-2xl text-center shadow-md border-t-4 border-primary">
            <h3 class="text-xl sm:text-3xl font-bold text-navy mb-1">24/7</h3>
            <p class="text-[10px] sm:text-sm text-slate-500 font-medium uppercase tracking-wider">Support</p>
          </div>
          <div class="bg-white p-4 sm:p-8 rounded-2xl text-center shadow-md border-t-4 border-primary">
            <h3 class="text-xl sm:text-3xl font-bold text-navy mb-1">4.9/5</h3>
            <p class="text-[10px] sm:text-sm text-slate-500 font-medium uppercase tracking-wider">Rating</p>
          </div>
        </section>

        <!-- Popular Services Section -->
        <section class="space-y-6 sm:space-y-8">
          <div class="text-center space-y-3 sm:space-y-4">
            <h2 class="text-2xl sm:text-3xl font-bold text-navy">Popular Services</h2>
            <p class="text-sm sm:text-base text-slate-600">Online form application assistance with verified checklists</p>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
            ${servicesGridHtml}
          </div>
          <div class="text-center">
            <a href="/services" class="btn-primary inline-block">View All Services →</a>
          </div>
        </section>

        <!-- Features Section (Why Choose Us) -->
        <section class="space-y-6 sm:space-y-10">
          <h2 class="text-2xl sm:text-3xl font-bold text-navy text-center">Why Choose Us?</h2>
          <div class="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-6 lg:gap-8">
            <div class="bg-white p-4 sm:p-6 lg:p-10 rounded-2xl text-center shadow-md border-t-4 border-primary">
              <h3 class="text-sm sm:text-base lg:text-xl font-bold text-navy mb-1 sm:mb-2">100% Secure</h3>
              <p class="text-[10px] sm:text-sm text-slate-600">Encrypted &amp; protected data under DPDP Act</p>
            </div>
            <div class="bg-white p-4 sm:p-6 lg:p-10 rounded-2xl text-center shadow-md border-t-4 border-primary">
              <h3 class="text-sm sm:text-base lg:text-xl font-bold text-navy mb-1 sm:mb-2">Lightning Fast</h3>
              <p class="text-[10px] sm:text-sm text-slate-600">Instant application processing &amp; tracking</p>
            </div>
            <div class="bg-white p-4 sm:p-6 lg:p-10 rounded-2xl text-center shadow-md border-t-4 border-primary">
              <h3 class="text-sm sm:text-base lg:text-xl font-bold text-navy mb-1 sm:mb-2">Mobile Friendly</h3>
              <p class="text-[10px] sm:text-sm text-slate-600">Access documents anywhere on phone or tablet</p>
            </div>
            <div class="bg-white p-4 sm:p-6 lg:p-10 rounded-2xl text-center shadow-md border-t-4 border-primary">
              <h3 class="text-sm sm:text-base lg:text-xl font-bold text-navy mb-1 sm:mb-2">Expert Support</h3>
              <p class="text-[10px] sm:text-sm text-slate-600">Dedicated assistance via phone and WhatsApp</p>
            </div>
            <div class="bg-white p-4 sm:p-6 lg:p-10 rounded-2xl text-center shadow-md border-t-4 border-primary">
              <h3 class="text-sm sm:text-base lg:text-xl font-bold text-navy mb-1 sm:mb-2">Easy Process</h3>
              <p class="text-[10px] sm:text-sm text-slate-600">Simple 3-step digital application flow</p>
            </div>
            <div class="bg-white p-4 sm:p-6 lg:p-10 rounded-2xl text-center shadow-md border-t-4 border-primary">
              <h3 class="text-sm sm:text-base lg:text-xl font-bold text-navy mb-1 sm:mb-2">Real-time Updates</h3>
              <p class="text-[10px] sm:text-sm text-slate-600">Instant SMS, portal and tracking alerts</p>
            </div>
          </div>
        </section>

        <!-- Popular Products Section -->
        <section class="space-y-6 sm:space-y-8">
          <div class="text-center space-y-3 sm:space-y-4">
            <h2 class="text-2xl sm:text-3xl font-bold text-navy">Popular Products</h2>
            <p class="text-sm sm:text-base text-slate-600">Premium prints &amp; supplies with custom options</p>
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-5 lg:gap-6">
            ${productsGridHtml}
          </div>
          <div class="text-center">
            <a href="/store" class="btn-primary inline-block">Explore Store →</a>
          </div>
        </section>

        <!-- Forms & Documents CTA -->
        <section class="rounded-3xl border border-primary/20 bg-white px-6 py-8 shadow-sm sm:px-10 lg:px-14">
          <div class="flex flex-col items-center justify-between gap-6 text-center md:flex-row md:text-left">
            <div class="max-w-3xl">
              <p class="text-xs font-black uppercase tracking-[0.24em] text-primary">Forms &amp; Documents</p>
              <p class="mt-3 text-sm font-medium leading-relaxed text-slate-600 sm:text-base lg:text-lg">
                If you need any forms or documents, visit our Forms &amp; Documents page for free verified original formats.
              </p>
            </div>
            <a href="/forms-documents" class="btn-primary whitespace-nowrap px-7 py-3 text-sm sm:text-base inline-block">
              View Forms &amp; Documents
            </a>
          </div>
        </section>
      </div>
    `;
        return buildResult(200, DEFAULT_ICC_TITLE, DEFAULT_ICC_DESC, '/', bodyHtml, {
            ogType: 'website',
            image: DEFAULT_ICC_IMAGE,
            structuredData: {
                '@context': 'https://schema.org',
                '@graph': [
                    {
                        '@type': 'WebSite',
                        '@id': `${rootUrl}/#website`,
                        url: `${rootUrl}/`,
                        name: 'India Cyber Cafe',
                        description: DEFAULT_ICC_DESC,
                        publisher: {
                            '@id': `${rootUrl}/#organization`,
                        },
                        potentialAction: {
                            '@type': 'SearchAction',
                            target: `${rootUrl}/services?q={search_term_string}`,
                            'query-input': 'required name=search_term_string',
                        },
                    },
                    {
                        '@type': 'Organization',
                        '@id': `${rootUrl}/#organization`,
                        name: 'India Cyber Cafe',
                        url: `${rootUrl}/`,
                        logo: DEFAULT_ICC_IMAGE,
                        description: 'Your trusted partner for digital government forms, CSC applications, and citizen services in India.',
                        contactPoint: {
                            '@type': 'ContactPoint',
                            telephone: '+91-9203251821',
                            contactType: 'customer service',
                            areaServed: 'IN',
                            availableLanguage: ['en', 'hi'],
                        },
                    },
                    (() => {
                        const { '@context': _ctx, ...localBusiness } = buildLocalBusinessStructuredData();
                        return localBusiness;
                    })(),
                ],
            },
        });
    }
    // 2. SERVICES CATALOG (/services)
    if (cleanPath === '/services') {
        const breadcrumbs = [{ label: 'Home', href: '/' }, { label: 'Services' }];
        const servicesCards = data.services
            .map(s => {
            const subservicesList = (s.subservices || [])
                .map(ss => `
            <a href="/services/${escapeHtml(s.id)}/${slugify(ss.name)}" class="text-xs text-slate-700 bg-slate-100 hover:bg-primary/10 hover:text-primary px-2.5 py-1 rounded-md transition-colors">
              ${escapeHtml(ss.name)} ${ss.charge ? `(₹${ss.charge})` : ''}
            </a>
          `)
                .join('');
            return `
          <article class="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm hover:shadow-md transition-all space-y-4">
            <div class="flex items-start gap-4">
              <div class="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center shrink-0 overflow-hidden">
                ${s.icon && s.icon.startsWith('http')
                ? `<img src="${escapeHtml(s.icon)}" alt="${escapeHtml(s.name)}" class="w-10 h-10 object-contain" width="40" height="40" loading="lazy" />`
                : `<span class="text-2xl text-primary font-bold">📄</span>`}
              </div>
              <div class="flex-grow">
                <h2 class="text-lg sm:text-xl font-bold text-navy">
                  <a href="/services/${escapeHtml(s.id)}" class="hover:text-primary transition-colors">${escapeHtml(s.name)}</a>
                </h2>
                <p class="text-xs sm:text-sm text-slate-600 mt-1 line-clamp-2">${escapeHtml(cleanText(s.description, 140))}</p>
              </div>
            </div>
            ${subservicesList
                ? `<div class="space-y-1.5 pt-2 border-t border-slate-100">
                    <span class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Sub-Services Available:</span>
                    <div class="flex flex-wrap gap-1.5">${subservicesList}</div>
                  </div>`
                : ''}
            <div class="pt-3 border-t border-slate-100 flex items-center justify-between">
              <span class="text-xs font-medium text-slate-500">${(s.subservices || []).length} Options Available</span>
              <a href="/services/${escapeHtml(s.id)}" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-primary text-white hover:bg-primary-dark transition-colors">
                Apply Online →
              </a>
            </div>
          </article>
        `;
        })
            .join('');
        const bodyHtml = `
      <div class="space-y-8">
        ${renderBreadcrumbs(breadcrumbs)}
        <div class="text-center max-w-2xl mx-auto space-y-2">
          <h1 class="text-3xl sm:text-4xl font-extrabold text-navy">All Digital &amp; Government Services</h1>
          <p class="text-xs sm:text-sm text-slate-500">
            Browse ${data.services.length} available service categories. Select a service to see required documents, charges, and online application forms.
          </p>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          ${servicesCards}
        </div>
      </div>
    `;
        return buildResult(200, 'All Digital Services & CSC Online Applications', `Browse all ${data.services.length} government & digital services online at India Cyber Cafe. Apply for PAN card, Aadhaar UCL, Voter ID, Certificates, and CSC forms.`, '/services', bodyHtml, {
            ogType: 'website',
            structuredData: {
                '@context': 'https://schema.org',
                '@type': 'OfferCatalog',
                name: 'India Cyber Cafe Digital Services',
                numberOfItems: data.services.length,
                itemListElement: data.services.map(s => ({
                    '@type': 'Offer',
                    name: s.name,
                    url: `${rootUrl}/services/${s.id}`,
                    description: s.description,
                })),
            },
        });
    }
    // 3. SUB-SERVICE DETAIL / APPLY ROUTE: /services/:serviceId/:subserviceName
    const subserviceMatch = cleanPath.match(/^\/services\/([^/]+)\/([^/]+)$/);
    if (subserviceMatch) {
        const [, serviceId, subserviceParam] = subserviceMatch;
        const service = findService(serviceId, appRoot);
        if (service) {
            const subservice = findSubservice(service, subserviceParam);
            if (subservice) {
                const canonical = `/services/${service.id}/${slugify(subservice.name)}`;
                const breadcrumbs = [
                    { label: 'Home', href: '/' },
                    { label: 'Services', href: '/services' },
                    { label: service.name, href: `/services/${service.id}` },
                    { label: subservice.name },
                ];
                const chargeText = subservice.charge !== undefined ? `₹${subservice.charge}` : 'Market Rate';
                const origChargeText = subservice.originalCharge ? `₹${subservice.originalCharge}` : '';
                const sourceFields = Array.isArray(subservice.fields) && subservice.fields.length > 0
                    ? subservice.fields
                    : (Array.isArray(service.fields) ? service.fields : []);
                const subserviceFaqs = buildSubserviceFaqs({
                    serviceName: service.name,
                    subserviceName: subservice.name,
                    charge: subservice.charge,
                    requiredFields: sourceFields.map((f) => f?.label || f?.name || ''),
                });
                const subserviceDescription = buildSubserviceDescription({
                    serviceName: service.name,
                    subserviceName: subservice.name,
                    charge: subservice.charge,
                });
                const faqHtml = subserviceFaqs
                    .map(faq => `
            <details class="py-3 border-b border-slate-100">
              <summary class="cursor-pointer text-sm sm:text-base font-semibold text-navy">${escapeHtml(faq.question)}</summary>
              <p class="mt-2 text-xs sm:text-sm leading-relaxed text-slate-600">${escapeHtml(faq.answer)}</p>
            </details>`)
                    .join('');
                const fieldsList = sourceFields
                    .map(f => `<li class="flex items-center gap-2"><span class="text-primary font-bold">✓</span> ${escapeHtml(f.label || f.name)} ${f.required ? '<span class="text-rose-500">*</span>' : ''}</li>`)
                    .join('');
                const bodyHtml = `
          <div class="space-y-8 max-w-4xl mx-auto">
            ${renderBreadcrumbs(breadcrumbs)}
            <article class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-10 shadow-sm space-y-8">
              <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 pb-6 border-b border-slate-200">
                <div class="space-y-2">
                  <span class="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary">
                    ${escapeHtml(service.name)} Sub-Service
                  </span>
                  <h1 class="text-2xl sm:text-4xl font-extrabold text-navy">${escapeHtml(subservice.name)}</h1>
                  <p class="text-xs sm:text-sm text-slate-500">Official digital assistance and online submission at India Cyber Cafe.</p>
                </div>
                <div class="bg-slate-50 border border-slate-200 rounded-2xl p-4 sm:text-right shrink-0">
                  <span class="text-xs text-slate-500 block">Service Fee / Charge</span>
                  <div class="flex items-baseline gap-2">
                    <span class="text-2xl sm:text-3xl font-extrabold text-navy">${chargeText}</span>
                    ${origChargeText ? `<span class="text-xs text-slate-400 line-through">${origChargeText}</span>` : ''}
                  </div>
                  <span class="text-[11px] text-emerald-600 font-semibold block mt-0.5">Includes Verification &amp; Filing</span>
                </div>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-2 gap-8">
                <section class="space-y-4">
                  <h2 class="text-lg font-bold text-navy flex items-center gap-2">
                    <span class="w-2 h-5 bg-primary rounded-full"></span>
                    Required Information &amp; Documents
                  </h2>
                  <p class="text-xs sm:text-sm text-slate-600">Please prepare the following details before proceeding with application submission:</p>
                  <ul class="text-xs sm:text-sm space-y-2 text-slate-700 bg-slate-50 p-4 rounded-xl border border-slate-100">
                    ${fieldsList || '<li>Standard Identity Proof (Aadhaar / Voter ID / PAN)</li><li>Address Proof</li><li>Active Mobile Number &amp; Email</li>'}
                  </ul>
                </section>
                <section class="space-y-4">
                  <h2 class="text-lg font-bold text-navy flex items-center gap-2">
                    <span class="w-2 h-5 bg-primary rounded-full"></span>
                    Service Highlights
                  </h2>
                  <div class="space-y-3 text-xs sm:text-sm text-slate-600">
                    <div class="p-3 rounded-xl border border-slate-100 bg-white">
                      <strong>⚡ Turnaround Time:</strong> Fast processing, verified within 24–48 hours.
                    </div>
                    <div class="p-3 rounded-xl border border-slate-100 bg-white">
                      <strong>🛡️ Data Protection:</strong> Compliant with DPDP Act 2023. No unauthorized storage.
                    </div>
                    <div class="p-3 rounded-xl border border-slate-100 bg-white">
                      <strong>📞 Tracking:</strong> Application acknowledgment receipt provided immediately upon completion.
                    </div>
                  </div>
                </section>
              </div>

              <div class="pt-6 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4">
                <a href="/services/${escapeHtml(service.id)}" class="text-xs sm:text-sm text-slate-600 hover:text-navy font-semibold">
                  ← Back to ${escapeHtml(service.name)}
                </a>
                <a href="${escapeHtml(canonical)}" class="w-full sm:w-auto px-6 py-3 rounded-xl font-bold text-sm bg-primary text-white hover:bg-primary-dark transition-all text-center shadow-md">
                  Fill Application Form (${chargeText})
                </a>
              </div>
            </article>
            <section class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm" aria-labelledby="subservice-faq-heading">
              <h2 id="subservice-faq-heading" class="text-lg sm:text-xl font-bold text-navy mb-1">${escapeHtml(subservice.name)}: FAQs</h2>
              <p class="text-xs sm:text-sm text-slate-500 mb-4">अक्सर पूछे जाने वाले सवाल</p>
              ${faqHtml}
            </section>
          </div>
        `;
                const subserviceImage = pickShareImage(subservice.image) || pickShareImage(service.icon);
                return buildResult(200, `${subservice.name} - ${service.name}`, subserviceDescription, canonical, bodyHtml, {
                    ogType: 'article',
                    image: subserviceImage,
                    structuredData: [{
                            '@context': 'https://schema.org',
                            '@type': 'Service',
                            name: `${subservice.name} (${service.name})`,
                            description: subserviceDescription,
                            ...(subserviceImage ? { image: subserviceImage } : {}),
                            provider: {
                                '@type': 'LocalBusiness',
                                name: 'India Cyber Cafe',
                                url: rootUrl,
                            },
                            offers: {
                                '@type': 'Offer',
                                price: subservice.charge || 0,
                                priceCurrency: 'INR',
                                url: `${rootUrl}${canonical}`,
                            },
                        }, buildFaqStructuredData(subserviceFaqs)],
                });
            }
        }
    }
    // 4. SERVICE DETAIL ROUTE: /services/:serviceId
    const serviceDetailMatch = cleanPath.match(/^\/services\/([^/]+)$/);
    if (serviceDetailMatch) {
        const [, serviceId] = serviceDetailMatch;
        const service = findService(serviceId, appRoot);
        if (service) {
            const canonical = `/services/${service.id}`;
            const breadcrumbs = [
                { label: 'Home', href: '/' },
                { label: 'Services', href: '/services' },
                { label: service.name },
            ];
            const subservicesHtml = (service.subservices || [])
                .map(ss => `
          <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:shadow-md transition-all flex flex-col justify-between">
            <div>
              <div class="flex items-center justify-between gap-2 mb-2">
                <h3 class="text-base font-bold text-navy">${escapeHtml(ss.name)}</h3>
                <span class="text-sm font-extrabold text-primary">₹${ss.charge || 0}</span>
              </div>
              <p class="text-xs text-slate-500 mb-4">Official application assistance, data entry &amp; online submission.</p>
            </div>
            <a href="/services/${escapeHtml(service.id)}/${slugify(ss.name)}" class="text-xs font-bold text-primary hover:underline text-right block">
              Apply for ${escapeHtml(ss.name)} →
            </a>
          </div>
        `)
                .join('');
            const bodyHtml = `
        <div class="space-y-8 max-w-5xl mx-auto">
          ${renderBreadcrumbs(breadcrumbs)}
          <header class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-10 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div class="flex items-start gap-5">
              <div class="w-16 h-16 rounded-2xl bg-primary/10 flex items-center justify-center shrink-0 overflow-hidden">
                ${service.icon && service.icon.startsWith('http')
                ? `<img src="${escapeHtml(service.icon)}" alt="${escapeHtml(service.name)}" class="w-12 h-12 object-contain" width="48" height="48" />`
                : `<span class="text-3xl text-primary font-bold">📄</span>`}
              </div>
              <div>
                <h1 class="text-2xl sm:text-3xl font-extrabold text-navy">${escapeHtml(service.name)}</h1>
                <p class="text-xs sm:text-sm text-slate-600 mt-2 leading-relaxed max-w-2xl">${escapeHtml(service.description)}</p>
              </div>
            </div>
            <div class="shrink-0 bg-slate-50 border border-slate-200 rounded-2xl p-4 text-center">
              <span class="text-xs text-slate-500 block">Available Options</span>
              <span class="text-2xl font-extrabold text-navy">${(service.subservices || []).length}</span>
              <span class="text-[11px] text-slate-400 block">Sub-services</span>
            </div>
          </header>

          <section class="space-y-4">
            <h2 class="text-xl font-bold text-navy">Select a Sub-Service to Apply</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              ${subservicesHtml || '<p class="text-slate-500 text-sm">No subservices currently listed.</p>'}
            </div>
          </section>

          <section class="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 space-y-4">
            <h2 class="text-lg font-bold text-navy">General Requirements &amp; Process</h2>
            <div class="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs sm:text-sm text-slate-600">
              <div class="space-y-1">
                <strong>1. Submit Details:</strong> Choose your desired sub-service and fill in the required applicant information.
              </div>
              <div class="space-y-1">
                <strong>2. Document Check:</strong> Our operators verify your uploaded documents for compliance with portal rules.
              </div>
              <div class="space-y-1">
                <strong>3. Receipt &amp; Status:</strong> Receive your official government acknowledgment receipt and track status online.
              </div>
            </div>
          </section>
        </div>
      `;
            const serviceImage = pickShareImage(service.icon);
            return buildResult(200, `${service.name} Apply Online - Charges & Documents`, `Apply online for ${service.name} at India Cyber Cafe. ${cleanText(service.description, 140)} ${(service.subservices || []).length} sub-services available.`, canonical, bodyHtml, {
                ogType: 'article',
                image: serviceImage,
                structuredData: {
                    '@context': 'https://schema.org',
                    '@type': 'Service',
                    name: service.name,
                    description: service.description,
                    ...(serviceImage ? { image: serviceImage } : {}),
                    provider: {
                        '@type': 'LocalBusiness',
                        name: 'India Cyber Cafe',
                        url: rootUrl,
                    },
                },
            });
        }
    }
    // 5. PRICE LIST (/price-list)
    if (cleanPath === '/price-list') {
        const breadcrumbs = [{ label: 'Home', href: '/' }, { label: 'Price List' }];
        const serviceRows = data.services
            .flatMap(s => (s.subservices || []).map(ss => `
          <tr class="border-b border-slate-100 hover:bg-slate-50/80 transition-colors">
            <td class="py-3 px-4 text-xs sm:text-sm font-semibold text-navy">
              <a href="/services/${escapeHtml(s.id)}" class="hover:text-primary">${escapeHtml(s.name)}</a>
            </td>
            <td class="py-3 px-4 text-xs sm:text-sm text-slate-700">
              <a href="/services/${escapeHtml(s.id)}/${slugify(ss.name)}" class="hover:text-primary font-medium">${escapeHtml(ss.name)}</a>
            </td>
            <td class="py-3 px-4 text-xs sm:text-sm font-extrabold text-navy">
              ₹${ss.charge || 0}
            </td>
            <td class="py-3 px-4 text-xs text-slate-400">
              ${ss.originalCharge ? `₹${ss.originalCharge}` : '—'}
            </td>
            <td class="py-3 px-4 text-xs sm:text-sm text-right">
              <a href="/services/${escapeHtml(s.id)}/${slugify(ss.name)}" class="text-xs font-bold text-primary hover:underline">Apply →</a>
            </td>
          </tr>
        `))
            .join('');
        const productRows = data.products
            .map(p => `
        <tr class="border-b border-slate-100 hover:bg-slate-50/80 transition-colors">
          <td class="py-3 px-4 text-xs sm:text-sm font-semibold text-navy">
            <a href="/store/${escapeHtml(p.category)}/${escapeHtml(productUrlSlug(p))}" class="hover:text-primary">${escapeHtml(p.name)}</a>
          </td>
          <td class="py-3 px-4 text-xs sm:text-sm text-slate-500 capitalize">
            ${escapeHtml(p.category.replace(/-/g, ' '))}
          </td>
          <td class="py-3 px-4 text-xs sm:text-sm font-extrabold text-navy">
            ₹${p.discountedPrice || p.price}
          </td>
          <td class="py-3 px-4 text-xs text-slate-400">
            ${p.discountedPrice && p.price > p.discountedPrice ? `₹${p.price}` : '—'}
          </td>
          <td class="py-3 px-4 text-xs sm:text-sm text-right">
            <a href="/store/${escapeHtml(p.category)}/${escapeHtml(productUrlSlug(p))}" class="text-xs font-bold text-primary hover:underline">View →</a>
          </td>
        </tr>
      `)
            .join('');
        const bodyHtml = `
      <div class="space-y-8 max-w-5xl mx-auto">
        ${renderBreadcrumbs(breadcrumbs)}
        <div class="text-center max-w-2xl mx-auto space-y-2">
          <h1 class="text-3xl sm:text-4xl font-extrabold text-navy">Official Price List &amp; Service Charges</h1>
          <p class="text-xs sm:text-sm text-slate-500">
            Complete transparent rate card for all government forms, online applications, PVC card printing, and store items.
          </p>
        </div>

        <section class="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden space-y-4 p-6 sm:p-8">
          <h2 class="text-xl font-bold text-navy">Digital Services &amp; Government Applications</h2>
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse">
              <thead>
                <tr class="border-b border-slate-200 text-xs font-bold text-slate-500 uppercase tracking-wider bg-slate-50">
                  <th class="py-3 px-4">Service</th>
                  <th class="py-3 px-4">Sub-Service</th>
                  <th class="py-3 px-4">Portal Charge</th>
                  <th class="py-3 px-4">Regular Charge</th>
                  <th class="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                ${serviceRows}
              </tbody>
            </table>
          </div>
        </section>

        <section class="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden space-y-4 p-6 sm:p-8">
          <h2 class="text-xl font-bold text-navy">Store Products &amp; PVC Smart Cards</h2>
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse">
              <thead>
                <tr class="border-b border-slate-200 text-xs font-bold text-slate-500 uppercase tracking-wider bg-slate-50">
                  <th class="py-3 px-4">Product Name</th>
                  <th class="py-3 px-4">Category</th>
                  <th class="py-3 px-4">Price</th>
                  <th class="py-3 px-4">MRP</th>
                  <th class="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                ${productRows}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;
        return buildResult(200, 'Price List - Services, Subservices & Products | India Cyber Cafe', 'Transparent price list and service charges for all government applications, online forms, PVC smart cards, and print products at India Cyber Cafe.', '/price-list', bodyHtml, {
            ogType: 'website',
            structuredData: {
                '@context': 'https://schema.org',
                '@type': 'OfferCatalog',
                name: 'India Cyber Cafe Price List',
                itemListElement: [
                    ...data.services.flatMap(s => (s.subservices || []).map(ss => ({
                        '@type': 'Offer',
                        name: `${s.name} - ${ss.name}`,
                        price: ss.charge || 0,
                        priceCurrency: 'INR',
                        url: `${rootUrl}/services/${s.id}/${slugify(ss.name)}`,
                    }))),
                    ...data.products.map(p => ({
                        '@type': 'Offer',
                        name: p.name,
                        price: p.discountedPrice || p.price,
                        priceCurrency: 'INR',
                        url: `${rootUrl}/store/${p.category}/${productUrlSlug(p)}`,
                    })),
                ],
            },
        });
    }
    // 6. STORE CATALOG (/store and /store/:categoryId)
    const storeCatMatch = cleanPath.match(/^\/store(?:\/([^/]+))?$/);
    if (storeCatMatch && cleanPath !== '/store/order-confirmation') {
        const categoryParam = storeCatMatch[1];
        const category = categoryParam ? findProductCategory(categoryParam, appRoot) : undefined;
        const isCategoryFilter = Boolean(categoryParam && category);
        // If param was supplied but category not found, check if it's product
        if (categoryParam && !category) {
            const product = findProduct(categoryParam, appRoot);
            if (!product) {
                // Unknown category
                return buildResult(404, 'Category Not Found', 'The requested store category does not exist at India Cyber Cafe.', cleanPath, `<div class="text-center py-20 space-y-4">
            <h1 class="text-3xl font-bold text-navy">Store Category Not Found</h1>
            <p class="text-slate-500 text-sm">We could not find the category you requested.</p>
            <a href="/store" class="btn-primary inline-block">Back to Store</a>
          </div>`, { is404: true });
            }
        }
        const filteredProducts = isCategoryFilter
            ? data.products.filter(p => p.category === category.id && p.inStock)
            : data.products.filter(p => p.inStock);
        const categoriesNavHtml = [
            { id: 'all', name: 'All Products', href: '/store' },
            ...data.productCategories.map(c => ({ id: c.id, name: c.name, href: `/store/${c.id}` })),
        ]
            .map(c => `
        <a href="${c.href}" class="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all ${(isCategoryFilter && category.id === c.id) || (!isCategoryFilter && c.id === 'all')
            ? 'bg-primary text-white shadow-sm'
            : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'}">${escapeHtml(c.name)}</a>
      `)
            .join('');
        const productCardsHtml = filteredProducts
            .map(p => `
        <article class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:shadow-md transition-all flex flex-col justify-between">
          <div>
            <div class="aspect-square rounded-xl bg-slate-100 mb-4 overflow-hidden flex items-center justify-center">
              ${p.images && p.images[0]
            ? `<img src="${escapeHtml(p.images[0])}" alt="${escapeHtml(p.name)}" class="w-full h-full object-cover" width="300" height="300" loading="lazy" />`
            : `<span class="text-3xl">📦</span>`}
            </div>
            <span class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">${escapeHtml(p.category.replace(/-/g, ' '))}</span>
            <h2 class="text-sm sm:text-base font-bold text-navy mb-1 line-clamp-2">
              <a href="/store/${escapeHtml(p.category)}/${escapeHtml(productUrlSlug(p))}" class="hover:text-primary transition-colors">${escapeHtml(p.name)}</a>
            </h2>
            <p class="text-xs text-slate-500 line-clamp-2 mb-3">${escapeHtml(cleanText(p.shortDescription, 90))}</p>
          </div>
          <div class="pt-3 border-t border-slate-100 flex items-center justify-between">
            <div>
              <span class="text-base font-extrabold text-navy">₹${p.discountedPrice || p.price}</span>
              ${p.discountedPrice && p.price > p.discountedPrice ? `<span class="text-xs text-slate-400 line-through ml-1.5">₹${p.price}</span>` : ''}
            </div>
            <a href="/store/${escapeHtml(p.category)}/${escapeHtml(productUrlSlug(p))}" class="text-xs font-bold text-primary hover:underline">View Product →</a>
          </div>
        </article>
      `)
            .join('');
        const breadcrumbs = [{ label: 'Home', href: '/' }, { label: 'Store', href: '/store' }];
        if (isCategoryFilter) {
            breadcrumbs.push({ label: category.name });
        }
        const bodyHtml = `
      <div class="space-y-8">
        ${renderBreadcrumbs(breadcrumbs)}
        <div class="text-center max-w-2xl mx-auto space-y-2">
          <h1 class="text-3xl sm:text-4xl font-extrabold text-navy">
            ${isCategoryFilter ? escapeHtml(category.name) : 'Online Store — PVC Cards &amp; Supplies'}
          </h1>
          <p class="text-xs sm:text-sm text-slate-500">
            ${isCategoryFilter ? escapeHtml(buildStoreCategoryDescription(category.name, category.description, filteredProducts.length)) : 'Custom printed PVC cards, identity stationery, reference books, and digital guides.'}
          </p>
        </div>
        <div class="flex flex-wrap items-center justify-center gap-2">
          ${categoriesNavHtml}
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
          ${productCardsHtml ||
            `<div class="col-span-full text-center py-12 space-y-3 bg-white rounded-2xl border border-slate-200 p-8 max-w-xl mx-auto">
              <p class="text-slate-800 text-sm font-bold">Products in the ${isCategoryFilter ? escapeHtml(category.name) : 'selected'} category are currently restocking or made-to-order.</p>
              <p class="text-slate-600 text-xs leading-relaxed">India Cyber Cafe provides custom merchandise, CSC operator uniforms, identity cards, and printed stationery. For custom bulk orders, direct inquiries, or assistance, please contact our support desk.</p>
              <div class="pt-2"><a href="/contact" class="inline-block px-5 py-2.5 bg-primary text-white text-xs font-bold rounded-xl hover:bg-primary-dark transition-all shadow-sm">Contact Store Desk</a></div>
            </div>`}
        </div>
      </div>
    `;
        return buildResult(200, isCategoryFilter ? `Buy ${category.name} Online - ICC Store` : 'Online Store - PVC Smart Cards & Printing Products', isCategoryFilter
            ? buildStoreCategoryDescription(category.name, category.description, filteredProducts.length)
            : `Shop custom printed t-shirts, PVC smart cards, biometric devices, medical books and engineering notes PDFs at India Cyber Cafe Store.`, isCategoryFilter ? `/store/${category.id}` : '/store', bodyHtml, {
            robots: isCategoryFilter && filteredProducts.length === 0 ? 'noindex, follow' : undefined,
            image: isCategoryFilter ? pickShareImage(filteredProducts[0]?.images?.[0]) : undefined,
            ogType: 'website',
            structuredData: {
                '@context': 'https://schema.org',
                '@type': 'OfferCatalog',
                name: isCategoryFilter ? category.name : 'India Cyber Cafe Store',
                itemListElement: filteredProducts.map(p => ({
                    '@type': 'Offer',
                    name: p.name,
                    price: p.discountedPrice || p.price,
                    priceCurrency: 'INR',
                    url: `${rootUrl}/store/${p.category}/${productUrlSlug(p)}`,
                })),
            },
        });
    }
    // 7. PRODUCT DETAIL ROUTE: /store/:categoryId/:productId
    const productDetailMatch = cleanPath.match(/^\/store\/([^/]+)\/([^/]+)$/);
    if (productDetailMatch && cleanPath !== '/store/order-confirmation') {
        const [, categoryId, productId] = productDetailMatch;
        const product = findProduct(productId, appRoot) || findProduct(categoryId, appRoot);
        if (product) {
            const canonical = `/store/${product.category}/${productUrlSlug(product)}`;
            const breadcrumbs = [
                { label: 'Home', href: '/' },
                { label: 'Store', href: '/store' },
                { label: product.category, href: `/store/${product.category}` },
                { label: product.name },
            ];
            const price = product.discountedPrice || product.price;
            const mrp = product.price;
            const image = pickShareImage(product.images?.[0]) || DEFAULT_ICC_IMAGE;
            const bodyHtml = `
        <div class="space-y-8 max-w-5xl mx-auto">
          ${renderBreadcrumbs(breadcrumbs)}
          <article class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-10 shadow-sm grid grid-cols-1 md:grid-cols-2 gap-8 lg:gap-12">
            <div>
              <div class="aspect-square rounded-2xl bg-slate-100 overflow-hidden border border-slate-200 flex items-center justify-center">
                <img src="${escapeHtml(image)}" alt="${escapeHtml(product.name)}" class="w-full h-full object-contain p-4" width="500" height="500" loading="eager" />
              </div>
            </div>
            <div class="space-y-6">
              <div class="space-y-2">
                <span class="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary capitalize">
                  ${escapeHtml(product.category.replace(/-/g, ' '))}
                </span>
                <h1 class="text-2xl sm:text-3xl font-extrabold text-navy leading-tight">${escapeHtml(product.name)}</h1>
                <div class="flex items-baseline gap-3 pt-2">
                  <span class="text-3xl font-extrabold text-navy">₹${price}</span>
                  ${product.discountedPrice && mrp > price ? `<span class="text-base text-slate-400 line-through">₹${mrp}</span>` : ''}
                  ${product.discountedPrice && mrp > price ? `<span class="text-xs font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-md">Save ₹${mrp - price}</span>` : ''}
                </div>
              </div>

              <div class="space-y-2 text-xs sm:text-sm text-slate-600 leading-relaxed border-t border-b border-slate-100 py-4">
                <p><strong>Status:</strong> ${product.inStock ? '<span class="text-emerald-600 font-bold">In Stock</span>' : '<span class="text-rose-500 font-bold">Out of Stock</span>'}</p>
                ${product.turnaroundTime ? `<p><strong>Delivery Time:</strong> ${escapeHtml(product.turnaroundTime)}</p>` : ''}
                ${product.deliveryCharges !== undefined ? `<p><strong>Delivery Charges:</strong> ${product.deliveryCharges === 0 ? 'Free Delivery' : `₹${product.deliveryCharges}`}</p>` : ''}
              </div>

              <div class="space-y-3">
                <h2 class="text-sm font-bold text-navy uppercase tracking-wider">Product Description</h2>
                <div class="text-xs sm:text-sm text-slate-600 leading-relaxed whitespace-pre-line">
                  ${escapeHtml(product.longDescription || product.shortDescription || '')}
                </div>
              </div>

              <div class="pt-4 flex flex-col sm:flex-row gap-3">
                <a href="/login?redirect=${encodeURIComponent(canonical)}" class="px-6 py-3.5 rounded-xl font-bold text-sm bg-primary text-white hover:bg-primary-dark transition-all text-center shadow-md">
                  Buy Now — ₹${price}
                </a>
                <a href="/store" class="px-6 py-3.5 rounded-xl font-semibold text-sm bg-slate-100 hover:bg-slate-200 text-slate-700 transition-all text-center">
                  Continue Shopping
                </a>
              </div>
            </div>
          </article>
        </div>
      `;
            return buildResult(200, product.seoTitle && String(product.seoTitle).trim().length >= 60
                ? truncateAtWord(product.seoTitle, 57)
                : (product.seoTitle || product.name), buildSeoDescription(product.seoDescription || product.shortDescription || product.name, `Price ₹${price} at India Cyber Cafe Store`, 'Secure UPI/card payment and fast delivery across India'), canonical, bodyHtml, {
                ogType: 'product',
                image,
                structuredData: {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: product.name,
                    image: [image],
                    description: cleanText(product.shortDescription || product.longDescription),
                    offers: {
                        '@type': 'Offer',
                        price,
                        priceCurrency: 'INR',
                        availability: product.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
                        url: `${rootUrl}${canonical}`,
                    },
                },
            });
        }
    }
    // 8. FORMS & DOCUMENTS CATALOG (/forms-documents and /forms-documents/:categorySlug)
    const formsMatch = cleanPath.match(/^\/forms-documents(?:\/([^/]+))?$/);
    if (formsMatch) {
        const param = formsMatch[1];
        const { doc, category } = param ? findDocument(param, undefined, appRoot) : { doc: undefined, category: undefined };
        // If param is an individual document, render document detail instead
        if (doc) {
            const catSlug = slugify(doc.category || 'general');
            const docSlug = slugify(doc.name);
            const canonical = `/forms-documents/${catSlug}/${docSlug}`;
            const breadcrumbs = [
                { label: 'Home', href: '/' },
                { label: 'Forms & Documents', href: '/forms-documents' },
                { label: doc.name },
            ];
            const bodyHtml = `
        <div class="space-y-8 max-w-4xl mx-auto">
          ${renderBreadcrumbs(breadcrumbs)}
          <article class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-10 shadow-sm space-y-6">
            <span class="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary">
              ${escapeHtml(doc.category || 'Official Document')}
            </span>
            <h1 class="text-2xl sm:text-4xl font-extrabold text-navy">${escapeHtml(doc.name)}</h1>
            <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
              ${escapeHtml(doc.description && doc.description.trim().length > 10
                ? doc.description
                : `Official PDF document and verified application format for ${doc.name} (${doc.category || 'Official Document'}). Free download provided by India Cyber Cafe public repository for applicants, students, and citizens. Verified authentic original copy.`)}
            </p>
            <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div class="text-xs text-slate-500">
                <p><strong>File Format:</strong> ${escapeHtml(doc.fileType || 'PDF')}</p>
                <p><strong>Verified Source:</strong> India Cyber Cafe Public Repository</p>
              </div>
              <a href="${escapeHtml(doc.downloadUrl || doc.previewUrl || '#')}" download class="px-6 py-3 rounded-xl font-bold text-sm bg-primary text-white hover:bg-primary-dark transition-all text-center shadow-md">
                Download Official PDF ↓
              </a>
            </div>
          </article>
        </div>
      `;
            return buildResult(200, `${doc.name} PDF Free Download`, buildDocumentDescription(doc.name, doc.category, doc.description), canonical, bodyHtml, {
                ogType: 'article',
                structuredData: {
                    '@context': 'https://schema.org',
                    '@type': 'DigitalDocument',
                    name: doc.name,
                    description: doc.description || `Official PDF download of ${doc.name}`,
                    url: `${rootUrl}${canonical}`,
                },
            });
        }
        // If param is specified, it MUST be a valid category or document
        if (param && !doc && !category) {
            // Unknown category or document slug: fall through to 404 handler!
        }
        else {
            const isCategoryFilter = Boolean(param && category);
            const filteredDocs = isCategoryFilter
                ? data.documents.filter(d => slugify(d.category || '') === slugify(category.name))
                : data.documents;
            const docCardsHtml = filteredDocs
                .map(d => {
                const catSlug = slugify(d.category || 'general');
                const docSlug = slugify(d.name);
                return `
        <article class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:shadow-md transition-all flex flex-col justify-between space-y-4">
          <div>
            <div class="flex items-center justify-between gap-2 mb-2">
              <span class="text-[11px] font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded">${escapeHtml(d.category || 'Document')}</span>
              <span class="text-xs font-bold text-slate-400">PDF</span>
            </div>
            <h2 class="text-base font-bold text-navy">
              <a href="/forms-documents/${catSlug}/${docSlug}" class="hover:text-primary transition-colors">${escapeHtml(d.name)}</a>
            </h2>
            <p class="text-xs text-slate-500 mt-2 line-clamp-2">${escapeHtml(cleanText(d.description, 100) || 'Official PDF form and guidance.')}</p>
          </div>
          <div class="pt-3 border-t border-slate-100 flex items-center justify-between">
            <a href="/forms-documents/${catSlug}/${docSlug}" class="text-xs font-semibold text-slate-600 hover:text-navy">Details →</a>
            <a href="${escapeHtml(d.downloadUrl || d.previewUrl || '#')}" download class="text-xs font-bold text-primary hover:underline">Download PDF ↓</a>
          </div>
        </article>
      `;
            })
                .join('');
            const breadcrumbs = [{ label: 'Home', href: '/' }, { label: 'Forms & Documents' }];
            if (isCategoryFilter)
                breadcrumbs.push({ label: category.name });
            const bodyHtml = `
      <div class="space-y-8">
        ${renderBreadcrumbs(breadcrumbs)}
        <div class="text-center max-w-2xl mx-auto space-y-2">
          <h1 class="text-3xl sm:text-4xl font-extrabold text-navy">${isCategoryFilter ? `${escapeHtml(category.name)} - PDF Forms &amp; Documents` : 'Government Forms &amp; PDF Downloads'}</h1>
          <p class="text-xs sm:text-sm text-slate-500">
            ${isCategoryFilter
                ? `Free download of ${filteredDocs.length} ${escapeHtml(category.name)} PDF forms, formats and documents. Preview online or print at our centre.`
                : 'Free download official application forms, certificates, PYQ papers, and guidelines in PDF format.'}
          </p>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          ${docCardsHtml || '<p class="text-slate-500 text-sm col-span-full text-center py-12">No documents currently available in this section.</p>'}
        </div>
      </div>
    `;
            return buildResult(200, isCategoryFilter ? `${category.name} PDF Forms Download` : 'Government Forms & PDF Downloads | India Cyber Cafe', isCategoryFilter
                ? buildFormsCategoryDescription(category.name, filteredDocs.length)
                : 'Free download official PDF application forms for government services, caste certificates, income certificates, and guidelines at India Cyber Cafe.', isCategoryFilter ? `/forms-documents/${slugify(category.name)}` : '/forms-documents', bodyHtml, {
                ogType: 'website',
                structuredData: {
                    '@context': 'https://schema.org',
                    '@type': 'CollectionPage',
                    name: isCategoryFilter ? `${category.name} Forms` : 'Government Forms & PDF Document Downloads',
                    description: `Official PDF forms directory for ${isCategoryFilter ? category.name : 'government and academic services'}.`,
                    url: `${rootUrl}${isCategoryFilter ? `/forms-documents/${slugify(category.name)}` : '/forms-documents'}`,
                },
            });
        }
    }
    // 9. FORMS & DOCUMENTS NESTED ROUTE (/forms-documents/:categorySlug/:pdfSlug)
    const nestedDocMatch = cleanPath.match(/^\/forms-documents\/([^/]+)\/([^/]+)$/);
    if (nestedDocMatch) {
        const [, catSlug, pdfSlug] = nestedDocMatch;
        const { doc } = findDocument(catSlug, pdfSlug, appRoot);
        if (doc) {
            const canonical = `/forms-documents/${catSlug}/${pdfSlug}`;
            const breadcrumbs = [
                { label: 'Home', href: '/' },
                { label: 'Forms & Documents', href: '/forms-documents' },
                { label: doc.category || 'Category', href: `/forms-documents/${catSlug}` },
                { label: doc.name },
            ];
            const bodyHtml = `
        <div class="space-y-8 max-w-4xl mx-auto">
          ${renderBreadcrumbs(breadcrumbs)}
          <article class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-10 shadow-sm space-y-6">
            <span class="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary">
              ${escapeHtml(doc.category || 'Official Document')}
            </span>
            <h1 class="text-2xl sm:text-4xl font-extrabold text-navy">${escapeHtml(doc.name)}</h1>
            <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
              ${escapeHtml(`Official PDF document and verified academic/examination format for ${doc.name} (${doc.category || 'Official Document'}). ${doc.description ? `Subject details: ${doc.description}. ` : ''}Free direct download provided by India Cyber Cafe public repository for applicants, students, and citizens. Verified authentic original copy with official syllabus alignment and reference support.`)}
            </p>
            <div class="p-5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div class="text-xs text-slate-500 space-y-1">
                <p><strong>File Format:</strong> ${escapeHtml(doc.fileType || 'PDF')}</p>
                <p><strong>Classification:</strong> ${escapeHtml(doc.category || 'Official Repository')}</p>
                <p><strong>Verification:</strong> Verified Authentic Document</p>
              </div>
              <a href="${escapeHtml(doc.downloadUrl || doc.previewUrl || '#')}" download class="px-6 py-3 rounded-xl font-bold text-sm bg-primary text-white hover:bg-primary-dark transition-all text-center shadow-md">
                Download Official PDF ↓
              </a>
            </div>
            <div class="mt-4 pt-4 border-t border-slate-100 space-y-2 text-xs text-slate-500">
              <h2 class="text-sm font-bold text-navy">Document Access &amp; Printing Assistance</h2>
              <p>
                This reference document is maintained in the India Cyber Cafe public repository for free citizen and student access. If you need a physical printout, spiral binding, color lamination, or assistance submitting official forms, you can visit our nearest centre or upload it to your personal My Documents Drive vault.
              </p>
            </div>
          </article>
        </div>
      `;
            return buildResult(200, `${doc.name} PDF Free Download`, buildDocumentDescription(doc.name, doc.category, doc.description), canonical, bodyHtml, {
                ogType: 'article',
                structuredData: {
                    '@context': 'https://schema.org',
                    '@type': 'DigitalDocument',
                    name: doc.name,
                    description: doc.description || `Official PDF download of ${doc.name}`,
                    url: `${rootUrl}${canonical}`,
                },
            });
        }
    }
    // 10. ABOUT US (/about)
    if (cleanPath === '/about') {
        const breadcrumbs = [{ label: 'Home', href: '/' }, { label: 'About Us' }];
        const bodyHtml = `
      <div class="space-y-8 max-w-4xl mx-auto">
        ${renderBreadcrumbs(breadcrumbs)}
        <article class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-12 shadow-sm space-y-8">
          <div class="border-b border-slate-100 pb-6">
            <h1 class="text-3xl sm:text-4xl font-extrabold text-navy">About India Cyber Cafe</h1>
            <p class="text-xs sm:text-sm text-slate-500 mt-2">Connecting Citizens with Digital India &amp; Government Portals Since 2020</p>
          </div>
          <section class="space-y-4 text-xs sm:text-sm text-slate-600 leading-relaxed">
            <h2 class="text-lg font-bold text-navy">Our Mission</h2>
            <p>
              India Cyber Cafe is a premier Common Service Centre (CSC) facilitator and digital consultation hub dedicated to bridging the technological gap for citizens, students, and businesses. We simplify complex online forms, government schemes, identity documents, and certification processes with accuracy, security, and prompt assistance.
            </p>
            <h2 class="text-lg font-bold text-navy">What We Offer</h2>
            <ul class="list-disc pl-5 space-y-1.5 text-slate-700">
              <li><strong>Government Schemes &amp; Forms:</strong> PAN card issuance/corrections, Aadhaar UCL operator consultation, domicile, caste certificates, and voter ID registration.</li>
              <li><strong>Smart PVC Card Printing:</strong> High-durability smart ID cards, health cards, and employee badges.</li>
              <li><strong>Educational Materials &amp; Guides:</strong> Verified university question papers, examination forms, and reference medical materials.</li>
              <li><strong>Safe Online Payments:</strong> Instant UPI, card, and net banking payment gateways for government fees and services.</li>
            </ul>
            <h2 class="text-lg font-bold text-navy">Commitment to Consumer Protection &amp; Privacy</h2>
            <p>
              We operate strictly under the Digital Personal Data Protection (DPDP) Act, 2023 and the Consumer Protection (E-Commerce) Rules, 2020. Customer data is handled with highest fiduciary care, never sold, and deleted upon request via our statutory privacy portal.
            </p>
          </section>
        </article>
      </div>
    `;
        return buildResult(200, 'About Us - India Cyber Cafe | Trusted Digital Partner', 'Learn about India Cyber Cafe, our mission to simplify digital government services, cyber cafe facilities, location in Singrauli MP, and team.', '/about', bodyHtml, {
            ogType: 'website',
            structuredData: {
                '@context': 'https://schema.org',
                '@type': 'AboutPage',
                name: 'About India Cyber Cafe',
                description: 'Official background, mission, and services of India Cyber Cafe.',
                url: `${rootUrl}/about`,
            },
        });
    }
    // 11. CONTACT US (/contact)
    if (cleanPath === '/contact') {
        const breadcrumbs = [{ label: 'Home', href: '/' }, { label: 'Contact Us' }];
        const bodyHtml = `
      <div class="space-y-8 max-w-4xl mx-auto">
        ${renderBreadcrumbs(breadcrumbs)}
        <article class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-12 shadow-sm space-y-8">
          <div class="border-b border-slate-100 pb-6">
            <h1 class="text-3xl sm:text-4xl font-extrabold text-navy">Contact &amp; Grievance Redressal</h1>
            <p class="text-xs sm:text-sm text-slate-500 mt-2">Get in touch with customer care, technical assistance, or our Grievance Redressal Officer</p>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-8 text-xs sm:text-sm text-slate-600">
            <section class="space-y-4">
              <h2 class="text-lg font-bold text-navy">Head Office &amp; Physical Center</h2>
              <p>📍 <strong>Address:</strong> ${escapeHtml(ICC_BUSINESS.displayAddress)}</p>
              <p>📞 <strong>Phone / WhatsApp:</strong> +91 9203251821</p>
              <p>✉️ <strong>General Email:</strong> icc@indiacybercafe.com</p>
              <p>🕒 <strong>Working Hours:</strong> Monday – Saturday: 09:00 AM – 08:00 PM (IST)</p>
            </section>
            <section class="space-y-4 bg-slate-50 p-6 rounded-2xl border border-slate-200">
              <h2 class="text-lg font-bold text-navy">Statutory Grievance Redressal</h2>
              <p class="text-xs leading-relaxed">
                Under the Consumer Protection (E-Commerce) Rules and DPDP Act 2023, you may submit formal grievances directly to our appointed officer:
              </p>
              <p><strong>Grievance Officer:</strong> Grievance Redressal Cell</p>
              <p><strong>Email:</strong> grievance@indiacybercafe.com</p>
              <p><strong>Turnaround:</strong> Acknowledged within 48 hours; resolved within 15 days.</p>
              <div class="pt-2">
                <a href="/privacy-request" class="text-xs font-bold text-primary hover:underline">
                  Submit Online Privacy &amp; Grievance Request →
                </a>
              </div>
            </section>
          </div>
        </article>
      </div>
    `;
        return buildResult(200, 'Contact Us & Grievance Redressal | India Cyber Cafe', 'Get in touch with India Cyber Cafe in Singrauli MP. Customer support phone +91 9203251821, email, physical center location, and Grievance Officer details.', '/contact', bodyHtml, {
            ogType: 'website',
            structuredData: {
                '@context': 'https://schema.org',
                '@type': 'ContactPage',
                name: 'Contact India Cyber Cafe',
                url: `${rootUrl}/contact`,
            },
        });
    }
    // 12. LEGAL POLICIES (/legal/terms, /legal/privacy, /legal/refund, /legal/disclaimer)
    const legalMatch = cleanPath.match(/^\/legal\/(terms|privacy|refund|disclaimer|about|contact)$/);
    if (legalMatch || cleanPath === '/privacy-policy' || cleanPath === '/terms-and-conditions' || cleanPath === '/refund-policy') {
        let policyType = legalMatch ? legalMatch[1] : 'privacy';
        if (cleanPath === '/terms-and-conditions')
            policyType = 'terms';
        if (cleanPath === '/refund-policy')
            policyType = 'refund';
        const titles = {
            privacy: 'Privacy Policy & DPDP Act Compliance Notice',
            terms: 'Terms and Conditions of Service',
            refund: 'Refund and Cancellation Policy',
            disclaimer: 'Disclaimer and Non-Affiliation Notice',
        };
        const breadcrumbs = [{ label: 'Home', href: '/' }, { label: titles[policyType] || 'Legal Policy' }];
        const bodyHtml = `
      <div class="space-y-8 max-w-4xl mx-auto">
        ${renderBreadcrumbs(breadcrumbs)}
        <article class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-12 shadow-sm space-y-6">
          <h1 class="text-2xl sm:text-3xl font-extrabold text-navy">${escapeHtml(titles[policyType] || 'Legal Notice')}</h1>
          <p class="text-xs text-slate-400">Effective Date: 1 January 2025 • Updated: 2026 • India Cyber Cafe</p>
          <div class="text-xs sm:text-sm text-slate-600 leading-relaxed space-y-4">
            <p>
              India Cyber Cafe operates web applications accessible at <code>indiacybercafe.com</code> and <code>b.indiacybercafe.com</code>. We provide digital consultation, document assistance, form-filling facilitation, and cyber cafe supplies to citizens across India.
            </p>
            <p>
              For complete details and to exercise any statutory rights under the DPDP Act 2023, visit our <a href="/privacy-request" class="text-primary font-bold hover:underline">Privacy &amp; Grievance Portal</a> or contact us at <a href="mailto:icc@indiacybercafe.com" class="text-primary font-bold hover:underline">icc@indiacybercafe.com</a>.
            </p>
          </div>
        </article>
      </div>
    `;
        return buildResult(200, `${titles[policyType] || 'Legal'} | India Cyber Cafe`, `Official ${titles[policyType] || 'legal policy'} for India Cyber Cafe. Compliant with Consumer Protection Act & DPDP Act 2023.`, `/legal/${policyType}`, bodyHtml, {
            ogType: 'article',
            structuredData: {
                '@context': 'https://schema.org',
                '@type': 'WebPage',
                name: `${titles[policyType] || 'Legal'} | India Cyber Cafe`,
                description: `Official ${titles[policyType] || 'legal policy'} for India Cyber Cafe. Compliant with Consumer Protection Act & DPDP Act 2023.`,
                url: `${rootUrl}/legal/${policyType}`,
            },
        });
    }
    // 13. PRIVACY REQUEST (/privacy-request and /privacy-request/track)
    if (cleanPath === '/privacy-request' || cleanPath === '/privacy-request/track') {
        const isTrack = cleanPath.endsWith('/track');
        const breadcrumbs = [{ label: 'Home', href: '/' }, { label: isTrack ? 'Track Privacy Request' : 'Privacy Request' }];
        const bodyHtml = `
      <div class="space-y-8 max-w-3xl mx-auto">
        ${renderBreadcrumbs(breadcrumbs)}
        <article class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-10 shadow-sm space-y-6">
          <h1 class="text-2xl sm:text-3xl font-extrabold text-navy">
            ${isTrack ? 'Track Privacy Request Status' : 'Privacy &amp; Statutory Grievance Redressal'}
          </h1>
          <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Exercise your statutory rights under the Digital Personal Data Protection (DPDP) Act, 2023: Access, Correction, Erasure, or Grievance resolution.
          </p>
          <div class="p-6 rounded-2xl bg-slate-50 border border-slate-200 text-xs sm:text-sm space-y-3">
            <p><strong>Grievance Officer:</strong> Grievance Redressal Cell</p>
            <p><strong>Response SLA:</strong> Acknowledged within 48 hours; resolved within 15–30 days.</p>
            <p><strong>Email:</strong> grievance@indiacybercafe.com | <strong>Contact:</strong> +91 9203251821</p>
          </div>
        </article>
      </div>
    `;
        return buildResult(200, `${isTrack ? 'Track Request' : 'Privacy Request'} - Grievance Redressal | India Cyber Cafe`, isTrack
            ? 'Track the status of your data privacy request or consumer grievance with India Cyber Cafe using your request ID and registered email or mobile number.'
            : 'Submit and track data privacy requests or consumer grievances with India Cyber Cafe Grievance Officer.', cleanPath, bodyHtml, {
            ogType: 'website',
            structuredData: {
                '@context': 'https://schema.org',
                '@type': 'ContactPage',
                name: `${isTrack ? 'Track Request' : 'Privacy Request'} - Grievance Redressal | India Cyber Cafe`,
                description: 'Submit and track data privacy requests or consumer grievances with India Cyber Cafe Grievance Officer.',
                url: `${rootUrl}${cleanPath}`,
            },
        });
    }
    // 13b. DATA & ACCOUNT DELETION (/account/delete, /account/delete-data, /account/delete-account)
    if (cleanPath === '/account/delete' || cleanPath === '/account/delete-data' || cleanPath === '/account/delete-account') {
        const variant = cleanPath === '/account/delete-data' ? 'data' : cleanPath === '/account/delete-account' ? 'account' : 'overview';
        const heading = variant === 'data' ? 'Delete Personal Data' : variant === 'account' ? 'Delete Account Permanently' : 'Data &amp; Account Deletion';
        const plainTitle = variant === 'data' ? 'Delete Personal Data' : variant === 'account' ? 'Delete Account Permanently' : 'Data & Account Deletion';
        const breadcrumbs = [{ label: 'Home', href: '/' }, { label: 'Privacy Requests', href: '/privacy-request' }, { label: plainTitle }];
        const bodyHtml = `
      <div class="space-y-8 max-w-3xl mx-auto">
        ${renderBreadcrumbs(breadcrumbs)}
        <article class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-10 shadow-sm space-y-6">
          <h1 class="text-2xl sm:text-3xl font-extrabold text-navy">${heading}</h1>
          <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Signed-in users can delete their personal data (profile, phone, address, uploaded documents, reviews) while keeping their login, or permanently delete their India Cyber Cafe account. Identity is confirmed by a fresh sign-in and a typed confirmation.
          </p>
          <div class="p-6 rounded-2xl bg-slate-50 border border-slate-200 text-xs sm:text-sm space-y-3">
            <p><strong>Kept for legal reasons:</strong> anonymized invoices and payment metadata (7 years, GST Act / RBI), anonymized orders and applications (up to 3 years).</p>
            <p><strong>Irreversible:</strong> deleted documents, photos and download links cannot be recovered.</p>
          </div>
          <p class="text-xs sm:text-sm"><a href="/login?redirect=${encodeURIComponent(cleanPath)}" class="text-primary font-bold hover:underline">Sign in to continue</a></p>
        </article>
      </div>
    `;
        return buildResult(200, `${plainTitle} | India Cyber Cafe`, 'Delete your personal data or permanently delete your India Cyber Cafe account. See what is deleted, what is retained for legal reasons, and track your request.', cleanPath, bodyHtml, {
            ogType: 'website',
            structuredData: {
                '@context': 'https://schema.org',
                '@type': 'WebPage',
                name: `${plainTitle} | India Cyber Cafe`,
                url: `${rootUrl}${cleanPath}`,
            },
        });
    }
    // 14. PAY BY LINK (/pay)
    if (cleanPath === '/pay') {
        const breadcrumbs = [{ label: 'Home', href: '/' }, { label: 'Pay Online' }];
        const bodyHtml = `
      <div class="space-y-8 max-w-xl mx-auto">
        ${renderBreadcrumbs(breadcrumbs)}
        <article class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-10 shadow-sm space-y-6 text-center">
          <h1 class="text-2xl sm:text-3xl font-extrabold text-navy">Secure Online Payment</h1>
          <p class="text-xs sm:text-sm text-slate-500">Pay service charges and print orders securely via UPI, Debit/Credit Cards, or NetBanking.</p>
          <div class="p-5 rounded-2xl bg-slate-50 border border-slate-200 text-left text-xs space-y-2 text-slate-600">
            <p>🔒 256-Bit SSL Encrypted Payment Gateway</p>
            <p>⚡ Instant automated payment verification and receipt</p>
            <p>🛡️ Powered by Razorpay &amp; Firebase RTDB transaction logging</p>
          </div>
        </article>
      </div>
    `;
        return buildResult(200, 'Pay Online - Secure Payment Portal | India Cyber Cafe', 'Make online payments for India Cyber Cafe digital services, application fees, and print orders via UPI, cards, and net banking.', '/pay', bodyHtml, {
            ogType: 'website',
            structuredData: {
                '@context': 'https://schema.org',
                '@type': 'CheckoutPage',
                name: 'Pay Online - Secure Payment Portal | India Cyber Cafe',
                description: 'Make online payments for India Cyber Cafe digital services, application fees, and print orders via UPI, cards, and net banking.',
                url: `${rootUrl}/pay`,
            },
        });
    }
    // 14.5. HTML SITEMAP (/sitemap.html, /sitemap)
    if (cleanPath === '/sitemap.html' || cleanPath === '/sitemap') {
        const breadcrumbs = [{ label: 'Home', href: '/' }, { label: 'HTML Sitemap' }];
        const allUrls = getAllPublicUrls(rootUrl, appRoot);
        const mainPages = [
            { name: 'Home Page & Portal Overview', path: '/', desc: 'Primary landing hub, quick access to CSC services, order tracking, and price calculator' },
            { name: 'All Digital & CSC Services', path: '/services', desc: 'Complete catalog of online government schemes, Aadhaar UCL, GST, PAN, and certificates' },
            { name: 'Official Price List & Charges', path: '/price-list', desc: 'Transparent fee schedule, government charges, and processing turnaround timelines' },
            { name: 'Online Store - PVC Cards & Devices', path: '/store', desc: 'High-durability smart ID cards, biometric RD service scanners, and student medical guides' },
            { name: 'Government Forms & PDF Documents', path: '/forms-documents', desc: 'Free verified PDF application formats, state affidavits, and official document downloads' },
            { name: 'Free PDF & Image Tools', path: '/tools', desc: 'Convert PDF to image and images to PDF privately right in your browser' },
            { name: 'Free PDF Tools', path: '/tools/pdf', desc: 'Browser-based PDF utilities with no file upload or watermark' },
            { name: 'PDF to Image Converter', path: '/tools/pdf/pdf-to-image', desc: 'Convert PDF pages to high-quality JPG or PNG images on your device' },
            { name: 'Free Image Tools', path: '/tools/image', desc: 'Browser-based photo and image utilities with zero server uploads' },
            { name: 'Images to PDF Converter', path: '/tools/image/image-to-pdf', desc: 'Combine JPG, PNG, and WebP photos into a single A4 or fit-size PDF' },
            { name: 'About India Cyber Cafe', path: '/about', desc: 'Company mission, Singrauli operational hub, team ethics, and citizen service commitment' },
            { name: 'Contact & Grievance Redressal', path: '/contact', desc: 'Customer support hotline, email, Singrauli physical address, and grievance desk' },
            { name: 'Online Payment Portal', path: '/pay', desc: 'Instant UPI, QR code, debit/credit card, and net banking payment gateway' },
            { name: 'Submit Privacy & Grievance Request', path: '/privacy-request', desc: 'DPDP Act 2023 statutory rights, data correction, and grievance submission' },
            { name: 'Data & Account Deletion', path: '/account/delete', desc: 'Self-service deletion of personal data or the whole account' },
            { name: 'Delete Personal Data', path: '/account/delete-data', desc: 'Erase profile, uploads and saved address while keeping your login' },
            { name: 'Delete Account Permanently', path: '/account/delete-account', desc: 'Permanently delete your account and eligible personal data' },
            { name: 'Track Privacy Request Status', path: '/privacy-request/track', desc: 'Real-time tracking of submitted data protection requests with token number' },
        ];
        const legalPages = [
            { name: 'Terms and Conditions', path: '/legal/terms', desc: 'Service agreement, client obligations, and cyber cafe facilitation terms' },
            { name: 'Privacy Notice (DPDP Act 2023)', path: '/legal/privacy', desc: 'Statutory privacy notice, data minimization, consent management, and rights' },
            { name: 'Refund & Cancellation Policy', path: '/legal/refund', desc: 'Fair refund terms, processing dispute rules, and transaction rollback norms' },
            { name: 'Non-Affiliation Disclaimer', path: '/legal/disclaimer', desc: 'Government non-affiliation notice, independent facilitation declaration' },
        ];
        const bodyHtml = `
      <div class="space-y-8 max-w-6xl mx-auto">
        ${renderBreadcrumbs(breadcrumbs)}

        <!-- Header Panel -->
        <article class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-10 shadow-sm space-y-6">
          <div class="border-b border-slate-100 pb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-orange-100 text-orange">
                <span class="w-2 h-2 rounded-full bg-orange"></span> Universal Directory &amp; Sitemap
              </span>
              <h1 class="text-3xl sm:text-4xl font-extrabold text-navy mt-2">India Cyber Cafe HTML Sitemap &amp; Directory</h1>
              <p class="text-xs sm:text-sm text-slate-500 mt-2 max-w-2xl leading-relaxed">
                A complete, human-readable overview of all public pages, digital government services, store products, and official documents available on India Cyber Cafe.
              </p>
            </div>
            <div class="flex flex-wrap sm:flex-nowrap gap-3 items-center">
              <a href="/sitemap.xml" class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-navy text-white text-xs font-bold hover:bg-slate-800 transition-colors shadow-sm">
                <span>View XML Sitemap (Crawlers)</span>
                <span class="px-2 py-0.5 rounded-full bg-white/20 text-[11px] font-mono">${allUrls.length} URLs</span>
              </a>
              <a href="/robots.txt" class="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50 transition-colors">
                Robots.txt
              </a>
            </div>
          </div>

          <!-- Quick Jumps -->
          <div class="flex flex-wrap gap-2 pt-2">
            <span class="text-xs font-bold text-slate-400 self-center mr-1">Jump to:</span>
            <a href="#main-pages" class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-orange hover:text-white text-xs font-semibold text-slate-700 transition-all">Main Portals</a>
            <a href="#services-list" class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-orange hover:text-white text-xs font-semibold text-slate-700 transition-all">Digital Services (${data.services.length})</a>
            <a href="#store-products" class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-orange hover:text-white text-xs font-semibold text-slate-700 transition-all">Store Products (${data.products.length})</a>
            <a href="#forms-documents" class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-orange hover:text-white text-xs font-semibold text-slate-700 transition-all">Documents (${data.documents.length})</a>
            <a href="#legal-policies" class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-orange hover:text-white text-xs font-semibold text-slate-700 transition-all">Legal &amp; Statutory</a>
          </div>
        </article>

        <!-- 1. MAIN PAGES -->
        <section id="main-pages" class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-6">
          <div class="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h2 class="text-xl font-extrabold text-navy">1. Core Portals &amp; Navigation Pages</h2>
              <p class="text-xs text-slate-500 mt-0.5">Primary entry points and key utility portals</p>
            </div>
            <span class="px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-bold">${mainPages.length} Pages</span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${mainPages.map(page => `
              <div class="p-4 rounded-2xl border border-slate-100 hover:border-orange hover:bg-orange/5 transition-all">
                <a href="${page.path}" class="text-sm font-bold text-navy hover:text-orange transition-colors flex items-center justify-between">
                  <span>${escapeHtml(page.name)}</span>
                  <span class="text-xs text-slate-400 font-mono">${page.path}</span>
                </a>
                <p class="text-xs text-slate-500 mt-1.5 leading-relaxed">${escapeHtml(page.desc)}</p>
              </div>
            `).join('')}
          </div>
        </section>

        <!-- 2. DIGITAL & GOVERNMENT SERVICES -->
        <section id="services-list" class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-6">
          <div class="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h2 class="text-xl font-extrabold text-navy">2. Digital Government Services &amp; CSC Applications</h2>
              <p class="text-xs text-slate-500 mt-0.5">Aadhaar UCL, GST, PAN, Driving License, fast-track forms, and official certificate services</p>
            </div>
            <span class="px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-bold">${data.services.length} Categories</span>
          </div>
          <div class="space-y-6">
            ${data.services.map(s => `
              <div class="border border-slate-100 rounded-2xl p-5 bg-slate-50/50 space-y-3">
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200/60 pb-3">
                  <div>
                    <a href="/services/${s.id}" class="text-base font-extrabold text-navy hover:text-orange transition-colors">
                      ${escapeHtml(s.name)}
                    </a>
                    ${s.description ? `<p class="text-xs text-slate-500 mt-0.5">${escapeHtml(cleanText(s.description))}</p>` : ''}
                  </div>
                  <a href="/services/${s.id}" class="text-xs font-semibold text-orange hover:underline whitespace-nowrap self-start sm:self-auto">
                    View Service Page →
                  </a>
                </div>
                ${s.subservices && s.subservices.length > 0 ? `
                  <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
                    ${s.subservices.map(sub => {
            const subSlug = slugify(sub.name);
            return `
                        <a href="/services/${s.id}/${subSlug}" class="p-3 bg-white rounded-xl border border-slate-200 hover:border-orange hover:shadow-xs transition-all flex flex-col justify-between group">
                          <span class="text-xs font-bold text-slate-800 group-hover:text-orange transition-colors">${escapeHtml(sub.name)}</span>
                          <div class="flex items-center justify-between mt-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                            <span class="font-bold text-navy">₹${sub.charge ?? 0}</span>
                            <span>${escapeHtml(sub.turnaroundTime || 'Fast Track')}</span>
                          </div>
                        </a>
                      `;
        }).join('')}
                  </div>
                ` : '<p class="text-xs text-slate-400">Direct consultation available.</p>'}
              </div>
            `).join('')}
          </div>
        </section>

        <!-- 3. STORE PRODUCTS & PVC CARDS -->
        <section id="store-products" class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-6">
          <div class="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h2 class="text-xl font-extrabold text-navy">3. Online Store - PVC Smart Cards &amp; Print Products</h2>
              <p class="text-xs text-slate-500 mt-0.5">Smart ID card printing, biometric RD service scanners, and student medical reference guides</p>
            </div>
            <span class="px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-bold">${data.products.length} Products</span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            ${data.products.map(p => `
              <div class="p-4 rounded-2xl border border-slate-100 hover:border-orange hover:shadow-xs transition-all flex flex-col justify-between">
                <div>
                  <span class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">${escapeHtml(p.category || 'General')}</span>
                  <a href="/store/${p.category}/${productUrlSlug(p)}" class="block text-sm font-bold text-navy hover:text-orange transition-colors mt-0.5">
                    ${escapeHtml(p.name)}
                  </a>
                  ${p.shortDescription ? `<p class="text-xs text-slate-500 mt-1 line-clamp-2">${escapeHtml(cleanText(p.shortDescription))}</p>` : ''}
                </div>
                <div class="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                  <span class="font-bold text-navy">₹${p.price}</span>
                  <a href="/store/${p.category}/${productUrlSlug(p)}" class="text-orange font-semibold hover:underline">View Product →</a>
                </div>
              </div>
            `).join('')}
          </div>
        </section>

        <!-- 4. FORMS & DOCUMENTS -->
        <section id="forms-documents" class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-6">
          <div class="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h2 class="text-xl font-extrabold text-navy">4. Government Forms &amp; PDF Document Downloads</h2>
              <p class="text-xs text-slate-500 mt-0.5">Verified application formats, legal declarations, and official state forms</p>
            </div>
            <span class="px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-bold">${data.documents.length} Documents</span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            ${data.documents.map(doc => {
            const catSlug = slugify(doc.category || 'general');
            const docSlug = slugify(doc.name);
            return `
                <div class="p-4 rounded-2xl border border-slate-100 hover:border-orange hover:shadow-xs transition-all flex flex-col justify-between">
                  <div>
                    <span class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">${escapeHtml(doc.category || 'Forms')}</span>
                    <a href="/forms-documents/${catSlug}/${docSlug}" class="block text-sm font-bold text-navy hover:text-orange transition-colors mt-0.5">
                      ${escapeHtml(doc.name)}
                    </a>
                    ${doc.description ? `<p class="text-xs text-slate-500 mt-1 line-clamp-2">${escapeHtml(cleanText(doc.description))}</p>` : ''}
                  </div>
                  <div class="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                    <span class="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                      PDF Document
                    </span>
                    <a href="/forms-documents/${catSlug}/${docSlug}" class="text-orange font-semibold hover:underline">Download →</a>
                  </div>
                </div>
              `;
        }).join('')}
          </div>
        </section>

        <!-- 5. LEGAL POLICIES -->
        <section id="legal-policies" class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-6">
          <div class="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h2 class="text-xl font-extrabold text-navy">5. Legal, Statutory &amp; Compliance Policies</h2>
              <p class="text-xs text-slate-500 mt-0.5">Consumer protection and privacy framework strictly adhered to by India Cyber Cafe</p>
            </div>
            <span class="px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-bold">${legalPages.length} Policies</span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${legalPages.map(page => `
              <div class="p-4 rounded-2xl border border-slate-100 hover:border-orange hover:bg-orange/5 transition-all">
                <a href="${page.path}" class="text-sm font-bold text-navy hover:text-orange transition-colors flex items-center justify-between">
                  <span>${escapeHtml(page.name)}</span>
                  <span class="text-xs text-slate-400 font-mono">${page.path}</span>
                </a>
                <p class="text-xs text-slate-500 mt-1.5 leading-relaxed">${escapeHtml(page.desc)}</p>
              </div>
            `).join('')}
          </div>
        </section>
      </div>
    `;
        return buildResult(200, 'HTML Sitemap & Directory | India Cyber Cafe', 'Complete human-readable sitemap and directory of India Cyber Cafe. Browse all digital services, CSC forms, price list, store products, and legal policies.', '/sitemap.html', bodyHtml, {
            ogType: 'website',
            structuredData: {
                '@context': 'https://schema.org',
                '@type': 'WebPage',
                name: 'India Cyber Cafe HTML Sitemap & Directory',
                description: 'Complete human-readable directory and index of all public URLs on India Cyber Cafe.',
                url: `${rootUrl}/sitemap.html`,
                breadcrumb: {
                    '@type': 'BreadcrumbList',
                    itemListElement: [
                        { '@type': 'ListItem', position: 1, name: 'Home', item: `${rootUrl}/` },
                        { '@type': 'ListItem', position: 2, name: 'HTML Sitemap', item: `${rootUrl}/sitemap.html` },
                    ],
                },
            },
        });
    }
    // 14.6. FREE BROWSER TOOLS (/tools, /tools/pdf, /tools/image, /tools/pdf/pdf-to-image, /tools/image/image-to-pdf)
    const toolPage = getToolSeoPage(cleanPath);
    if (toolPage) {
        const highlightsHtml = toolPage.highlights
            .map(item => `
        <li class="flex items-start gap-2.5 rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs sm:text-sm text-slate-700">
          <span class="text-emerald-600 font-bold shrink-0" aria-hidden="true">✓</span>
          <span>${escapeHtml(item)}</span>
        </li>`)
            .join('');
        const stepsHtml = toolPage.steps && toolPage.steps.length > 0
            ? `
        <section class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-4">
          <h2 class="text-lg sm:text-xl font-bold text-navy">How to use ${escapeHtml(toolPage.appName)}</h2>
          <ol class="grid grid-cols-1 sm:grid-cols-2 gap-3 list-none p-0 m-0">
            ${toolPage.steps
                .map((step, idx) => `
              <li class="flex items-start gap-3 rounded-xl bg-slate-50 border border-slate-200 p-4">
                <span class="w-7 h-7 rounded-full bg-navy text-white text-xs font-bold flex items-center justify-center shrink-0">${idx + 1}</span>
                <div class="space-y-1 min-w-0">
                  <h3 class="text-sm font-bold text-navy">${escapeHtml(step.name)}</h3>
                  <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">${escapeHtml(step.text)}</p>
                </div>
              </li>`)
                .join('')}
          </ol>
        </section>`
            : '';
        const faqHtml = toolPage.faqs
            .map(faq => `
        <details class="py-3 border-b border-slate-100">
          <summary class="cursor-pointer text-sm sm:text-base font-semibold text-navy">${escapeHtml(faq.question)}</summary>
          <p class="mt-2 text-xs sm:text-sm leading-relaxed text-slate-600">${escapeHtml(faq.answer)}</p>
        </details>`)
            .join('');
        const relatedLinksHtml = toolPage.relatedLinks
            .map(link => `
        <a href="${escapeHtml(link.href)}" class="block rounded-xl border border-slate-200 bg-slate-50 p-4 hover:border-primary hover:bg-primary/5 transition-colors">
          <span class="block text-sm font-bold text-navy">${escapeHtml(link.label)} →</span>
          <span class="block text-xs sm:text-sm text-slate-600 mt-1">${escapeHtml(link.description)}</span>
        </a>`)
            .join('');
        const showExtendedSections = toolPage.appType === 'WebApplication';
        const aboutSectionHtml = showExtendedSections && toolPage.highlights.length > 0
            ? `
        <section class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-4">
          <h2 class="text-lg sm:text-xl font-bold text-navy">About ${escapeHtml(toolPage.appName)}</h2>
          <ul class="grid grid-cols-1 md:grid-cols-2 gap-3 list-none p-0 m-0">
            ${highlightsHtml}
          </ul>
        </section>`
            : '';
        const faqSectionHtml = showExtendedSections && toolPage.faqs.length > 0
            ? `
        <section class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-3" aria-labelledby="tools-faq-heading">
          <h2 id="tools-faq-heading" class="text-lg sm:text-xl font-bold text-navy">Frequently Asked Questions</h2>
          ${faqHtml}
        </section>`
            : '';
        const relatedSectionHtml = showExtendedSections && toolPage.relatedLinks.length > 0
            ? `
        <section class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-4">
          <h2 class="text-lg sm:text-xl font-bold text-navy">Related Tools &amp; Resources</h2>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            ${relatedLinksHtml}
          </div>
        </section>`
            : '';
        const hubCardDefs = {
            '/tools': [
                { href: '/tools/pdf', title: 'PDF Tools', desc: 'Convert PDF pages into JPG or PNG images.' },
                { href: '/tools/image', title: 'Image Tools', desc: 'Combine JPG, PNG, and WebP photos into one PDF.' },
            ],
            '/tools/pdf': [
                { href: '/tools/pdf/pdf-to-image', title: 'PDF to Image', desc: 'Turn every PDF page into a JPG or PNG image.' },
            ],
            '/tools/image': [
                { href: '/tools/image/image-to-pdf', title: 'Images to PDF', desc: 'Combine photos into one PDF file.' },
            ],
        };
        const hubCardsList = hubCardDefs[toolPage.path] || [];
        const hubCardsHtml = !showExtendedSections && hubCardsList.length > 0
            ? `
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
          ${hubCardsList
                .map(card => `
          <a href="${escapeHtml(card.href)}" class="block rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm hover:border-navy/40 transition-colors">
            <h2 class="text-base sm:text-lg font-bold text-navy mb-1">${escapeHtml(card.title)}</h2>
            <p class="text-slate-500 text-xs sm:text-sm">${escapeHtml(card.desc)}</p>
          </a>`)
                .join('')}
        </div>`
            : '';
        const bodyHtml = `
      <div class="space-y-8 max-w-4xl mx-auto">
        ${renderBreadcrumbs(toolPage.breadcrumbs)}
        <article class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-10 shadow-sm space-y-6 text-center">
          <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">
            Free · No Upload · Works in Your Browser
          </span>
          <h1 class="text-3xl sm:text-4xl font-extrabold text-navy">${escapeHtml(toolPage.heading)}</h1>
          <p class="text-sm sm:text-base text-slate-600 max-w-2xl mx-auto">${escapeHtml(toolPage.subtitle)}</p>
          ${showExtendedSections ? `<p class="text-xs sm:text-sm text-slate-600 max-w-2xl mx-auto leading-relaxed">${escapeHtml(toolPage.summary)}</p>` : ''}
        </article>

        ${hubCardsHtml}
        ${aboutSectionHtml}
        ${stepsHtml}
        ${faqSectionHtml}
        ${relatedSectionHtml}
      </div>
    `;
        return buildResult(200, toolPage.title, toolPage.description, toolPage.path, bodyHtml, {
            ogType: 'website',
            omitInitialData: true,
            structuredData: buildToolStructuredData(toolPage, rootUrl),
        });
    }
    // 15. AUTH PAGES (/login, /register, /forgot-password, /reset-password)
    if (['/login', '/register', '/forgot-password', '/reset-password', '/auth/google-start'].includes(cleanPath)) {
        const titles = {
            '/auth/google-start': 'Continue with Google',
            '/login': 'User Sign In',
            '/register': 'Create New Account',
            '/forgot-password': 'Forgot Password Assistance',
            '/reset-password': 'Reset Password',
        };
        const bodyHtml = `
      <div class="space-y-6 max-w-md mx-auto py-10">
        <div class="text-center space-y-2">
          <h1 class="text-2xl sm:text-3xl font-extrabold text-navy">${escapeHtml(titles[cleanPath])}</h1>
          <p class="text-xs sm:text-sm text-slate-500">Access your India Cyber Cafe account and track applications</p>
        </div>
        <div class="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-4">
          <p class="text-xs text-slate-600 text-center">Secure Sign-In with Google or Registered Email</p>
          <a href="/login" class="w-full block py-3 rounded-xl bg-primary text-white text-center font-bold text-sm">Proceed to Account</a>
        </div>
      </div>
    `;
        return buildResult(200, `${titles[cleanPath]} | India Cyber Cafe`, 'Sign in or register at India Cyber Cafe to manage your applications and orders.', cleanPath, bodyHtml, { robots: 'noindex, follow' });
    }
    // 16. PRIVATE / AUTHENTICATED PAGES (admin, operator, track, profile, checkout, my-documents, digital downloads)
    if (cleanPath.startsWith('/admin') ||
        cleanPath === '/operator' ||
        cleanPath === '/profile' ||
        cleanPath.startsWith('/track') ||
        cleanPath.endsWith('/checkout') ||
        cleanPath === '/store/order-confirmation' ||
        /^\/store\/download\/[^/]+$/.test(cleanPath) ||
        cleanPath.startsWith('/my-documents')) {
        const isDigitalDownload = /^\/store\/download\/[^/]+$/.test(cleanPath);
        const bodyHtml = `
      <div class="max-w-2xl mx-auto py-16 text-center space-y-4" aria-busy="true">
        <h1 class="text-xl sm:text-2xl font-bold text-navy">${isDigitalDownload ? 'Preparing Secure Download...' : 'Loading Portal...'}</h1>
        <p class="text-xs sm:text-sm text-slate-500">${isDigitalDownload ? 'Verifying your buyer account before starting the download.' : 'Checking credentials and loading secure application data.'}</p>
      </div>
    `;
        return buildResult(200, isDigitalDownload ? 'Secure Digital Download | India Cyber Cafe' : 'Portal | India Cyber Cafe', isDigitalDownload ? 'Authenticated digital product download at India Cyber Cafe.' : 'India Cyber Cafe portal dashboard.', cleanPath, bodyHtml, {
            robots: 'noindex, nofollow',
            omitInitialData: cleanPath.startsWith('/admin') || cleanPath === '/operator' || isDigitalDownload
        });
    }
    // 17. 404 NOT FOUND (Genuine 404 HTTP status code, NOT soft 404)
    const bodyHtml = `
    <div class="text-center py-16 sm:py-24 max-w-xl mx-auto space-y-6">
      <span class="text-6xl sm:text-7xl font-extrabold text-primary block">404</span>
      <h1 class="text-2xl sm:text-4xl font-extrabold text-navy">Page Not Found</h1>
      <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
        The page or service you are looking for does not exist, has been removed, or has changed address. Please verify the URL or use the direct links below to explore our full directory of digital services, CSC applications, official price list, and government document downloads.
      </p>
      <div class="flex flex-wrap items-center justify-center gap-3 pt-2">
        <a href="/" class="px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-primary text-white hover:bg-primary-dark transition-all shadow-sm">
          Return to Homepage
        </a>
        <a href="/services" class="px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-white text-navy border border-slate-300 hover:bg-slate-50 transition-all shadow-sm">
          All Services
        </a>
        <a href="/price-list" class="px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-white text-navy border border-slate-300 hover:bg-slate-50 transition-all shadow-sm">
          Price List
        </a>
        <a href="/forms-documents" class="px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-white text-navy border border-slate-300 hover:bg-slate-50 transition-all shadow-sm">
          Forms &amp; Documents
        </a>
      </div>
    </div>
  `;
    return buildResult(404, '404 Page Not Found | India Cyber Cafe', 'The requested URL was not found on India Cyber Cafe. Explore our public services, price list, or store products.', cleanPath, bodyHtml, {
        robots: 'noindex, nofollow',
        is404: true,
    });
}
/**
 * Injects rendered SSR content, metadata, canonical, OpenGraph, Twitter, and structured data into index.html
 */
export function injectSsrIntoTemplate(indexHtml, renderResult, options = {}) {
    if (!indexHtml)
        return '';
    const includeBodyHtml = options?.includeBodyHtml !== false;
    const { metadata, html } = renderResult;
    // Extract the inner HTML intended for #root (only injected for crawlers / unit checks)
    let rootContent = '';
    if (includeBodyHtml) {
        const match = html.match(/<div id="ssr-root-replacement">([\s\S]*?)<\/div>\s*$/);
        if (match) {
            rootContent = match[1];
        }
    }
    // Extract JSON-LD script and initial data script
    let headScripts = '';
    const scriptsMatch = html.match(/<script[\s\S]*?<\/script>/g);
    if (scriptsMatch) {
        headScripts = scriptsMatch.join('\n    ');
    }
    let modified = indexHtml;
    // 1. Replace <title>
    if (/<title>[^<]*<\/title>/i.test(modified)) {
        modified = modified.replace(/<title>[^<]*<\/title>/i, `<title>${metadata.title}</title>`);
    }
    else {
        modified = modified.replace('<head>', `<head>\n    <title>${metadata.title}</title>`);
    }
    // 2. Replace or inject <meta name="description">
    if (/<meta\s+name=["']description["'][^>]*>/i.test(modified)) {
        modified = modified.replace(/<meta\s+name=["']description["'][^>]*>/i, `<meta name="description" content="${metadata.description}" />`);
    }
    else {
        modified = modified.replace('</head>', `    <meta name="description" content="${metadata.description}" />\n  </head>`);
    }
    // 3. Replace or inject <meta name="robots">
    if (/<meta\s+name=["']robots["'][^>]*>/i.test(modified)) {
        modified = modified.replace(/<meta\s+name=["']robots["'][^>]*>/i, `<meta name="robots" content="${metadata.robots}" />`);
    }
    else {
        modified = modified.replace('</head>', `    <meta name="robots" content="${metadata.robots}" />\n  </head>`);
    }
    // 4. Replace or inject canonical link
    if (/<link\s+rel=["']canonical["'][^>]*>/i.test(modified)) {
        modified = modified.replace(/<link\s+rel=["']canonical["'][^>]*>/i, `<link rel="canonical" href="${metadata.canonicalUrl}" />`);
    }
    else {
        modified = modified.replace('</head>', `    <link rel="canonical" href="${metadata.canonicalUrl}" />\n  </head>`);
    }
    // 5. OpenGraph tags
    if (/<meta\s+property=["']og:title["'][^>]*>/i.test(modified)) {
        modified = modified.replace(/<meta\s+property=["']og:title["'][^>]*>/i, `<meta property="og:title" content="${metadata.title}" />`);
    }
    if (/<meta\s+property=["']og:description["'][^>]*>/i.test(modified)) {
        modified = modified.replace(/<meta\s+property=["']og:description["'][^>]*>/i, `<meta property="og:description" content="${metadata.description}" />`);
    }
    if (/<meta\s+property=["']og:url["'][^>]*>/i.test(modified)) {
        modified = modified.replace(/<meta\s+property=["']og:url["'][^>]*>/i, `<meta property="og:url" content="${metadata.canonicalUrl}" />`);
    }
    if (/<meta\s+property=["']og:type["'][^>]*>/i.test(modified)) {
        modified = modified.replace(/<meta\s+property=["']og:type["'][^>]*>/i, `<meta property="og:type" content="${metadata.ogType}" />`);
    }
    // 5b. Share image (WhatsApp / Facebook / Telegram / X thumbnails) - page-specific image
    const imageTags = [
        `<meta property="og:image" content="${metadata.image}" />`,
        `<meta property="og:image:secure_url" content="${metadata.image}" />`,
        `<meta property="og:image:alt" content="${metadata.title}" />`,
        `<meta name="twitter:image" content="${metadata.image}" />`,
    ];
    const isOptimisedImage = metadata.image.includes(`${OG_IMAGE_PATH}?`);
    const imageType = isOptimisedImage
        ? 'image/jpeg'
        : /\.png(\?|$)/i.test(metadata.image)
            ? 'image/png'
            : /\.jpe?g(\?|$)/i.test(metadata.image)
                ? 'image/jpeg'
                : /\.webp(\?|$)/i.test(metadata.image)
                    ? 'image/webp'
                    : '';
    if (imageType)
        imageTags.push(`<meta property="og:image:type" content="${imageType}" />`);
    if (isOptimisedImage) {
        imageTags.push(`<meta property="og:image:width" content="${OG_IMAGE_WIDTH}" />`);
        imageTags.push(`<meta property="og:image:height" content="${OG_IMAGE_HEIGHT}" />`);
    }
    modified = modified.replace(/\s*<meta\s+(?:property|name)=["'](?:og:image(?::[a-z_]+)?|twitter:image(?::[a-z_]+)?)["'][^>]*>/gi, '');
    modified = modified.replace('</head>', `    ${imageTags.join('\n    ')}\n  </head>`);
    // 6. Twitter tags
    if (/<meta\s+(?:property|name)=["']twitter:title["'][^>]*>/i.test(modified)) {
        modified = modified.replace(/<meta\s+(?:property|name)=["']twitter:title["'][^>]*>/i, `<meta name="twitter:title" content="${metadata.title}" />`);
    }
    if (/<meta\s+(?:property|name)=["']twitter:description["'][^>]*>/i.test(modified)) {
        modified = modified.replace(/<meta\s+(?:property|name)=["']twitter:description["'][^>]*>/i, `<meta name="twitter:description" content="${metadata.description}" />`);
    }
    // 7. Inject head scripts before </head>
    if (headScripts) {
        modified = modified.replace('</head>', `    ${headScripts}\n  </head>`);
    }
    // 8. Inject rendered semantic HTML into <div id="root"> when includeBodyHtml=true, else clean empty mount
    if (/<div id=["']root["']>[\s\S]*?<\/div>/i.test(modified)) {
        modified = modified.replace(/<div id=["']root["']>[\s\S]*?<\/div>/i, `<div id="root">${rootContent}</div>`);
    }
    else {
        modified = modified.replace('<body>', `<body>\n    <div id="root">${rootContent}</div>`);
    }
    return modified;
}
