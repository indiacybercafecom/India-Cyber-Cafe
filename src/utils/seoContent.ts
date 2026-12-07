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
