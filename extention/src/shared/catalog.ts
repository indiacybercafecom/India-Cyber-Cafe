export type ExtToolId =
  | 'edit-pdf'
  | 'pdf-to-image'
  | 'merge-pdf'
  | 'split-pdf'
  | 'compress-pdf'
  | 'pdf-to-office'
  | 'protect-pdf'
  | 'unlock-pdf'
  | 'image-converter'
  | 'edit-image'
  | 'image-to-pdf';

export type ExtToolCategory = 'pdf' | 'image';

export interface ExtCatalogItem {
  id: string;
  toolId?: ExtToolId;
  category: ExtToolCategory;
  title: string;
  description: string;
  icon: string;
  route?: string;
  comingSoon?: boolean;
}

/**
 * Verified inventory matching src/pages/Tools.tsx real tools:
 * 8 real PDF tools + 1 real Image tool.
 */
export const EXT_TOOL_CATALOG: ExtCatalogItem[] = [
  // PDF Tools (8 real)
  {
    id: 'edit-pdf',
    toolId: 'edit-pdf',
    category: 'pdf',
    title: 'Edit PDF',
    description: 'Add text, sign, page numbers, rotate, delete pages.',
    icon: 'file-pen',
    route: '/tools/pdf/edit-pdf',
  },
  {
    id: 'pdf-to-image',
    toolId: 'pdf-to-image',
    category: 'pdf',
    title: 'PDF to Image',
    description: 'Turn every PDF page into a JPG or PNG image.',
    icon: 'image',
    route: '/tools/pdf/pdf-to-image',
  },
  {
    id: 'merge-pdf',
    toolId: 'merge-pdf',
    category: 'pdf',
    title: 'Merge PDF',
    description: 'Join 2 or more PDFs into one PDF.',
    icon: 'layer-group',
    route: '/tools/pdf/merge-pdf',
  },
  {
    id: 'split-pdf',
    toolId: 'split-pdf',
    category: 'pdf',
    title: 'Split PDF',
    description: 'Save pages or page groups as new PDFs.',
    icon: 'file-text',
    route: '/tools/pdf/split-pdf',
  },
  {
    id: 'compress-pdf',
    toolId: 'compress-pdf',
    category: 'pdf',
    title: 'Compress PDF',
    description: 'Make a PDF smaller.',
    icon: 'minimize',
    route: '/tools/pdf/compress-pdf',
  },
  {
    id: 'pdf-to-office',
    toolId: 'pdf-to-office',
    category: 'pdf',
    title: 'PDF to Word, Excel, PPT',
    description: 'Convert a PDF to Word, Excel, PowerPoint or Text.',
    icon: 'file-text',
    route: '/tools/pdf/pdf-to-word-excel-ppt',
  },
  {
    id: 'protect-pdf',
    toolId: 'protect-pdf',
    category: 'pdf',
    title: 'Protect PDF',
    description: 'Lock a PDF with a password.',
    icon: 'lock',
    route: '/tools/pdf/protect-pdf',
  },
  {
    id: 'unlock-pdf',
    toolId: 'unlock-pdf',
    category: 'pdf',
    title: 'Unlock PDF',
    description: 'Remove password from a PDF.',
    icon: 'unlock',
    route: '/tools/pdf/unlock-pdf',
  },
  // Image Tools (3 real)
  {
    id: 'image-converter',
    toolId: 'image-converter',
    category: 'image',
    title: 'Image Converter',
    description: 'Convert JPG, PNG, WebP, AVIF, SVG, GIF, BMP & ICO.',
    icon: 'image',
    route: '/tools/image/image-converter',
  },
  {
    id: 'edit-image',
    toolId: 'edit-image',
    category: 'image',
    title: 'Edit Image',
    description: 'Crop, resize, bg remove, watermark, text, blur & filters.',
    icon: 'image',
    route: '/tools/image/edit-image',
  },
  {
    id: 'image-to-pdf',
    toolId: 'image-to-pdf',
    category: 'image',
    title: 'Images to PDF',
    description: 'Combine photos into one PDF file.',
    icon: 'file-text',
    route: '/tools/image/image-to-pdf',
  },
];

export function routeToToolId(path: string): ExtToolId | null {
  const clean = path.split('?')[0].replace(/\/+$/, '');
  const match = EXT_TOOL_CATALOG.find(item => item.route === clean && item.toolId);
  return match?.toolId ?? null;
}
