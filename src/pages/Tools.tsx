import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconRenderer } from '../components/Icons';
import { SEO } from '../components/SEO';
import { showToast } from '../components/Toast';
import { imagesToPdf, type PdfPageSize, type PdfOrientation } from '../utils/imagesToPdf';
import { ToolsAiChat } from '../components/ToolsAiChat';
import { buildToolStructuredData, getToolSeoPage, type ToolSeoPage } from '../utils/seoContent';

const SITE = 'https://b.indiacybercafe.com';

interface ToolCard {
  id: string;
  title: string;
  description: string;
  icon: string;
  to?: string;
}

export function ToolBreadcrumbs({ page }: { page: ToolSeoPage }) {
  return (
    <nav aria-label="Breadcrumbs" className="breadcrumb mb-2 px-1">
      <ol className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-slate-600 list-none p-0 m-0">
        {page.breadcrumbs.map((crumb, idx) => {
          const isLast = idx === page.breadcrumbs.length - 1;
          const target = crumb.href || page.path;
          return (
            <li key={`${crumb.label}-${idx}`} className="inline-flex items-center">
              <Link
                to={target}
                aria-current={isLast ? 'page' : undefined}
                className={
                  isLast
                    ? 'font-semibold text-navy hover:underline underline-offset-2'
                    : 'text-slate-600 hover:text-navy underline-offset-2 hover:underline transition-colors'
                }
              >
                {crumb.label}
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function ToolSeoMeta({ page }: { page: ToolSeoPage }) {
  return (
    <SEO
      title={page.title}
      description={page.description}
      url={`${SITE}${page.path}`}
      keywords={page.keywords}
      ogType="website"
      structuredData={buildToolStructuredData(page, SITE)}
    />
  );
}

export function PageHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="text-center space-y-1 sm:space-y-2 md:space-y-3 px-2 sm:px-4">
      <h1 className="text-xl sm:text-3xl md:text-4xl font-bold text-navy line-clamp-2">{title}</h1>
      <p className="text-xs sm:text-sm md:text-base text-slate-500">{subtitle}</p>
    </div>
  );
}

function CardGrid({ cards }: { cards: ToolCard[] }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-6 lg:gap-8">
      {cards.map(card => {
        const content = (
          <>
            {!card.to && (
              <span className="badge absolute top-3 right-3 bg-amber-100 text-amber-800 border border-amber-200">Coming Soon</span>
            )}
            <div className={`w-12 h-12 sm:w-16 sm:h-16 rounded-full flex items-center justify-center mx-auto mb-3 sm:mb-4 md:mb-6 transition overflow-hidden ${!card.to ? 'bg-slate-100' : 'bg-primary/10'}`}>
              <IconRenderer name={card.icon} className={`w-5 h-5 sm:w-8 sm:h-8 ${!card.to ? 'text-slate-400' : 'text-navy'}`} />
            </div>
            <h2 className="text-base sm:text-lg font-bold text-navy mb-1 sm:mb-2 line-clamp-2">{card.title}</h2>
            <p className="text-slate-500 text-xs sm:text-sm line-clamp-2">{card.description}</p>
          </>
        );

        if (!card.to) {
          return (
            <div
              key={card.id}
              aria-disabled="true"
              className="card relative opacity-70 cursor-default border-dashed"
            >
              {content}
            </div>
          );
        }

        return (
          <Link
            key={card.id}
            to={card.to}
            className="card group relative cursor-pointer no-underline hover:border-navy/40 transition-colors"
          >
            {content}
          </Link>
        );
      })}
    </div>
  );
}

function comingSoon(id: string): ToolCard {
  return { id, title: 'Coming Soon', description: 'More tools are on the way.', icon: 'clock' };
}

/* ---------------- /tools ---------------- */
export function Tools() {
  const seoPage = getToolSeoPage('/tools')!;
  return (
    <div className="space-y-6 sm:space-y-10">
      <ToolSeoMeta page={seoPage} />
      <ToolBreadcrumbs page={seoPage} />
      <PageHeader title={seoPage.heading} subtitle={seoPage.subtitle} />
      <ToolsAiChat />
      <CardGrid
        cards={[
          { id: 'pdf', title: 'PDF Tools', description: 'Edit, convert, merge, split and compress PDFs.', icon: 'file-text', to: '/tools/pdf' },
          { id: 'image', title: 'Image Tools', description: 'Edit photos and combine JPG, PNG, and WebP into one PDF.', icon: 'image', to: '/tools/image' },
          comingSoon('soon-1'),
        ]}
      />
    </div>
  );
}

/* ---------------- /tools/pdf ---------------- */
export function PdfTools() {
  const seoPage = getToolSeoPage('/tools/pdf')!;
  return (
    <div className="space-y-6 sm:space-y-10">
      <ToolSeoMeta page={seoPage} />
      <ToolBreadcrumbs page={seoPage} />
      <PageHeader title={seoPage.heading} subtitle={seoPage.subtitle} />
      <CardGrid
        cards={[
          { id: 'edit-pdf', title: 'Edit PDF', description: 'Add text, sign, page numbers, rotate, delete pages.', icon: 'file-pen', to: '/tools/pdf/edit-pdf' },
          { id: 'pdf-to-image', title: 'PDF to Image', description: 'Turn every PDF page into a JPG or PNG image.', icon: 'image', to: '/tools/pdf/pdf-to-image' },
          { id: 'merge-pdf', title: 'Merge PDF', description: 'Join 2 or more PDFs into one PDF.', icon: 'layer-group', to: '/tools/pdf/merge-pdf' },
          { id: 'split-pdf', title: 'Split PDF', description: 'Save pages or page groups as new PDFs.', icon: 'file-text', to: '/tools/pdf/split-pdf' },
          { id: 'compress-pdf', title: 'Compress PDF', description: 'Make a PDF smaller.', icon: 'minimize', to: '/tools/pdf/compress-pdf' },
          { id: 'pdf-to-office', title: 'PDF to Word, Excel, PPT', description: 'Convert a PDF to Word, Excel, PowerPoint or Text.', icon: 'file-text', to: '/tools/pdf/pdf-to-word-excel-ppt' },
          { id: 'protect-pdf', title: 'Protect PDF', description: 'Lock a PDF with a password.', icon: 'lock', to: '/tools/pdf/protect-pdf' },
          { id: 'unlock-pdf', title: 'Unlock PDF', description: 'Remove password from a PDF.', icon: 'unlock', to: '/tools/pdf/unlock-pdf' },
        ]}
      />
    </div>
  );
}

/* ---------------- /tools/image ---------------- */
export function ImageTools() {
  const seoPage = getToolSeoPage('/tools/image')!;
  return (
    <div className="space-y-6 sm:space-y-10">
      <ToolSeoMeta page={seoPage} />
      <ToolBreadcrumbs page={seoPage} />
      <PageHeader title={seoPage.heading} subtitle={seoPage.subtitle} />
      <CardGrid
        cards={[
          { id: 'image-converter', title: 'Image Converter', description: 'Convert JPG, PNG, WebP, AVIF, SVG, GIF, BMP & ICO.', icon: 'image', to: '/tools/image/image-converter' },
          { id: 'edit-image', title: 'Edit Image', description: 'Crop, resize, rotate, filters, text, blur, watermark, background.', icon: 'image', to: '/tools/image/edit-image' },
          { id: 'image-to-pdf', title: 'Images to PDF', description: 'Combine photos into one PDF file.', icon: 'file-text', to: '/tools/image/image-to-pdf' },
        ]}
      />
    </div>
  );
}

/* ---------------- shared bits ---------------- */
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function baseName(name: string) {
  return name.replace(/\.[^.]+$/, '') || 'file';
}

const CHECK_SVG = (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5"><polyline points="20 6 9 17 4 12" /></svg>
);

export function DropZone({ accept, multiple, label, hint, selectedText, selectedSub, changeText, onFiles }: {
  accept: string; multiple?: boolean; label: string; hint: string;
  /** When set, the box turns green like the Apply form's upload field. */
  selectedText?: string; selectedSub?: string; changeText?: string;
  onFiles: (files: File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const selected = Boolean(selectedText);
  const boxClass = selected
    ? 'border-solid border-green-500 bg-green-50'
    : drag ? 'border-dashed border-primary bg-primary/5' : 'border-dashed border-slate-300 hover:border-primary hover:bg-primary/5';
  return (
    <div
      role="button"
      tabIndex={0}
      aria-live="polite"
      onClick={() => inputRef.current?.click()}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inputRef.current?.click(); } }}
      onDragOver={e => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={e => { e.preventDefault(); setDrag(false); onFiles(Array.from(e.dataTransfer.files || [])); }}
      className={`cursor-pointer rounded-xl border-2 p-5 sm:p-8 flex flex-col items-center justify-center gap-1.5 text-center transition min-w-0 ${boxClass}`}
    >
      {selected ? (
        <>
          <span className="flex items-center justify-center w-10 h-10 rounded-full bg-green-500 shrink-0" aria-hidden="true">{CHECK_SVG}</span>
          <span className="text-sm sm:text-base font-bold text-green-700 leading-snug">✓ {selectedText}</span>
          {selectedSub && <span className="text-sm text-slate-700 leading-snug break-all max-w-full px-1">{selectedSub}</span>}
          <span className="text-xs sm:text-sm text-slate-500 underline underline-offset-2">{changeText || 'Tap to change file'}</span>
        </>
      ) : (
        <>
          <span className="w-12 h-12 sm:w-14 sm:h-14 bg-primary/10 rounded-full flex items-center justify-center mb-1">
            <IconRenderer name="upload" className="w-6 h-6 sm:w-7 sm:h-7 text-primary-dark" />
          </span>
          <span className="font-bold text-navy text-sm sm:text-base">{label}</span>
          <span className="text-xs sm:text-sm text-slate-500">{hint}</span>
        </>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={e => { onFiles(Array.from(e.target.files || [])); e.target.value = ''; }}
      />
    </div>
  );
}

export function PrivacyNote() {
  return (
    <p className="flex items-center justify-center gap-2 text-xs text-slate-500">
      <IconRenderer name="shield-check" className="w-4 h-4 text-status-success" />
      Your files stay on your device. Nothing is uploaded.
    </p>
  );
}

/* ---------------- /tools/pdf/pdf-to-image ---------------- */
interface RenderedPage { index: number; url: string; blob: Blob }

export function PdfToImage() {
  const [file, setFile] = useState<File | null>(null);
  const [format, setFormat] = useState<'jpeg' | 'png'>('jpeg');
  const [quality, setQuality] = useState<'normal' | 'high'>('high');
  const [pages, setPages] = useState<RenderedPage[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => () => pages.forEach(p => URL.revokeObjectURL(p.url)), [pages]);

  const reset = () => { setPages([]); setError(''); setProgress(null); };

  const pick = (files: File[]) => {
    const f = files.find(x => x.type === 'application/pdf' || x.name.toLowerCase().endsWith('.pdf'));
    if (!f) { showToast('Please choose a PDF file', 'error'); return; }
    reset();
    setFile(f);
  };

  const convert = async () => {
    if (!file) return;
    reset();
    try {
      const pdfjsLib = await import('pdfjs-dist');
      const workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
      const pdf = await loadingTask.promise;
      const total = pdf.numPages;
      setProgress({ done: 0, total });
      const scale = quality === 'high' ? 2.5 : 1.5;
      const out: RenderedPage[] = [];
      for (let i = 1; i <= total; i++) {
        const page = await pdf.getPage(i);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas not supported on this device.');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;
        const blob: Blob = await new Promise((resolve, reject) =>
          canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not create image.'))), `image/${format}`, 0.92)
        );
        out.push({ index: i, blob, url: URL.createObjectURL(blob) });
        page.cleanup();
        setProgress({ done: i, total });
        setPages([...out]);
      }
      await loadingTask.destroy();
      showToast(`${total} page${total > 1 ? 's' : ''} converted`);
    } catch (e: any) {
      const msg = e?.name === 'PasswordException' ? 'This PDF is password protected.' : (e?.message || 'Could not read this PDF.');
      setError(msg);
    } finally {
      setProgress(null);
    }
  };

  const ext = format === 'png' ? 'png' : 'jpg';
  const downloadAll = async () => {
    for (const p of pages) {
      downloadBlob(p.blob, `${baseName(file?.name || 'page')}-page-${p.index}.${ext}`);
      await new Promise(r => setTimeout(r, 350));
    }
  };

  const busy = Boolean(progress);
  const seoPage = getToolSeoPage('/tools/pdf/pdf-to-image')!;

  return (
    <div className="space-y-6 sm:space-y-8 max-w-4xl mx-auto">
      <ToolSeoMeta page={seoPage} />
      <ToolBreadcrumbs page={seoPage} />
      <PageHeader title={seoPage.heading} subtitle={seoPage.subtitle} />

      <DropZone
        accept="application/pdf,.pdf"
        label="Click to upload PDF / PDF अपलोड करें"
        hint="Tap to select or drag and drop"
        selectedText={file ? 'PDF Selected / PDF चुनी गई' : undefined}
        selectedSub={file ? `${file.name} (${formatSize(file.size)})` : undefined}
        changeText="Tap to change PDF"
        onFiles={pick}
      />

      {file && (
        <div className="rounded-2xl border border-line bg-white p-4 sm:p-6 shadow-sm space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-xs font-bold text-slate-500 mb-2">Format</p>
              <div className="flex gap-2">
                {(['jpeg', 'png'] as const).map(f => (
                  <button key={f} type="button" disabled={busy} onClick={() => { setFormat(f); reset(); }}
                    className={`flex-1 min-h-11 rounded-xl border text-sm font-semibold transition-colors ${format === f ? 'border-navy bg-navy text-white' : 'border-line bg-white text-navy hover:border-line-strong'}`}>
                    {f === 'jpeg' ? 'JPG' : 'PNG'}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="text-xs font-bold text-slate-500 mb-2">Quality</p>
              <div className="flex gap-2">
                {(['normal', 'high'] as const).map(q => (
                  <button key={q} type="button" disabled={busy} onClick={() => { setQuality(q); reset(); }}
                    className={`flex-1 min-h-11 rounded-xl border text-sm font-semibold capitalize transition-colors ${quality === q ? 'border-navy bg-navy text-white' : 'border-line bg-white text-navy hover:border-line-strong'}`}>
                    {q}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <button type="button" className="btn-primary w-full" disabled={busy} onClick={convert}>
            <IconRenderer name={busy ? 'refresh' : 'image'} className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
            {busy ? `Converting ${progress!.done}/${progress!.total}...` : 'Convert to Images'}
          </button>
          {error && <p className="text-sm text-status-danger text-center">{error}</p>}
        </div>
      )}

      {pages.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <p className="font-bold text-navy text-sm sm:text-base">{pages.length} image{pages.length > 1 ? 's' : ''} <span className="font-medium text-slate-500 tabular">· {formatSize(pages.reduce((t, p) => t + p.blob.size, 0))} total</span></p>
            {!busy && pages.length > 1 && (
              <button type="button" className="btn-outline" onClick={downloadAll}>
                <IconRenderer name="download" className="w-4 h-4" /> Download All
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {pages.map(p => (
              <div key={p.index} className="rounded-2xl border border-line bg-white p-2 shadow-sm flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 px-1 pt-0.5">
                  <span className="badge bg-surface-muted text-navy border border-line tabular">{formatSize(p.blob.size)}</span>
                  <span className="text-xs font-semibold text-slate-500 uppercase">{ext}</span>
                </div>
                <div className="aspect-[3/4] bg-surface-muted rounded-xl overflow-hidden flex items-center justify-center">
                  <img src={p.url} alt={`Page ${p.index}`} className="max-w-full max-h-full object-contain" />
                </div>
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-xs font-semibold text-slate-500">Page {p.index}</span>
                  <button type="button" onClick={() => downloadBlob(p.blob, `${baseName(file?.name || 'page')}-page-${p.index}.${ext}`)}
                    className="w-9 h-9 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition" title="Download">
                    <IconRenderer name="download" className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <PrivacyNote />
    </div>
  );
}

/* ---------------- shared: option buttons + PDF result card ---------------- */
function OptionButtons<T extends string>({ value, options, onChange, disabled }: { value: T; options: [T, string][]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div className="flex gap-2">
      {options.map(([v, l]) => (
        <button key={v} type="button" disabled={disabled} onClick={() => onChange(v)}
          className={`flex-1 min-h-11 px-2 rounded-xl border text-sm font-semibold transition-colors ${value === v ? 'border-navy bg-navy text-white' : 'border-line bg-white text-navy hover:border-line-strong'}`}>
          {l}
        </button>
      ))}
    </div>
  );
}

function PdfResult({ part }: { part: { blob: Blob; name: string; pages: number } }) {
  return (
    <div className="flex items-center gap-3 p-3 bg-green-50 rounded-xl border border-green-200 text-sm min-w-0">
      <span className="w-10 h-10 rounded-xl bg-white border border-green-200 text-navy flex items-center justify-center shrink-0"><IconRenderer name="file-text" className="w-5 h-5" /></span>
      <span className="flex-1 min-w-0">
        <span className="block font-semibold text-navy truncate">{part.name}</span>
        <span className="block text-xs text-slate-500 tabular mt-0.5"><span className="text-green-600 font-bold">✓</span> {part.pages} page{part.pages > 1 ? 's' : ''} · {formatSize(part.blob.size)}</span>
      </span>
      <button type="button" onClick={() => downloadBlob(part.blob, part.name)} title="Download" aria-label={`Download ${part.name}`}
        className="w-9 h-9 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition shrink-0">
        <IconRenderer name="download" className="w-4 h-4" />
      </button>
    </div>
  );
}

const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

/* ---------------- /tools/pdf/merge-pdf ---------------- */
interface PickedPdf { id: string; file: File }

export function MergePdf() {
  const [pdfs, setPdfs] = useState<PickedPdf[]>([]);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ blob: Blob; name: string; pages: number } | null>(null);
  const [error, setError] = useState('');

  const add = (files: File[]) => {
    const list = files.filter(isPdf);
    if (!list.length) { showToast('Please choose PDF files', 'error'); return; }
    setPdfs(prev => [...prev, ...list.map(file => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, file }))]);
    setResult(null); setError('');
  };
  const move = (i: number, d: -1 | 1) => setPdfs(prev => {
    const j = i + d;
    if (j < 0 || j >= prev.length) return prev;
    const c = [...prev]; [c[i], c[j]] = [c[j], c[i]]; return c;
  });
  const remove = (id: string) => { setPdfs(prev => prev.filter(p => p.id !== id)); setResult(null); };

  const merge = async () => {
    if (pdfs.length < 2) return;
    setError(''); setResult(null); setBusy({ done: 0, total: pdfs.length });
    try {
      const { mergePdfs } = await import('../utils/pdfMergeSplit');
      const out = await mergePdfs(pdfs.map(p => p.file), (done, total) => setBusy({ done, total }));
      setResult(out);
      showToast(`${pdfs.length} PDFs merged`);
    } catch (e: any) {
      setError(e?.message || 'Could not merge these PDFs.');
    } finally {
      setBusy(null);
    }
  };

  const seoPage = getToolSeoPage('/tools/pdf/merge-pdf')!;
  return (
    <div className="space-y-6 sm:space-y-8 max-w-4xl mx-auto">
      <ToolSeoMeta page={seoPage} />
      <ToolBreadcrumbs page={seoPage} />
      <PageHeader title={seoPage.heading} subtitle={seoPage.subtitle} />

      <DropZone
        accept="application/pdf,.pdf"
        multiple
        label="Click to upload PDFs / PDF अपलोड करें"
        hint="Select 2 or more PDF files"
        selectedText={pdfs.length ? `${pdfs.length} PDF${pdfs.length > 1 ? 's' : ''} selected` : undefined}
        selectedSub={pdfs.length === 1 ? 'Add one more PDF to merge' : undefined}
        changeText="Tap to add more PDFs"
        onFiles={add}
      />

      {pdfs.length > 0 && (
        <div className="rounded-2xl border border-line bg-white p-4 sm:p-6 shadow-sm space-y-4">
          <p className="text-xs font-bold text-slate-500">PDF order</p>
          <ol className="space-y-2 list-none p-0 m-0">
            {pdfs.map((p, i) => (
              <li key={p.id} className="flex items-center gap-2 rounded-xl border border-line bg-surface-page px-3 py-2 min-w-0">
                <span className="w-6 h-6 rounded-full bg-navy text-white text-xs font-bold flex items-center justify-center shrink-0">{i + 1}</span>
                <span className="flex-1 min-w-0 text-sm text-navy truncate" title={p.file.name}>{p.file.name} <span className="text-xs text-slate-500 tabular">({formatSize(p.file.size)})</span></span>
                <button type="button" disabled={!!busy || i === 0} onClick={() => move(i, -1)} aria-label={`Move ${p.file.name} up`} className="w-8 h-8 rounded-lg hover:bg-primary/10 disabled:opacity-30">↑</button>
                <button type="button" disabled={!!busy || i === pdfs.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${p.file.name} down`} className="w-8 h-8 rounded-lg hover:bg-primary/10 disabled:opacity-30">↓</button>
                <button type="button" disabled={!!busy} onClick={() => remove(p.id)} aria-label={`Remove ${p.file.name}`} className="w-8 h-8 rounded-lg hover:bg-red-50 text-status-danger">×</button>
              </li>
            ))}
          </ol>
          <button type="button" className="btn-primary w-full" disabled={!!busy || pdfs.length < 2} onClick={merge}>
            <IconRenderer name={busy ? 'refresh' : 'layer-group'} className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
            {busy ? `Merging ${busy.done}/${busy.total}...` : pdfs.length < 2 ? 'Add 2 or more PDFs' : `Merge ${pdfs.length} PDFs`}
          </button>
          {error && <p className="text-sm text-status-danger text-center">{error}</p>}
        </div>
      )}

      {result && <PdfResult part={result} />}
      <PrivacyNote />
    </div>
  );
}

/* ---------------- /tools/pdf/split-pdf ---------------- */
export function SplitPdf() {
  const [file, setFile] = useState<File | null>(null);
  const [total, setTotal] = useState(0);
  const [mode, setMode] = useState<'each' | 'extract' | 'groups'>('each');
  const [pages, setPages] = useState('');
  const [groups, setGroups] = useState('');
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [parts, setParts] = useState<{ blob: Blob; name: string; pages: number }[]>([]);
  const [error, setError] = useState('');

  const pick = async (files: File[]) => {
    const f = files.find(isPdf);
    if (!f) { showToast('Please choose a PDF file', 'error'); return; }
    setFile(f); setParts([]); setError(''); setTotal(0);
    try {
      const { pdfPageTotal } = await import('../utils/pdfMergeSplit');
      setTotal(await pdfPageTotal(f));
    } catch (e: any) {
      setError(e?.message || 'Could not read this PDF.');
    }
  };

  const split = async () => {
    if (!file) return;
    setError(''); setParts([]);
    const { parsePages, groupsToPages } = await import('../utils/toolsIntent');
    let list: number[][];
    if (mode === 'extract') list = [parsePages(pages || 'all', total).pages];
    else if (mode === 'groups') list = groupsToPages(groups, total);
    else list = Array.from({ length: total }, (_, i) => [i + 1]);
    if (!list.length || !list.some(g => g.length)) {
      setError(mode === 'groups' ? 'Type page groups like 1-3;4-6' : `Choose pages from 1 to ${total}.`);
      return;
    }
    setBusy({ done: 0, total: list.length });
    try {
      const { splitPdf } = await import('../utils/pdfMergeSplit');
      const out = await splitPdf(file, list, (done, t) => setBusy({ done, total: t }));
      setParts(out);
      showToast(out.length > 1 ? `${out.length} PDFs made` : 'PDF ready');
    } catch (e: any) {
      setError(e?.message || 'Could not split this PDF.');
    } finally {
      setBusy(null);
    }
  };

  const downloadAll = async () => {
    for (const p of parts) { downloadBlob(p.blob, p.name); await new Promise(r => setTimeout(r, 350)); }
  };

  const seoPage = getToolSeoPage('/tools/pdf/split-pdf')!;
  return (
    <div className="space-y-6 sm:space-y-8 max-w-4xl mx-auto">
      <ToolSeoMeta page={seoPage} />
      <ToolBreadcrumbs page={seoPage} />
      <PageHeader title={seoPage.heading} subtitle={seoPage.subtitle} />

      <DropZone
        accept="application/pdf,.pdf"
        label="Click to upload PDF / PDF अपलोड करें"
        hint="Tap to select or drag and drop"
        selectedText={file ? 'PDF Selected / PDF चुनी गई' : undefined}
        selectedSub={file ? `${file.name} (${formatSize(file.size)})${total ? ` · ${total} pages` : ''}` : undefined}
        changeText="Tap to change PDF"
        onFiles={pick}
      />

      {file && (
        <div className="rounded-2xl border border-line bg-white p-4 sm:p-6 shadow-sm space-y-4">
          <div>
            <p className="text-xs font-bold text-slate-500 mb-2">Split type</p>
            <OptionButtons value={mode} disabled={!!busy} onChange={v => { setMode(v); setParts([]); }}
              options={[['each', 'Every page'], ['extract', 'Selected pages'], ['groups', 'Groups']]} />
          </div>
          {mode === 'extract' && (
            <div>
              <p className="text-xs font-bold text-slate-500 mb-2">Pages (one new PDF)</p>
              <input value={pages} onChange={e => setPages(e.target.value.replace(/[^0-9,\-]/g, ''))} disabled={!!busy}
                className="w-full min-h-11 rounded-xl border border-line px-3 text-sm text-navy" placeholder={total ? `e.g. 2-5 or 1,3 (1 to ${total})` : 'e.g. 2-5 or 1,3'} aria-label="Pages" inputMode="numeric" />
            </div>
          )}
          {mode === 'groups' && (
            <div>
              <p className="text-xs font-bold text-slate-500 mb-2">Page groups (one PDF each)</p>
              <input value={groups} onChange={e => setGroups(e.target.value.replace(/[^0-9,;\-]/g, ''))} disabled={!!busy}
                className="w-full min-h-11 rounded-xl border border-line px-3 text-sm text-navy" placeholder="e.g. 1-3;4-6" aria-label="Page groups" />
            </div>
          )}
          <button type="button" className="btn-primary w-full" disabled={!!busy || !total} onClick={split}>
            <IconRenderer name={busy ? 'refresh' : 'file-text'} className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
            {busy ? `Splitting ${busy.done}/${busy.total}...` : 'Split PDF'}
          </button>
          {error && <p className="text-sm text-status-danger text-center">{error}</p>}
        </div>
      )}

      {parts.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <p className="font-bold text-navy text-sm sm:text-base">{parts.length} PDF{parts.length > 1 ? 's' : ''}</p>
            {parts.length > 1 && !busy && (
              <button type="button" className="btn-outline" onClick={downloadAll}><IconRenderer name="download" className="w-4 h-4" /> Download All</button>
            )}
          </div>
          {parts.map(p => <PdfResult key={p.name} part={p} />)}
        </div>
      )}
      <PrivacyNote />
    </div>
  );
}

/* ---------------- /tools/image/image-to-pdf ---------------- */
interface PickedImage { id: string; file: File; url: string }

export function ImageToPdf() {
  const [images, setImages] = useState<PickedImage[]>([]);
  const [pageSize, setPageSize] = useState<PdfPageSize>('a4');
  const [orientation, setOrientation] = useState<PdfOrientation>('auto');
  const [busy, setBusy] = useState(false);
  const [lastPdf, setLastPdf] = useState<{ name: string; size: number } | null>(null);
  const urlsRef = useRef<string[]>([]);

  useEffect(() => () => urlsRef.current.forEach(u => URL.revokeObjectURL(u)), []);

  const add = (files: File[]) => {
    const imgs = files.filter(f => f.type.startsWith('image/'));
    if (!imgs.length) { showToast('Please choose image files', 'error'); return; }
    const next = imgs.map(file => {
      const url = URL.createObjectURL(file);
      urlsRef.current.push(url);
      return { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, file, url };
    });
    setImages(prev => [...prev, ...next]);
    setLastPdf(null);
  };

  const move = (i: number, dir: -1 | 1) => setImages(prev => {
    const j = i + dir;
    if (j < 0 || j >= prev.length) return prev;
    const copy = [...prev];
    [copy[i], copy[j]] = [copy[j], copy[i]];
    return copy;
  });

  const remove = (id: string) => { setImages(prev => prev.filter(p => p.id !== id)); setLastPdf(null); };

  const create = async () => {
    if (!images.length) return;
    setBusy(true);
    try {
      const blob = await imagesToPdf(images.map(i => i.file), pageSize, orientation);
      const name = images.length === 1 ? `${baseName(images[0].file.name)}.pdf` : `images-${images.length}-pages.pdf`;
      downloadBlob(blob, name);
      setLastPdf({ name, size: blob.size });
      showToast('PDF created');
    } catch (e: any) {
      showToast(e?.message || 'Could not create PDF', 'error');
    } finally {
      setBusy(false);
    }
  };

  const seoPage = getToolSeoPage('/tools/image/image-to-pdf')!;

  return (
    <div className="space-y-6 sm:space-y-8 max-w-4xl mx-auto">
      <ToolSeoMeta page={seoPage} />
      <ToolBreadcrumbs page={seoPage} />
      <PageHeader title={seoPage.heading} subtitle={seoPage.subtitle} />

      <DropZone
        accept="image/*"
        multiple
        label="Click to upload images / फोटो अपलोड करें"
        hint="JPG, PNG, WebP and more. Tap to select or drag and drop"
        selectedText={images.length ? `${images.length} Image${images.length > 1 ? 's' : ''} Selected / फोटो चुनी गई` : undefined}
        selectedSub={images.length ? `${formatSize(images.reduce((t, i) => t + i.file.size, 0))} total` : undefined}
        changeText="Tap to add more"
        onFiles={add}
      />

      {images.length > 0 && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {images.map((img, i) => (
              <div key={img.id} className="rounded-2xl border border-line bg-white p-2 shadow-sm flex flex-col gap-2">
                <div className="relative aspect-[3/4] bg-surface-muted rounded-xl overflow-hidden flex items-center justify-center">
                  <img src={img.url} alt={img.file.name} className="max-w-full max-h-full object-contain" />
                  <span className="absolute top-2 left-2 badge bg-navy text-white">{i + 1}</span>
                  <span className="absolute bottom-2 left-2 badge bg-white/90 text-navy border border-line tabular">{formatSize(img.file.size)}</span>
                  <button type="button" onClick={() => remove(img.id)} title="Remove"
                    className="absolute top-2 right-2 w-8 h-8 rounded-full bg-white/90 border border-line text-status-danger flex items-center justify-center hover:bg-status-danger-bg transition">
                    <IconRenderer name="trash" className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex items-center justify-between gap-1">
                  <button type="button" disabled={i === 0} onClick={() => move(i, -1)} title="Move left"
                    className="w-9 h-9 rounded-full bg-surface-muted text-navy flex items-center justify-center disabled:opacity-30 hover:bg-primary/20 transition">
                    <IconRenderer name="arrow-left" className="w-4 h-4" />
                  </button>
                  <span className="text-xs text-slate-500 truncate px-1">{img.file.name}</span>
                  <button type="button" disabled={i === images.length - 1} onClick={() => move(i, 1)} title="Move right"
                    className="w-9 h-9 rounded-full bg-surface-muted text-navy flex items-center justify-center disabled:opacity-30 hover:bg-primary/20 transition">
                    <IconRenderer name="arrow-left" className="w-4 h-4 rotate-180" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-line bg-white p-4 sm:p-6 shadow-sm space-y-4">
            <div>
              <p className="text-xs font-bold text-slate-500 mb-2">Page size</p>
              <div className="flex gap-2">
                {([['a4', 'A4'], ['fit', 'Same as image']] as const).map(([v, l]) => (
                  <button key={v} type="button" disabled={busy} onClick={() => setPageSize(v)}
                    className={`flex-1 min-h-11 rounded-xl border text-sm font-semibold transition-colors ${pageSize === v ? 'border-navy bg-navy text-white' : 'border-line bg-white text-navy hover:border-line-strong'}`}>
                    {l}
                  </button>
                ))}
              </div>
            </div>
            {pageSize === 'a4' && (
              <div>
                <p className="text-xs font-bold text-slate-500 mb-2">Orientation</p>
                <div className="flex gap-2">
                  {([['auto', 'Auto'], ['portrait', 'Portrait'], ['landscape', 'Landscape']] as const).map(([v, l]) => (
                    <button key={v} type="button" disabled={busy} onClick={() => setOrientation(v)}
                      className={`flex-1 min-h-11 rounded-xl border text-sm font-semibold transition-colors ${orientation === v ? 'border-navy bg-navy text-white' : 'border-line bg-white text-navy hover:border-line-strong'}`}>
                      {l}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-slate-500 mt-1.5">{orientation === 'auto' ? 'Each page turns to fit its photo.' : orientation === 'portrait' ? 'All pages standing (tall).' : 'All pages sideways (wide).'}</p>
              </div>
            )}
            <button type="button" className="btn-primary w-full" disabled={busy} onClick={create}>
              <IconRenderer name={busy ? 'refresh' : 'download'} className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
              {busy ? 'Creating PDF...' : `Create PDF (${images.length} page${images.length > 1 ? 's' : ''})`}
            </button>
            {lastPdf && !busy && (
              <div className="flex items-center gap-2 p-2.5 bg-green-50 rounded-lg border border-green-200 text-sm text-slate-700 min-w-0" role="status">
                <span className="text-green-600 font-bold shrink-0">✓</span>
                <span className="flex-1 min-w-0 break-all leading-snug">{lastPdf.name}</span>
                <span className="shrink-0 text-xs font-semibold text-slate-600 tabular">{formatSize(lastPdf.size)}</span>
              </div>
            )}
          </div>
        </>
      )}

      <PrivacyNote />
    </div>
  );
}
