import { useEffect } from 'react';
import { Helmet } from 'react-helmet-async';
import { buildSeoTitle, buildSeoDescription } from '../utils/seoContent';

const DEFAULT_IMAGE = "https://indiacybercafe.com/wp-content/uploads/2026/02/icc-logo-bgremoved.png";
const DEFAULT_URL = "https://b.indiacybercafe.com";

interface SEOProps {
  title?: string;
  description?: string;
  keywords?: string;
  image?: string;
  url?: string;
  type?: string;
  author?: string;
  ogType?: 'website' | 'article' | 'product';
  structuredData?: Record<string, any> | Record<string, any>[];
  /** Set for private/utility pages (login, checkout, dashboards) that must not be indexed. */
  noindex?: boolean;
}

export function SEO({ 
  title = "India Cyber Cafe - Digital Seva Simplified", 
  description = "Apply for Government Services, Jobs & Documents online with India's trusted digital partner. Fast, secure, and reliable digital services.",
  keywords = "India Cyber Cafe, Digital Seva, Government Services, Online Application, CSC, Digital India",
  image,
  url,
  type = "website",
  author = "India Cyber Cafe",
  ogType = "website",
  structuredData,
  noindex = false
}: SEOProps) {
  const siteTitle = buildSeoTitle(title);
  const metaDescription = buildSeoDescription(
    description,
    'Apply online for government services, CSC forms and documents with India Cyber Cafe - fast, secure and reliable'
  );
  const robotsContent = noindex
    ? 'noindex, follow'
    : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';

  // Resolve fallback and ensure HTTPS URLs
  const rawImage = (image && image.startsWith('http') && !image.toLowerCase().endsWith('.mp4')) ? image : DEFAULT_IMAGE;
  const secureImageUrl = rawImage.startsWith('http://') ? rawImage.replace('http://', 'https://') : rawImage;

  const currentUrl = url || (typeof window !== 'undefined' ? window.location.href : DEFAULT_URL);
  const secureUrl = normalizeCanonicalUrl(currentUrl);

  // The server injects static <title>/<meta>/<link rel="canonical"> tags into index.html.
  // Helmet adds its own (data-rh) copies, so remove the static duplicates once this page's
  // SEO tags are mounted. Otherwise the rendered DOM carries two descriptions/canonicals.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const selectors = [
      'meta[name="description"]',
      'meta[name="keywords"]',
      'meta[name="robots"]',
      'meta[name="author"]',
      'link[rel="canonical"]',
      'meta[property="og:type"]',
      'meta[property="og:title"]',
      'meta[property="og:description"]',
      'meta[property="og:url"]',
      'meta[property="og:image"]',
      'meta[property="og:site_name"]',
      'meta[property="og:image:width"]',
      'meta[property="og:image:height"]',
      'meta[name="twitter:card"]',
      'meta[property="twitter:card"]',
      'meta[name="twitter:title"]',
      'meta[property="twitter:title"]',
      'meta[name="twitter:description"]',
      'meta[property="twitter:description"]',
      'meta[name="twitter:image"]',
      'meta[property="twitter:image"]',
      'script[type="application/ld+json"]',
    ];
    selectors.forEach(selector => {
      document.head.querySelectorAll(`${selector}:not([data-rh])`).forEach(node => node.remove());
    });
  }, [secureUrl, siteTitle]);

  const structuredDataList = Array.isArray(structuredData)
    ? structuredData.filter(Boolean)
    : structuredData
      ? [structuredData]
      : [];

  return (
    <Helmet>
      {/* Standard metadata tags */}
      <title>{siteTitle}</title>
      <meta name='description' content={metaDescription} />
      <meta name='keywords' content={keywords} />
      <meta name='author' content={author} />
      <meta name='language' content='English' />
      <meta name='robots' content={robotsContent} />

      {/* Open Graph / Facebook */}
      <meta property="og:type" content={ogType} />
      <meta property="og:title" content={siteTitle} />
      <meta property="og:description" content={metaDescription} />
      <meta property="og:image" content={secureImageUrl} />
      <meta property="og:image:secure_url" content={secureImageUrl} />
      <meta property="og:image:alt" content={siteTitle} />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta property="og:url" content={secureUrl} />
      <meta property="og:site_name" content="India Cyber Cafe" />

      {/* Twitter */}
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={siteTitle} />
      <meta name="twitter:description" content={metaDescription} />
      <meta name="twitter:image" content={secureImageUrl} />
      <meta name="twitter:image:alt" content={siteTitle} />
      <meta name="twitter:creator" content="@indiacybercafe" />
      
      {/* Canonical URL & Favicons */}
      <link rel="canonical" href={secureUrl} />
      <link rel="icon" href={DEFAULT_IMAGE} />
      <link rel="apple-touch-icon" href={DEFAULT_IMAGE} />

      {/* Additional SEO tags */}
      <meta name="mobile-web-app-capable" content="yes" />
      <meta name="apple-mobile-web-app-capable" content="yes" />
      <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
      <meta name="theme-color" content="#FF9933" />

      {/* Structured Data */}
      {structuredDataList.map((item, index) => (
        <script key={`ld-${index}`} type="application/ld+json">
          {JSON.stringify(item)}
        </script>
      ))}
    </Helmet>
  );
}

/** Canonical URL: https, production host, no query string, hash or trailing slash. */
function normalizeCanonicalUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, DEFAULT_URL);
    const isLocalHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(parsed.host);
    const origin = isLocalHost ? parsed.origin : DEFAULT_URL;
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${origin}${pathname === '/' ? '/' : pathname}`;
  } catch {
    return DEFAULT_URL;
  }
}
