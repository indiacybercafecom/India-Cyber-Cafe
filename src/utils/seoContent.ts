/**
 * Shared SEO text helpers.
 *
 * Pure functions with no browser or Node dependencies so the same copy is
 * produced by the client (React + Helmet) and by the server-side crawler
 * renderer (src/server/universalHtmlRenderer.ts). Keeping both outputs
 * identical avoids "cloaking" mismatches between what bots and users see.
 */

export const SEO_BRAND = 'India Cyber Cafe';
export const SEO_TITLE_MAX = 60;
export const SEO_DESC_MAX = 160;
export const SEO_DESC_MIN = 120;

function collapse(text: unknown): string {
  return String(text ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Cut text at a word boundary without leaving half words like "Reference Bo". */
export function truncateAtWord(text: unknown, max: number): string {
  const clean = collapse(text);
  if (clean.length <= max) return clean;
  const slice = clean.slice(0, max + 1);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace > max * 0.6 ? slice.slice(0, lastSpace) : clean.slice(0, max);
  return cut.replace(/[\s,;:|\-–—&/(]+$/, '').trim();
}

/**
 * Build a SERP-friendly <title>.
 * - Keeps titles that already mention the brand.
 * - Appends " | India Cyber Cafe" only when it still fits in ~60 chars.
 * - Otherwise trims the page part at a word boundary so the brand still fits,
 *   unless that would make the page part too short to be meaningful.
 */
export function buildSeoTitle(rawTitle: unknown): string {
  const title = collapse(rawTitle);
  if (!title) return `${SEO_BRAND} - Digital Services & CSC Online Forms`;
  if (title.toLowerCase().includes(SEO_BRAND.toLowerCase())) {
    return title.length > 70 ? truncateAtWord(title, 70) : title;
  }
  const suffix = ` | ${SEO_BRAND}`;
  if (title.length + suffix.length <= SEO_TITLE_MAX + 5) return `${title}${suffix}`;
  const room = SEO_TITLE_MAX - suffix.length;
  if (room >= 25) {
    const trimmed = truncateAtWord(title, room);
    if (trimmed.length >= 20) return `${trimmed}${suffix}`;
  }
  return truncateAtWord(title, SEO_TITLE_MAX + 5);
}

/** Ensure a meta description is 120-160 chars by appending useful context. */
export function buildSeoDescription(primary: unknown, ...fillers: unknown[]): string {
  let desc = collapse(primary);
  for (const filler of fillers) {
    if (desc.length >= SEO_DESC_MIN) break;
    const extra = collapse(filler);
    if (!extra) continue;
    if (desc.toLowerCase().includes(extra.toLowerCase())) continue;
    desc = desc ? `${desc.replace(/[.\s]+$/, '')}. ${extra}` : extra;
  }
  if (desc.length > SEO_DESC_MAX) {
    // Prefer ending on a full sentence; otherwise cut at a word and add an ellipsis.
    const sentenceEnd = desc.slice(0, SEO_DESC_MAX).lastIndexOf('. ');
    if (sentenceEnd >= 100) return desc.slice(0, sentenceEnd + 1);
    return `${truncateAtWord(desc, SEO_DESC_MAX - 1)}…`;
  }
  // Close the sentence when there is room, so snippets don't end abruptly.
  return /[A-Za-z0-9)]$/.test(desc) ? `${desc}.` : desc;
}

/** Avoid copy like "Apply online for Apply New PAN Card". */
export function stripLeadingApply(name: unknown): string {
  return collapse(name).replace(/^apply\s+(for\s+)?/i, '').trim() || collapse(name);
}

export interface SeoFaqItem {
  question: string;
  answer: string;
}

interface SubserviceFaqInput {
  serviceName: string;
  subserviceName: string;
  charge?: number | string | null;
  requiredFields?: string[];
}

export function buildSubserviceDescription(input: SubserviceFaqInput): string {
  const topic = stripLeadingApply(input.subserviceName);
  const chargeText = input.charge !== undefined && input.charge !== null && input.charge !== '' ? ` Service charge ₹${input.charge}.` : '';
  return buildSeoDescription(
    `Apply for ${topic} (${collapse(input.serviceName)}) online at India Cyber Cafe.${chargeText} Document check, form filling and acknowledgment receipt`,
    'Fast processing with secure online submission and status tracking'
  );
}

/** FAQ copy shown on sub-service pages and emitted as FAQPage structured data. */
export function buildSubserviceFaqs(input: SubserviceFaqInput): SeoFaqItem[] {
  const topic = stripLeadingApply(input.subserviceName);
  const service = collapse(input.serviceName);
  const fields = (input.requiredFields || []).map(collapse).filter(Boolean).slice(0, 8);
  const hasCharge = input.charge !== undefined && input.charge !== null && input.charge !== '';

  const faqs: SeoFaqItem[] = [
    {
      question: `How can I apply for ${topic} online?`,
      answer: `Fill the online form on this page, upload the required documents and pay the service charge. Our operators check your documents and submit the ${topic} application (${service}) on the official portal for you.`,
    },
    {
      question: `What documents are required for ${topic}?`,
      answer: fields.length
        ? `Keep these ready: ${fields.join(', ')}. Clear scans or photos (PDF/JPG) are accepted.`
        : 'Keep a valid identity proof (Aadhaar / PAN / Voter ID), address proof and an active mobile number ready. Clear scans or photos (PDF/JPG) are accepted.',
    },
  ];

  if (hasCharge) {
    faqs.push({
      question: `What is the India Cyber Cafe charge for ${topic}?`,
      answer: `Our service charge for ${topic} is ₹${input.charge}. Any official government or portal fee, if applicable, is shown before payment.`,
    });
  }

  faqs.push(
    {
      question: `How long does ${topic} take?`,
      answer: 'Our team verifies and submits most applications within 24-48 working hours. Final approval time depends on the concerned government department.',
    },
    {
      question: `How do I track my ${topic} application?`,
      answer: 'After submission you get an application ID and acknowledgment. Sign in and open Track Applications, or use the Track Order page with your order ID.',
    }
  );

  return faqs;
}

export function buildFaqStructuredData(faqs: SeoFaqItem[]): Record<string, any> {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(f => ({
      '@type': 'Question',
      name: f.question,
      acceptedAnswer: { '@type': 'Answer', text: f.answer },
    })),
  };
}

export function buildDocumentDescription(name: unknown, categoryName: unknown, description?: unknown): string {
  const docName = collapse(name);
  const category = collapse(categoryName);
  return buildSeoDescription(
    description,
    `Download ${docName}${category ? ` (${category})` : ''} PDF free at India Cyber Cafe`,
    'Preview online, print or get form-filling help at our centre'
  );
}

export function buildFormsCategoryDescription(categoryName: unknown, count?: number): string {
  const category = collapse(categoryName);
  const countText = typeof count === 'number' && count > 0 ? `${count} ` : '';
  return buildSeoDescription(
    `Free download of ${countText}${category} PDF forms, formats and documents at India Cyber Cafe`,
    'Preview online, print, or get help filling and submitting government forms'
  );
}

export function buildStoreCategoryDescription(categoryName: unknown, categoryDescription?: unknown, count?: number): string {
  const category = collapse(categoryName);
  const countText = typeof count === 'number' && count > 0 ? ` ${count} ${count === 1 ? 'product' : 'products'} available.` : '';
  return buildSeoDescription(
    `Buy ${category} online at India Cyber Cafe Store.${countText}`,
    categoryDescription,
    'Secure UPI/card payment, genuine products and fast delivery across India'
  );
}

/** Public URL slug for a store product: admin-set permalink first, then the id. */
export function productUrlSlug(product: { id?: string; permalink?: string | null }): string {
  const permalink = collapse(product?.permalink || '');
  return permalink || String(product?.id || '');
}

/** Single source of truth for the business NAP (name, address, phone) used in schema & pages. */
export const ICC_BUSINESS = {
  name: 'India Cyber Cafe',
  url: 'https://b.indiacybercafe.com/',
  phone: '+91-9203251821',
  email: 'icc@indiacybercafe.com',
  streetAddress: 'House No. 72, Ward No. 04, Jobgarh, Post Daga Bargawan, Tehsil Bargawan',
  locality: 'Singrauli',
  region: 'Madhya Pradesh',
  postalCode: '486886',
  country: 'IN',
  displayAddress: 'House No. 72, Ward No. 04, Jobgarh, Post Daga Bargawan, Tehsil Bargawan, Singrauli, MP - 486886, India',
  logo: 'https://indiacybercafe.com/wp-content/uploads/2026/02/icc-logo-bgremoved.png',
};

export function buildLocalBusinessStructuredData(): Record<string, any> {
  return {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    '@id': `${ICC_BUSINESS.url}#localbusiness`,
    name: ICC_BUSINESS.name,
    url: ICC_BUSINESS.url,
    logo: ICC_BUSINESS.logo,
    image: ICC_BUSINESS.logo,
    telephone: ICC_BUSINESS.phone,
    email: ICC_BUSINESS.email,
    priceRange: '₹',
    address: {
      '@type': 'PostalAddress',
      streetAddress: ICC_BUSINESS.streetAddress,
      addressLocality: ICC_BUSINESS.locality,
      addressRegion: ICC_BUSINESS.region,
      postalCode: ICC_BUSINESS.postalCode,
      addressCountry: ICC_BUSINESS.country,
    },
    openingHoursSpecification: [
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
        opens: '09:00',
        closes: '20:00',
      },
    ],
    areaServed: 'IN',
  };
}

export interface ToolSeoBreadcrumb {
  label: string;
  href?: string;
}

export interface ToolSeoStep {
  name: string;
  text: string;
}

export interface ToolSeoLink {
  label: string;
  href: string;
  description: string;
}

export interface ToolSeoPage {
  path: string;
  title: string;
  heading: string;
  subtitle: string;
  description: string;
  keywords: string;
  priority: string;
  changefreq: string;
  appType: 'CollectionPage' | 'WebApplication';
  appName: string;
  summary: string;
  breadcrumbs: ToolSeoBreadcrumb[];
  highlights: string[];
  steps?: ToolSeoStep[];
  faqs: SeoFaqItem[];
  relatedLinks: ToolSeoLink[];
}

export const TOOLS_SEO_PAGES: Record<string, ToolSeoPage> = {
  '/tools': {
    path: '/tools',
    title: 'Free Online PDF & Image Tools',
    heading: 'Free Online Tools',
    subtitle: 'Free PDF and image tools that work right in your browser',
    description:
      'Free browser-based PDF and image tools by India Cyber Cafe. Convert PDF to JPG or PNG and combine photos into one PDF privately with no uploads.',
    keywords:
      'free online tools, PDF tools, image tools, PDF to image, PDF to JPG, PDF to PNG, image to PDF, JPG to PDF, photo to PDF, online document converter, India Cyber Cafe tools',
    priority: '0.8',
    changefreq: 'weekly',
    appType: 'CollectionPage',
    appName: 'India Cyber Cafe Free Online Tools',
    summary:
      'Prepare documents for online government forms, job applications, admissions, and office work in seconds. Every tool runs locally inside your browser so sensitive PDFs and photos never leave your device.',
    breadcrumbs: [{ label: 'Home', href: '/' }, { label: 'Tools' }],
    highlights: [
      '100% browser-based processing — your PDFs and photos are never uploaded to any server.',
      'Free to use on mobile, tablet, and desktop with no sign-up or watermark.',
      'Built for Indian cyber cafe and form-filling workflows (PAN, Aadhaar, exam & certificate uploads).',
    ],
    faqs: [
      {
        question: 'Are these PDF and image tools free to use?',
        answer:
          'Yes. All tools on India Cyber Cafe are completely free to use with no account, subscription, or watermark.',
      },
      {
        question: 'Are my PDFs or photos uploaded to a server?',
        answer:
          'No. File conversion happens locally in your browser on your own device. Your documents are not uploaded or stored on our servers.',
      },
      {
        question: 'Which tools are available right now?',
        answer:
          'You can use PDF to Image (convert PDF pages to JPG or PNG) and Images to PDF (combine JPG, PNG, WebP, and other photos into a single PDF).',
      },
      {
        question: 'Do these tools work on Android and iPhone browsers?',
        answer:
          'Yes. Both tools are mobile-friendly and work directly inside Chrome, Safari, Edge, and other modern browsers without installing an app.',
      },
    ],
    relatedLinks: [
      { label: 'PDF Tools', href: '/tools/pdf', description: 'Convert PDF pages into high-resolution JPG or PNG images.' },
      { label: 'Image Tools', href: '/tools/image', description: 'Combine multiple photos into a clean single PDF file.' },
      { label: 'PDF to Image Converter', href: '/tools/pdf/pdf-to-image', description: 'Turn every page of a PDF into downloadable JPG or PNG files.' },
      { label: 'Images to PDF Converter', href: '/tools/image/image-to-pdf', description: 'Merge JPG, PNG, or WebP images into an A4 or fit-size PDF.' },
      { label: 'Forms & Documents', href: '/forms-documents', description: 'Download free verified PDF application forms and formats.' },
    ],
  },
  '/tools/pdf': {
    path: '/tools/pdf',
    title: 'Free PDF Tools - Convert & Manage PDFs',
    heading: 'PDF Tools',
    subtitle: 'Free PDF utilities that run privately in your browser',
    description:
      'Free online PDF tools by India Cyber Cafe. Convert PDF pages to crisp JPG or PNG images right in your browser with no file upload or watermark.',
    keywords:
      'PDF tools, free PDF tools, PDF to image, PDF to JPG, PDF to PNG, extract PDF pages as images, online PDF converter India',
    priority: '0.7',
    changefreq: 'weekly',
    appType: 'CollectionPage',
    appName: 'India Cyber Cafe PDF Tools',
    summary:
      'Quickly convert multi-page PDF documents into shareable images directly on your phone or computer. Ideal for uploading single pages to online portals, WhatsApp sharing, and printing.',
    breadcrumbs: [
      { label: 'Home', href: '/' },
      { label: 'Tools', href: '/tools' },
      { label: 'PDF Tools' },
    ],
    highlights: [
      'Export PDF pages as JPG or PNG with Normal or High clarity.',
      'Private client-side rendering powered by your browser.',
      'Works fast for certificates, receipts, forms, and scanned PDFs.',
    ],
    faqs: [
      {
        question: 'Can I convert a PDF to JPG or PNG on my phone?',
        answer:
          'Yes. Open PDF to Image in your mobile browser, choose a PDF from your phone storage, select JPG or PNG, and download each page image.',
      },
      {
        question: 'Does PDF conversion keep good text clarity?',
        answer:
          'Yes. Selecting High quality renders pages at higher resolution so small text on forms, receipts, and certificates remains sharp.',
      },
      {
        question: 'Can I convert password-protected PDFs?',
        answer:
          'No. Password-protected PDFs cannot be read directly until unlocked. Please remove the password first and try again.',
      },
    ],
    relatedLinks: [
      { label: 'PDF to Image Converter', href: '/tools/pdf/pdf-to-image', description: 'Convert PDF pages to JPG or PNG images instantly.' },
      { label: 'Images to PDF Converter', href: '/tools/image/image-to-pdf', description: 'Combine photos back into a single PDF document.' },
      { label: 'Image Tools', href: '/tools/image', description: 'Explore free browser-based photo and image utilities.' },
      { label: 'All Online Tools', href: '/tools', description: 'Browse every free tool and the quick-command assistant.' },
    ],
  },
  '/tools/image': {
    path: '/tools/image',
    title: 'Free Image Tools - Photo to PDF & More',
    heading: 'Image Tools',
    subtitle: 'Free image utilities that run privately in your browser',
    description:
      'Free online image tools by India Cyber Cafe. Combine JPG, PNG, and WebP photos into a clean A4 PDF privately in your browser with zero uploads.',
    keywords:
      'image tools, free image tools, image to PDF, photo to PDF, JPG to PDF, PNG to PDF, WebP to PDF, combine images into PDF online',
    priority: '0.7',
    changefreq: 'weekly',
    appType: 'CollectionPage',
    appName: 'India Cyber Cafe Image Tools',
    summary:
      'Turn scanned photos, ID card sides, mark sheets, and receipts into one well-ordered PDF ready for government portals, emails, and job applications.',
    breadcrumbs: [
      { label: 'Home', href: '/' },
      { label: 'Tools', href: '/tools' },
      { label: 'Image Tools' },
    ],
    highlights: [
      'Supports JPG, PNG, WebP, and other common browser image formats.',
      'Reorder or remove photos before creating the final PDF.',
      'Choose A4 page size (Auto, Portrait, Landscape) or exact image dimensions.',
    ],
    faqs: [
      {
        question: 'Which image formats can I combine into a PDF?',
        answer:
          'You can add JPG, JPEG, PNG, WebP, and other image types supported by your browser, even mixed together in the same PDF.',
      },
      {
        question: 'Can I change the page order before saving the PDF?',
        answer:
          'Yes. Use the arrow buttons under each photo to move pages left or right, or the trash button to remove a photo.',
      },
      {
        question: 'Are my photos uploaded anywhere?',
        answer:
          'No. The PDF is built entirely inside your browser on your own device, keeping ID proofs and personal photos private.',
      },
    ],
    relatedLinks: [
      { label: 'Images to PDF Converter', href: '/tools/image/image-to-pdf', description: 'Combine multiple photos into one ordered PDF file.' },
      { label: 'PDF to Image Converter', href: '/tools/pdf/pdf-to-image', description: 'Extract pages from any PDF as JPG or PNG images.' },
      { label: 'PDF Tools', href: '/tools/pdf', description: 'Explore free browser-based PDF conversion tools.' },
      { label: 'All Online Tools', href: '/tools', description: 'Browse every free tool and the quick-command assistant.' },
    ],
  },
  '/tools/pdf/pdf-to-image': {
    path: '/tools/pdf/pdf-to-image',
    title: 'PDF to Image Converter - PDF to JPG / PNG',
    heading: 'PDF to Image Converter',
    subtitle: 'Convert every page of a PDF into high-quality JPG or PNG images',
    description:
      'Convert PDF pages to high-quality JPG or PNG images free in your browser. Fast, private client-side conversion with no uploads or watermarks.',
    keywords:
      'PDF to image, PDF to JPG, PDF to PNG, convert PDF to image free, PDF page to JPG online, high quality PDF to image, PDF converter no upload',
    priority: '0.8',
    changefreq: 'weekly',
    appType: 'WebApplication',
    appName: 'PDF to Image Converter',
    summary:
      'Turn any multi-page PDF into individual JPG or PNG image files in seconds. All rendering happens locally inside your browser so your documents stay completely private.',
    breadcrumbs: [
      { label: 'Home', href: '/' },
      { label: 'Tools', href: '/tools' },
      { label: 'PDF Tools', href: '/tools/pdf' },
      { label: 'PDF to Image' },
    ],
    highlights: [
      'Choose JPG for smaller file size or PNG for crisp text and graphics.',
      'Select Normal or High quality rendering before converting.',
      'Download individual pages or save all converted images at once.',
      'Zero uploads, zero watermarks, and no registration required.',
    ],
    steps: [
      { name: 'Select a PDF file', text: 'Tap the upload box or drag and drop a PDF document from your device.' },
      { name: 'Choose format and quality', text: 'Pick JPG or PNG output format and choose Normal or High quality.' },
      { name: 'Convert to images', text: 'Click Convert to Images to render every PDF page directly inside your browser.' },
      { name: 'Download your images', text: 'Preview each page with file size details and download one page or all pages.' },
    ],
    faqs: [
      {
        question: 'Should I choose JPG or PNG when converting a PDF?',
        answer:
          'Choose JPG for smaller file sizes that upload easily to online application portals. Choose PNG when you want lossless, ultra-sharp text, signatures, or diagrams.',
      },
      {
        question: 'Is there any watermark added to converted images?',
        answer:
          'No. Converted JPG and PNG images are clean and watermark-free.',
      },
      {
        question: 'Is it safe to convert Aadhaar, PAN, or certificate PDFs here?',
        answer:
          'Yes. Files are processed strictly inside your browser using local memory and are never uploaded to our server.',
      },
      {
        question: 'What if my PDF has multiple pages?',
        answer:
          'Every page is converted and shown in order with its file size. You can download a single page or click Download All.',
      },
    ],
    relatedLinks: [
      { label: 'Images to PDF Converter', href: '/tools/image/image-to-pdf', description: 'Combine JPG, PNG, or WebP photos into a single PDF.' },
      { label: 'PDF Tools', href: '/tools/pdf', description: 'See all PDF utilities on India Cyber Cafe.' },
      { label: 'All Online Tools', href: '/tools', description: 'Return to the Tools hub and quick-command chat.' },
      { label: 'Forms & Documents', href: '/forms-documents', description: 'Download free official PDF forms and certificates.' },
    ],
  },
  '/tools/image/image-to-pdf': {
    path: '/tools/image/image-to-pdf',
    title: 'Images to PDF Converter - JPG / PNG to PDF',
    heading: 'Images to PDF Converter',
    subtitle: 'Combine JPG, PNG, and WebP photos into a single PDF file',
    description:
      'Combine JPG, PNG, and WebP photos into one PDF free in your browser. Choose A4 or fit size, portrait or landscape, with zero file uploads.',
    keywords:
      'image to PDF, images to PDF, JPG to PDF, PNG to PDF, photo to PDF, WebP to PDF, merge photos into PDF free, A4 photo to PDF converter',
    priority: '0.8',
    changefreq: 'weekly',
    appType: 'WebApplication',
    appName: 'Images to PDF Converter',
    summary:
      'Merge one or more photos into a clean, print-ready PDF directly in your browser. Arrange page order, pick A4 or original image dimensions, and keep your files private.',
    breadcrumbs: [
      { label: 'Home', href: '/' },
      { label: 'Tools', href: '/tools' },
      { label: 'Image Tools', href: '/tools/image' },
      { label: 'Images to PDF' },
    ],
    highlights: [
      'Add multiple JPG, PNG, WebP, or mobile camera photos in one go.',
      'Reorder pages easily or remove unwanted images before exporting.',
      'Pick A4 (Auto, Portrait, or Landscape) or Same as image page sizing.',
      'Private client-side PDF generation with no server upload or watermark.',
    ],
    steps: [
      { name: 'Upload your photos', text: 'Tap the upload box or drag and drop one or more images from your device.' },
      { name: 'Arrange page order', text: 'Use the left and right arrows to put pages in the exact sequence you need.' },
      { name: 'Pick page size and orientation', text: 'Choose A4 with Auto, Portrait, or Landscape orientation, or select Same as image.' },
      { name: 'Create and save PDF', text: 'Click Create PDF to generate and instantly download your combined PDF file.' },
    ],
    faqs: [
      {
        question: 'Can I merge multiple photos into one A4 PDF?',
        answer:
          'Yes. Select all your photos, keep page size set to A4, pick Auto/Portrait/Landscape orientation, and download a single combined PDF.',
      },
      {
        question: 'What does Auto orientation do?',
        answer:
          'Auto orientation automatically matches each A4 page to its photo: tall photos use portrait pages and wide photos use landscape pages.',
      },
      {
        question: 'When should I use "Same as image" page size?',
        answer:
          'Use Same as image when you want each PDF page to match the exact aspect ratio of its photo without white A4 margins.',
      },
      {
        question: 'Are my photos uploaded to a server?',
        answer:
          'No. The PDF is generated completely inside your browser, so personal documents and ID photos remain on your device.',
      },
    ],
    relatedLinks: [
      { label: 'PDF to Image Converter', href: '/tools/pdf/pdf-to-image', description: 'Convert PDF pages into high-resolution JPG or PNG images.' },
      { label: 'Image Tools', href: '/tools/image', description: 'See all image utilities on India Cyber Cafe.' },
      { label: 'All Online Tools', href: '/tools', description: 'Return to the Tools hub and quick-command chat.' },
      { label: 'Digital Services', href: '/services', description: 'Need help submitting forms online? Explore all services.' },
    ],
  },
};

export const TOOLS_SEO_LIST: ToolSeoPage[] = Object.values(TOOLS_SEO_PAGES);

export function getToolSeoPage(pathname: string): ToolSeoPage | undefined {
  const clean = (pathname || '').split('?')[0].replace(/\/+$/, '') || '/';
  return TOOLS_SEO_PAGES[clean];
}

export function buildToolStructuredData(
  page: ToolSeoPage,
  baseUrl: string = ICC_BUSINESS.url
): Record<string, any>[] {
  const root = baseUrl.replace(/\/+$/, '');
  const fullUrl = `${root}${page.path}`;

  const primarySchema: Record<string, any> =
    page.appType === 'WebApplication'
      ? {
          '@context': 'https://schema.org',
          '@type': 'WebApplication',
          name: page.appName,
          url: fullUrl,
          description: buildSeoDescription(page.description),
          applicationCategory: 'UtilitiesApplication',
          operatingSystem: 'Any',
          browserRequirements: 'Requires a modern web browser with JavaScript enabled.',
          isAccessibleForFree: true,
          inLanguage: 'en-IN',
          offers: {
            '@type': 'Offer',
            price: 0,
            priceCurrency: 'INR',
          },
          provider: {
            '@type': 'Organization',
            name: SEO_BRAND,
            url: `${root}/`,
          },
        }
      : {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: page.appName,
          url: fullUrl,
          description: buildSeoDescription(page.description),
          inLanguage: 'en-IN',
          isPartOf: {
            '@type': 'WebSite',
            name: SEO_BRAND,
            url: `${root}/`,
          },
          mainEntity: {
            '@type': 'ItemList',
            numberOfItems: page.relatedLinks.filter(l => l.href.startsWith('/tools')).length,
            itemListElement: page.relatedLinks
              .filter(l => l.href.startsWith('/tools'))
              .map((link, idx) => ({
                '@type': 'ListItem',
                position: idx + 1,
                name: link.label,
                url: `${root}${link.href}`,
              })),
          },
        };

  const breadcrumbSchema: Record<string, any> = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: page.breadcrumbs.map((crumb, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: crumb.label,
      item: crumb.href ? `${root}${crumb.href === '/' ? '' : crumb.href}` : fullUrl,
    })),
  };

  const schemas: Record<string, any>[] = [primarySchema, breadcrumbSchema];

  if (page.steps && page.steps.length > 0) {
    schemas.push({
      '@context': 'https://schema.org',
      '@type': 'HowTo',
      name: `How to use ${page.appName}`,
      description: page.summary,
      step: page.steps.map((step, idx) => ({
        '@type': 'HowToStep',
        position: idx + 1,
        name: step.name,
        text: step.text,
      })),
    });
  }

  if (page.faqs && page.faqs.length > 0) {
    schemas.push(buildFaqStructuredData(page.faqs));
  }

  return schemas;
}

