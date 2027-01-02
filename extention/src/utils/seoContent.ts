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
  breadcrumbs: { label: string; href?: string }[];
  relatedLinks: ToolSeoLink[];
}

const PAGES: Record<string, { heading: string; subtitle: string }> = {
  '/tools': { heading: 'AI Tools ICC', subtitle: 'PDF & image tools right in your browser' },
  '/tools/pdf': { heading: 'PDF Tools', subtitle: 'Local browser PDF utilities' },
  '/tools/image': { heading: 'Image Tools', subtitle: 'Local browser image utilities' },
  '/tools/pdf/edit-pdf': { heading: 'Edit PDF', subtitle: 'Add text, sign, page numbers, rotate, delete pages' },
  '/tools/pdf/pdf-to-image': { heading: 'PDF to Image', subtitle: 'Turn PDF pages into JPG or PNG images' },
  '/tools/pdf/merge-pdf': { heading: 'Merge PDF', subtitle: 'Join 2 or more PDFs into one PDF' },
  '/tools/pdf/split-pdf': { heading: 'Split PDF', subtitle: 'Save pages or page groups as new PDFs' },
  '/tools/pdf/compress-pdf': { heading: 'Compress PDF', subtitle: 'Reduce PDF file size in your browser' },
  '/tools/pdf/pdf-to-word-excel-ppt': { heading: 'PDF to Word, Excel, PPT', subtitle: 'Convert a PDF to DOCX, XLSX, PPTX or TXT' },
  '/tools/pdf/protect-pdf': { heading: 'Protect PDF', subtitle: 'Lock a PDF with a password' },
  '/tools/pdf/unlock-pdf': { heading: 'Unlock PDF', subtitle: 'Remove password from a PDF' },
  '/tools/image/image-converter': { heading: 'Image Converter', subtitle: 'Convert JPG, PNG, WebP, AVIF, SVG, GIF, BMP & ICO locally' },
  '/tools/image/edit-image': { heading: 'Edit Image', subtitle: 'Crop, resize, remove background, watermark, text, blur & filters' },
  '/tools/image/image-to-pdf': { heading: 'Images to PDF', subtitle: 'Combine JPG, PNG or WebP photos into one PDF' },
};

export function getToolSeoPage(path: string): ToolSeoPage | undefined {
  const clean = path.split('?')[0].replace(/\/+$/, '') || '/tools';
  const entry = PAGES[clean];
  if (!entry) return undefined;
  return {
    path: clean,
    title: entry.heading,
    heading: entry.heading,
    subtitle: entry.subtitle,
    description: entry.subtitle,
    keywords: '',
    breadcrumbs: [{ label: 'Tools', href: '/tools' }, { label: entry.heading }],
    relatedLinks: [],
  };
}

export function buildToolStructuredData() {
  return {};
}
