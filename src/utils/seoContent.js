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
function collapse(text) {
    return String(text ?? '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
/** Cut text at a word boundary without leaving half words like "Reference Bo". */
export function truncateAtWord(text, max) {
    const clean = collapse(text);
    if (clean.length <= max)
        return clean;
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
export function buildSeoTitle(rawTitle) {
    const title = collapse(rawTitle);
    if (!title)
        return `${SEO_BRAND} - Digital Services & CSC Online Forms`;
    if (title.toLowerCase().includes(SEO_BRAND.toLowerCase())) {
        return title.length > 70 ? truncateAtWord(title, 70) : title;
    }
    const suffix = ` | ${SEO_BRAND}`;
    if (title.length + suffix.length <= SEO_TITLE_MAX + 5)
        return `${title}${suffix}`;
    const room = SEO_TITLE_MAX - suffix.length;
    if (room >= 25) {
        const trimmed = truncateAtWord(title, room);
        if (trimmed.length >= 20)
            return `${trimmed}${suffix}`;
    }
    return truncateAtWord(title, SEO_TITLE_MAX + 5);
}
/** Ensure a meta description is 120-160 chars by appending useful context. */
export function buildSeoDescription(primary, ...fillers) {
    let desc = collapse(primary);
    for (const filler of fillers) {
        if (desc.length >= SEO_DESC_MIN)
            break;
        const extra = collapse(filler);
        if (!extra)
            continue;
        if (desc.toLowerCase().includes(extra.toLowerCase()))
            continue;
        desc = desc ? `${desc.replace(/[.\s]+$/, '')}. ${extra}` : extra;
    }
    if (desc.length > SEO_DESC_MAX) {
        // Prefer ending on a full sentence; otherwise cut at a word and add an ellipsis.
        const sentenceEnd = desc.slice(0, SEO_DESC_MAX).lastIndexOf('. ');
        if (sentenceEnd >= 100)
            return desc.slice(0, sentenceEnd + 1);
        return `${truncateAtWord(desc, SEO_DESC_MAX - 1)}…`;
    }
    // Close the sentence when there is room, so snippets don't end abruptly.
    return /[A-Za-z0-9)]$/.test(desc) ? `${desc}.` : desc;
}
/** Avoid copy like "Apply online for Apply New PAN Card". */
export function stripLeadingApply(name) {
    return collapse(name).replace(/^apply\s+(for\s+)?/i, '').trim() || collapse(name);
}
export function buildSubserviceDescription(input) {
    const topic = stripLeadingApply(input.subserviceName);
    const chargeText = input.charge !== undefined && input.charge !== null && input.charge !== '' ? ` Service charge ₹${input.charge}.` : '';
    return buildSeoDescription(`Apply for ${topic} (${collapse(input.serviceName)}) online at India Cyber Cafe.${chargeText} Document check, form filling and acknowledgment receipt`, 'Fast processing with secure online submission and status tracking');
}
/** FAQ copy shown on sub-service pages and emitted as FAQPage structured data. */
export function buildSubserviceFaqs(input) {
    const topic = stripLeadingApply(input.subserviceName);
    const service = collapse(input.serviceName);
    const fields = (input.requiredFields || []).map(collapse).filter(Boolean).slice(0, 8);
    const hasCharge = input.charge !== undefined && input.charge !== null && input.charge !== '';
    const faqs = [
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
    faqs.push({
        question: `How long does ${topic} take?`,
        answer: 'Our team verifies and submits most applications within 24-48 working hours. Final approval time depends on the concerned government department.',
    }, {
        question: `How do I track my ${topic} application?`,
        answer: 'After submission you get an application ID and acknowledgment. Sign in and open Track Applications, or use the Track Order page with your order ID.',
    });
    return faqs;
}
export function buildFaqStructuredData(faqs) {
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
export function buildDocumentDescription(name, categoryName, description) {
    const docName = collapse(name);
    const category = collapse(categoryName);
    return buildSeoDescription(description, `Download ${docName}${category ? ` (${category})` : ''} PDF free at India Cyber Cafe`, 'Preview online, print or get form-filling help at our centre');
}
export function buildFormsCategoryDescription(categoryName, count) {
    const category = collapse(categoryName);
    const countText = typeof count === 'number' && count > 0 ? `${count} ` : '';
    return buildSeoDescription(`Free download of ${countText}${category} PDF forms, formats and documents at India Cyber Cafe`, 'Preview online, print, or get help filling and submitting government forms');
}
export function buildStoreCategoryDescription(categoryName, categoryDescription, count) {
    const category = collapse(categoryName);
    const countText = typeof count === 'number' && count > 0 ? ` ${count} ${count === 1 ? 'product' : 'products'} available.` : '';
    return buildSeoDescription(`Buy ${category} online at India Cyber Cafe Store.${countText}`, categoryDescription, 'Secure UPI/card payment, genuine products and fast delivery across India');
}
/** Public URL slug for a store product: admin-set permalink first, then the id. */
export function productUrlSlug(product) {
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
export function buildLocalBusinessStructuredData() {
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
export const TOOLS_SEO_PAGES = {
    '/tools': {
        path: '/tools',
        title: 'Free Online PDF & Image Tools',
        heading: 'Free Online Tools',
        subtitle: 'Free PDF and image tools that work right in your browser',
        description: 'Free browser-based PDF and image tools by India Cyber Cafe. Convert PDF to JPG or PNG and combine photos into one PDF privately with no uploads.',
        keywords: 'free online tools, PDF tools, image tools, PDF to image, PDF to JPG, PDF to PNG, image to PDF, JPG to PDF, photo to PDF, online document converter, India Cyber Cafe tools',
        priority: '0.8',
        changefreq: 'weekly',
        appType: 'CollectionPage',
        appName: 'India Cyber Cafe Free Online Tools',
        summary: 'Prepare documents for online government forms, job applications, admissions, and office work in seconds. Every tool runs locally inside your browser so sensitive PDFs and photos never leave your device.',
        breadcrumbs: [{ label: 'Home', href: '/' }, { label: 'Tools' }],
        highlights: [],
        faqs: [],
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
        description: 'Free online PDF tools by India Cyber Cafe. Convert PDF pages to crisp JPG or PNG images right in your browser with no file upload or watermark.',
        keywords: 'PDF tools, free PDF tools, PDF to image, PDF to JPG, PDF to PNG, extract PDF pages as images, online PDF converter India',
        priority: '0.7',
        changefreq: 'weekly',
        appType: 'CollectionPage',
        appName: 'India Cyber Cafe PDF Tools',
        summary: 'Quickly convert multi-page PDF documents into shareable images directly on your phone or computer. Ideal for uploading single pages to online portals, WhatsApp sharing, and printing.',
        breadcrumbs: [
            { label: 'Home', href: '/' },
            { label: 'Tools', href: '/tools' },
            { label: 'PDF Tools' },
        ],
        highlights: [],
        faqs: [],
        relatedLinks: [
            { label: 'PDF to Image Converter', href: '/tools/pdf/pdf-to-image', description: 'Convert PDF pages to JPG or PNG images instantly.' },
            { label: 'Images to PDF Converter', href: '/tools/image/image-to-pdf', description: 'Combine photos back into a single PDF document.' },
            { label: 'Image Tools', href: '/tools/image', description: 'Explore free browser-based photo and image utilities.' },
            { label: 'All Online Tools', href: '/tools', description: 'Browse every free tool and the quick-command assistant.' },
        ],
    },
    '/tools/pdf/merge-pdf': {
        path: '/tools/pdf/merge-pdf',
        title: 'Merge PDF - Combine PDF Files Free',
        heading: 'Merge PDF',
        subtitle: 'Join 2 or more PDF files into one PDF',
        description: 'Merge PDF files free in your browser. Combine 2 or more PDFs into one file in any order. Private, fast, no upload and no watermark.',
        keywords: 'merge PDF, combine PDF, join PDF files, PDF merger free, merge PDF online no upload, PDF jodo',
        priority: '0.8',
        changefreq: 'weekly',
        appType: 'WebApplication',
        appName: 'Merge PDF',
        summary: '',
        breadcrumbs: [
            { label: 'Home', href: '/' },
            { label: 'Tools', href: '/tools' },
            { label: 'PDF Tools', href: '/tools/pdf' },
            { label: 'Merge PDF' },
        ],
        highlights: [],
        faqs: [],
        relatedLinks: [],
    },
    '/tools/pdf/split-pdf': {
        path: '/tools/pdf/split-pdf',
        title: 'Split PDF - Separate PDF Pages Free',
        heading: 'Split PDF',
        subtitle: 'Save every page, chosen pages or page groups as new PDFs',
        description: 'Split PDF files free in your browser. Save every page as a PDF, extract chosen pages, or split into page groups. Private, no upload, no watermark.',
        keywords: 'split PDF, separate PDF pages, extract PDF pages, PDF splitter free, split PDF online no upload, PDF alag karo',
        priority: '0.8',
        changefreq: 'weekly',
        appType: 'WebApplication',
        appName: 'Split PDF',
        summary: '',
        breadcrumbs: [
            { label: 'Home', href: '/' },
            { label: 'Tools', href: '/tools' },
            { label: 'PDF Tools', href: '/tools/pdf' },
            { label: 'Split PDF' },
        ],
        highlights: [],
        faqs: [],
        relatedLinks: [],
    },
    '/tools/image': {
        path: '/tools/image',
        title: 'Free Image Tools - Photo to PDF & More',
        heading: 'Image Tools',
        subtitle: 'Free image utilities that run privately in your browser',
        description: 'Free online image tools by India Cyber Cafe. Combine JPG, PNG, and WebP photos into a clean A4 PDF privately in your browser with zero uploads.',
        keywords: 'image tools, free image tools, image to PDF, photo to PDF, JPG to PDF, PNG to PDF, WebP to PDF, combine images into PDF online',
        priority: '0.7',
        changefreq: 'weekly',
        appType: 'CollectionPage',
        appName: 'India Cyber Cafe Image Tools',
        summary: 'Turn scanned photos, ID card sides, mark sheets, and receipts into one well-ordered PDF ready for government portals, emails, and job applications.',
        breadcrumbs: [
            { label: 'Home', href: '/' },
            { label: 'Tools', href: '/tools' },
            { label: 'Image Tools' },
        ],
        highlights: [],
        faqs: [],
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
        description: 'Convert PDF pages to high-quality JPG or PNG images free in your browser. Fast, private client-side conversion with no uploads or watermarks.',
        keywords: 'PDF to image, PDF to JPG, PDF to PNG, convert PDF to image free, PDF page to JPG online, high quality PDF to image, PDF converter no upload',
        priority: '0.8',
        changefreq: 'weekly',
        appType: 'WebApplication',
        appName: 'PDF to Image Converter',
        summary: 'Turn any multi-page PDF into individual JPG or PNG image files in seconds. All rendering happens locally inside your browser so your documents stay completely private.',
        breadcrumbs: [
            { label: 'Home', href: '/' },
            { label: 'Tools', href: '/tools' },
            { label: 'PDF Tools', href: '/tools/pdf' },
            { label: 'PDF to Image' },
        ],
        highlights: [],
        faqs: [],
        relatedLinks: [
            { label: 'Images to PDF Converter', href: '/tools/image/image-to-pdf', description: 'Combine JPG, PNG, or WebP photos into a single PDF.' },
            { label: 'PDF Tools', href: '/tools/pdf', description: 'See all PDF utilities on India Cyber Cafe.' },
            { label: 'All Online Tools', href: '/tools', description: 'Return to the Tools hub and quick-command chat.' },
            { label: 'Forms & Documents', href: '/forms-documents', description: 'Download free official PDF forms and certificates.' },
        ],
    },
    '/tools/pdf/pdf-to-word-excel-ppt': {
        path: '/tools/pdf/pdf-to-word-excel-ppt',
        title: 'PDF to Word, Excel, PPT Converter Free',
        heading: 'PDF to Word, Excel, PPT',
        subtitle: 'Convert a PDF to Word, Excel, PowerPoint or Text',
        description: 'Convert PDF to Word, Excel, PowerPoint or Text free in your browser. Editable DOCX, XLSX and PPTX files. Private, no upload and no watermark.',
        keywords: 'PDF to Word, PDF to Excel, PDF to PPT, PDF to PowerPoint, PDF to DOCX, PDF to text, PDF converter free no upload',
        priority: '0.8',
        changefreq: 'weekly',
        appType: 'WebApplication',
        appName: 'PDF to Word, Excel, PPT',
        summary: '',
        breadcrumbs: [
            { label: 'Home', href: '/' },
            { label: 'Tools', href: '/tools' },
            { label: 'PDF Tools', href: '/tools/pdf' },
            { label: 'PDF to Word, Excel, PPT' },
        ],
        highlights: [],
        faqs: [],
        relatedLinks: [],
    },
    '/tools/pdf/compress-pdf': {
        path: '/tools/pdf/compress-pdf',
        title: 'Compress PDF Online Free - Reduce PDF Size',
        heading: 'Compress PDF',
        subtitle: 'Reduce PDF file size right in your browser with no uploads',
        description: 'Compress PDF files free in your browser to reduce file size for online forms and uploads. Choose quality level with zero uploads or watermarks.',
        keywords: 'compress PDF, reduce PDF size, PDF compressor online free, shrink PDF, make PDF smaller, compress PDF under 200kb, compress PDF no upload, India Cyber Cafe',
        priority: '0.8',
        changefreq: 'weekly',
        appType: 'WebApplication',
        appName: 'Compress PDF',
        summary: 'Make large PDF files smaller right in your browser for government forms, job portals, and email attachments. Your PDF never leaves your device.',
        breadcrumbs: [
            { label: 'Home', href: '/' },
            { label: 'Tools', href: '/tools' },
            { label: 'PDF Tools', href: '/tools/pdf' },
            { label: 'Compress PDF' },
        ],
        highlights: [],
        faqs: [],
        relatedLinks: [],
    },
    '/tools/pdf/protect-pdf': {
        path: '/tools/pdf/protect-pdf',
        title: 'Protect PDF with Password Online Free',
        heading: 'Protect PDF',
        subtitle: 'Lock your PDF with a password right in your browser',
        description: 'Add password protection to any PDF free in your browser. Real RC4 128-bit encryption with zero file uploads — your PDF and password never leave your device.',
        keywords: 'protect PDF, lock PDF, PDF password protect, encrypt PDF online free, add password to PDF, secure PDF no upload, India Cyber Cafe',
        priority: '0.8',
        changefreq: 'weekly',
        appType: 'WebApplication',
        appName: 'Protect PDF',
        summary: 'Lock sensitive PDF documents with a password directly inside your browser so nobody can open them without it.',
        breadcrumbs: [
            { label: 'Home', href: '/' },
            { label: 'Tools', href: '/tools' },
            { label: 'PDF Tools', href: '/tools/pdf' },
            { label: 'Protect PDF' },
        ],
        highlights: [],
        faqs: [],
        relatedLinks: [],
    },
    '/tools/pdf/edit-pdf': {
        path: '/tools/pdf/edit-pdf',
        title: 'Edit PDF Online Free - Add Text, Sign, Page Numbers',
        heading: 'Edit PDF',
        subtitle: 'Text, sign, page numbers, rotate, delete and more - all in one place',
        description: 'Edit PDF free in your browser: add text, signature, images, highlight, whiteout, shapes, page numbers, watermark and header/footer. Rotate, delete, reorder, duplicate and add pages with zero uploads.',
        keywords: 'edit PDF, PDF editor online free, add text to PDF, sign PDF, add page numbers to PDF, rotate PDF, delete PDF pages, reorder PDF pages, watermark PDF, whiteout PDF, India Cyber Cafe',
        priority: '0.9',
        changefreq: 'weekly',
        appType: 'WebApplication',
        appName: 'Edit PDF',
        summary: 'A full PDF editor in your browser. Add text, signatures, images and page numbers, and rotate, delete or reorder pages. Files never leave your device.',
        breadcrumbs: [
            { label: 'Home', href: '/' },
            { label: 'Tools', href: '/tools' },
            { label: 'PDF Tools', href: '/tools/pdf' },
            { label: 'Edit PDF' },
        ],
        highlights: [],
        faqs: [],
        relatedLinks: [],
    },
    '/tools/pdf/unlock-pdf': {
        path: '/tools/pdf/unlock-pdf',
        title: 'Unlock PDF - Remove Password Online Free',
        heading: 'Unlock PDF',
        subtitle: 'Remove password protection from a PDF right in your browser',
        description: 'Unlock password-protected PDF files free in your browser. Enter your password once to save an unlocked copy locally with zero uploads.',
        keywords: 'unlock PDF, remove PDF password, decrypt PDF online free, open locked PDF, PDF password remover no upload, India Cyber Cafe',
        priority: '0.8',
        changefreq: 'weekly',
        appType: 'WebApplication',
        appName: 'Unlock PDF',
        summary: 'Remove the password from your own locked PDF files right in your browser. Files and passwords never leave your device.',
        breadcrumbs: [
            { label: 'Home', href: '/' },
            { label: 'Tools', href: '/tools' },
            { label: 'PDF Tools', href: '/tools/pdf' },
            { label: 'Unlock PDF' },
        ],
        highlights: [],
        faqs: [],
        relatedLinks: [],
    },
    '/tools/image/edit-image': {
        path: '/tools/image/edit-image',
        title: 'Edit Image Online Free - Crop, Resize, Filters, Text, Blur',
        heading: 'Edit Image',
        subtitle: 'Crop, resize, rotate, filters, text, blur, watermark and background - all in one place',
        description: 'Edit photos free in your browser: crop, resize to form size or KB limit, rotate, flip, adjust brightness, filters, black and white, add text, draw, blur or pixelate, watermark, logo, remove background, border and round corners. No uploads.',
        keywords: 'edit image, photo editor online free, crop image, resize image, resize photo in KB, passport size photo, rotate image, flip image, black and white photo, add text to image, blur image, pixelate image, watermark image, add logo to image, remove background, change background color, round corners, add border, India Cyber Cafe',
        priority: '0.9',
        changefreq: 'weekly',
        appType: 'WebApplication',
        appName: 'Edit Image',
        summary: 'A full photo editor in your browser. Crop, resize, add text, blur, watermark and change the background. Files never leave your device.',
        breadcrumbs: [
            { label: 'Home', href: '/' },
            { label: 'Tools', href: '/tools' },
            { label: 'Image Tools', href: '/tools/image' },
            { label: 'Edit Image' },
        ],
        highlights: [],
        faqs: [],
        relatedLinks: [],
    },
    '/tools/image/image-converter': {
        path: '/tools/image/image-converter',
        title: 'Image Converter - JPG, PNG, WebP, AVIF, SVG, GIF, BMP, ICO',
        heading: 'Image Converter',
        subtitle: 'Convert between JPG, PNG, WebP, AVIF, SVG, GIF, BMP and ICO right on your device',
        description: 'Convert JPG, PNG, WebP, AVIF, SVG, GIF, BMP and ICO images free in your browser. Batch convert with ZIP download and zero file uploads.',
        keywords: 'image converter, jpg to png, png to jpg, jpg to webp, png to webp, webp to jpg, webp to png, jpg to avif, png to avif, avif to jpg, avif to png, svg to png, svg to jpg, gif to png, gif to jpg, bmp to png, bmp to jpg, ico to png, png to ico',
        priority: '0.9',
        changefreq: 'weekly',
        appType: 'WebApplication',
        appName: 'Image Converter',
        summary: 'Convert one or more images between JPG, PNG, WebP, AVIF, SVG, GIF, BMP and ICO right in your browser with zero uploads.',
        breadcrumbs: [
            { label: 'Home', href: '/' },
            { label: 'Tools', href: '/tools' },
            { label: 'Image Tools', href: '/tools/image' },
            { label: 'Image Converter' },
        ],
        highlights: [],
        faqs: [],
        relatedLinks: [],
    },
    '/tools/image/image-to-pdf': {
        path: '/tools/image/image-to-pdf',
        title: 'Images to PDF Converter - JPG / PNG to PDF',
        heading: 'Images to PDF Converter',
        subtitle: 'Combine JPG, PNG, and WebP photos into a single PDF file',
        description: 'Combine JPG, PNG, and WebP photos into one PDF free in your browser. Choose A4 or fit size, portrait or landscape, with zero file uploads.',
        keywords: 'image to PDF, images to PDF, JPG to PDF, PNG to PDF, photo to PDF, WebP to PDF, merge photos into PDF free, A4 photo to PDF converter',
        priority: '0.8',
        changefreq: 'weekly',
        appType: 'WebApplication',
        appName: 'Images to PDF Converter',
        summary: 'Merge one or more photos into a clean, print-ready PDF directly in your browser. Arrange page order, pick A4 or original image dimensions, and keep your files private.',
        breadcrumbs: [
            { label: 'Home', href: '/' },
            { label: 'Tools', href: '/tools' },
            { label: 'Image Tools', href: '/tools/image' },
            { label: 'Images to PDF' },
        ],
        highlights: [],
        faqs: [],
        relatedLinks: [
            { label: 'PDF to Image Converter', href: '/tools/pdf/pdf-to-image', description: 'Convert PDF pages into high-resolution JPG or PNG images.' },
            { label: 'Image Tools', href: '/tools/image', description: 'See all image utilities on India Cyber Cafe.' },
            { label: 'All Online Tools', href: '/tools', description: 'Return to the Tools hub and quick-command chat.' },
            { label: 'Digital Services', href: '/services', description: 'Need help submitting forms online? Explore all services.' },
        ],
    },
};
export const TOOLS_SEO_LIST = Object.values(TOOLS_SEO_PAGES);
export function getToolSeoPage(pathname) {
    const clean = (pathname || '').split('?')[0].replace(/\/+$/, '') || '/';
    return TOOLS_SEO_PAGES[clean];
}
export function buildToolStructuredData(page, baseUrl = ICC_BUSINESS.url) {
    const root = baseUrl.replace(/\/+$/, '');
    const fullUrl = `${root}${page.path}`;
    const primarySchema = page.appType === 'WebApplication'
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
    const breadcrumbSchema = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: page.breadcrumbs.map((crumb, idx) => ({
            '@type': 'ListItem',
            position: idx + 1,
            name: crumb.label,
            item: crumb.href ? `${root}${crumb.href === '/' ? '' : crumb.href}` : fullUrl,
        })),
    };
    const schemas = [primarySchema, breadcrumbSchema];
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
