import type { DocumentCategory, FormDocument, Product, ProductCategory, Service } from '../types';
import { slugify } from './shareUtils';
import { generateSlug } from './slugGenerator';

export interface PageTitleData {
  services?: Service[];
  products?: Product[];
  productCategories?: ProductCategory[];
  documents?: FormDocument[];
  documentCategories?: DocumentCategory[];
}

const STATIC_TITLES: Record<string, string> = {
  '/': 'India Cyber Cafe',
  '/services': 'Services',
  '/store': 'Store',
  '/store/order-confirmation': 'Order Confirmation',
  '/track': 'My Applications',
  '/track-order': 'Track Order',
  '/profile': 'Edit Profile',
  '/operator': 'Operator Panel',
  '/price-list': 'Price List',
  '/forms-documents': 'Forms & Documents',
  '/my-documents': 'My Documents',
  '/tools': 'Tools',
  '/tools/pdf': 'PDF Tools',
  '/tools/image': 'Image Tools',
  '/tools/pdf/pdf-to-image': 'PDF to Image',
  '/tools/pdf/compress-pdf': 'Compress PDF',
  '/tools/pdf/protect-pdf': 'Protect PDF',
  '/tools/pdf/unlock-pdf': 'Unlock PDF',
  '/tools/pdf/edit-pdf': 'Edit PDF',
  '/tools/image/image-to-pdf': 'Images to PDF',
  '/tools/image/edit-image': 'Edit Image',
  '/tools/image/image-converter': 'Image Converter',
  '/login': 'Login',
  '/auth/google-start': 'Sign in with Google',
  '/register': 'Create Account',
  '/forgot-password': 'Forgot Password',
  '/reset-password': 'Reset Password',
  '/about': 'About Us',
  '/contact': 'Contact Us',
  '/privacy-request': 'Privacy Request',
  '/privacy-request/track': 'Track Privacy Request',
  '/account/delete': 'Data & Account Deletion',
  '/account/delete-data': 'Delete Personal Data',
  '/account/delete-account': 'Delete Account',
  '/pay': 'Payment',
  '/sitemap.html': 'Sitemap',
  '/404': 'Page Not Found',
};

const LEGAL_TITLES: Record<string, string> = {
  privacy: 'Privacy Policy',
  terms: 'Terms of Service',
  refund: 'Refund & Cancellation',
  disclaimer: 'Disclaimer',
  about: 'About Us',
  contact: 'Contact Us',
};

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function prettifySlug(slug: string): string {
  return safeDecode(slug)
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, c => c.toUpperCase());
}

/** Title shown centered in the app header for the current route. */
export function resolvePageTitle(pathname: string, data: PageTitleData = {}): string {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (STATIC_TITLES[clean]) return STATIC_TITLES[clean];

  const parts = clean.split('/').filter(Boolean).map(safeDecode);
  const [first, second, third, fourth] = parts;

  switch (first) {
    case 'services': {
      const service = data.services?.find(s => s.id === second);
      if (third) {
        const sub = service?.subservices?.find(ss => slugify(ss.name) === third || ss.name === third);
        return sub?.name || prettifySlug(third);
      }
      return service?.name || 'Service Details';
    }
    case 'store': {
      if (second === 'download') return 'Digital Download';
      if (fourth === 'checkout') return 'Checkout';
      if (third) {
        const product =
          data.products?.find(p => p.id === third) ||
          data.products?.find(p => Boolean(p.permalink) && p.permalink === third);
        return product?.name || 'Product Details';
      }
      const category = data.productCategories?.find(c => c.id === second || c.id.toLowerCase() === String(second).toLowerCase());
      return category?.name || prettifySlug(String(second));
    }
    case 'forms-documents': {
      if (third) {
        const doc = data.documents?.find(d => generateSlug(d.name) === third || d.id === third);
        return doc?.name || prettifySlug(third);
      }
      const cat = data.documentCategories?.find(c => generateSlug(c.name) === second || c.id === second);
      return cat?.name || prettifySlug(String(second));
    }
    case 'legal':
      return LEGAL_TITLES[String(second)] || 'Legal';
    case 'track':
      return 'Application Details';
    case 'operator':
      return 'Application Details';
    case 'admin':
      return second ? `Admin · ${prettifySlug(second)}` : 'Admin Panel';
    case 'my-documents':
      return 'My Documents';
    default:
      return 'Page Not Found';
  }
}
