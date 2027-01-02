import { useEffect, useMemo, useRef, useState } from 'react';
import { IconRenderer } from '../../components/Icons';
import { showToast } from '../../components/Toast';
import { getToolSeoPage } from '../../utils/seoContent';
import {
  FORMAT_META,
  OUTPUT_FORMATS,
  buildConvertedZip,
  convertImageFile,
  detectInputFormat,
  getDisabledOutputFormat,
  isHeicOrTiffFile,
  isSupportedConverterFile,
  isSvgFile,
  pickFallbackOutputFormat,
  supportsAvifEncoding,
  type ConvertBg,
  type ConvertedImageItem,
  type IcoSizeOption,
  type ImageConvertFormat,
} from '../../utils/tools/imageConverter';
import { DropZone, PageHeader, PrivacyNote, ToolBreadcrumbs, ToolSeoMeta, downloadBlob, formatSize } from '../Tools';

interface SourceItem {
  id: string;
  file: File;
  url: string;
  srcFormat: string;
}

const ICO_SIZES: { value: IcoSizeOption; label: string }[] = [
  { value: 'multi', label: 'Multi (16–256)' },
  { value: '32', label: '32×32' },
  { value: '64', label: '64×64' },
  { value: '128', label: '128×128' },
  { value: '256', label: '256×256' },
];
const BG_OPTIONS: { value: ConvertBg; label: string }[] = [
  { value: 'white', label: 'White' },
  { value: 'black', label: 'Black' },
  { value: 'transparent', label: 'Transparent' },
];

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function sizeDelta(before: number, after: number): string {
  if (!before || !after) return formatSize(after);
  const pct = Math.round((1 - after / before) * 100);
  if (pct > 0) return `${formatSize(before)} → ${formatSize(after)} (${pct}% smaller)`;
  if (pct < 0) return `${formatSize(before)} → ${formatSize(after)} (+${Math.abs(pct)}%)`;
  return `${formatSize(before)} → ${formatSize(after)}`;
}

export default function ImageConverter() {
  const [items, setItems] = useState<SourceItem[]>([]);
  const [format, setFormat] = useState<ImageConvertFormat>('png');
  const [quality, setQuality] = useState(92);
  const [bg, setBg] = useState<ConvertBg>('white');
  const [icoSize, setIcoSize] = useState<IcoSizeOption>('multi');
  const [svgScale, setSvgScale] = useState<number>(2);
  const [avifOk, setAvifOk] = useState(true);
  const [results, setResults] = useState<ConvertedImageItem[]>([]);
  const [failed, setFailed] = useState<{ name: string; error: string }[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [zipping, setZipping] = useState(false);
  const [error, setError] = useState('');
  const abortRef = useRef<boolean>(false);

  const itemsRef = useRef<SourceItem[]>([]);
  const resultsRef = useRef<ConvertedImageItem[]>([]);
  itemsRef.current = items;
  resultsRef.current = results;

  useEffect(() => {
    let alive = true;
    void supportsAvifEncoding().then(ok => {
      if (alive) setAvifOk(ok);
    });
    return () => {
      alive = false;
      itemsRef.current.forEach(it => URL.revokeObjectURL(it.url));
      resultsRef.current.forEach(r => URL.revokeObjectURL(r.url));
    };
  }, []);

  const hasSvg = useMemo(() => items.some(it => isSvgFile(it.file)), [items]);
  const disabledFormat = useMemo(
    () => getDisabledOutputFormat(items.map(it => it.file)),
    [items],
  );
  const seoPage = getToolSeoPage('/tools/image/image-converter')!;
  const busy = progress !== null;

  useEffect(() => {
    if ((disabledFormat && format === disabledFormat) || (format === 'avif' && !avifOk)) {
      setFormat(pickFallbackOutputFormat(disabledFormat, avifOk));
    }
  }, [disabledFormat, format, avifOk]);

  const clearResults = () => {
    setResults(prev => {
      prev.forEach(r => URL.revokeObjectURL(r.url));
      return [];
    });
    setFailed([]);
    setError('');
  };

  const addFiles = (files: File[]) => {
    if (!files.length) return;
    let skippedHeic = 0;
    let skippedOther = 0;
    const accepted: SourceItem[] = [];
    for (const f of files) {
      if (isHeicOrTiffFile(f)) {
        skippedHeic++;
        continue;
      }
      if (!isSupportedConverterFile(f)) {
        skippedOther++;
        continue;
      }
      accepted.push({
        id: uid(),
        file: f,
        url: URL.createObjectURL(f),
        srcFormat: detectInputFormat(f),
      });
    }
    if (skippedHeic > 0) {
      showToast('HEIC and TIFF are not supported in browser-native mode.', 'error');
    } else if (skippedOther > 0 && accepted.length === 0) {
      showToast('Choose JPG, PNG, WebP, AVIF, SVG, GIF, BMP or ICO images.', 'error');
    }
    if (!accepted.length) return;

    clearResults();
    setItems(prev => {
      const next = [...prev, ...accepted].slice(0, 30);
      if (prev.length + accepted.length > 30) {
        showToast('Maximum 30 images at a time.', 'info');
        prev.slice(30).forEach(x => URL.revokeObjectURL(x.url));
      }
      return next;
    });
    // Pick a smart initial output format when the user drops their first image.
    if (items.length === 0 && accepted.length > 0) {
      const firstFmt = accepted[0].srcFormat;
      if (firstFmt === 'PNG' || firstFmt === 'WebP' || firstFmt === 'AVIF' || firstFmt === 'GIF' || firstFmt === 'BMP') {
        setFormat('jpeg');
      } else {
        setFormat('png');
      }
    }
  };

  const removeItem = (id: string) => {
    clearResults();
    setItems(prev => {
      const target = prev.find(x => x.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter(x => x.id !== id);
    });
  };

  const clearAll = () => {
    clearResults();
    setItems(prev => {
      prev.forEach(x => URL.revokeObjectURL(x.url));
      return [];
    });
  };

  const convertAll = async () => {
    if (!items.length) return;
    if (format === 'avif' && !avifOk) {
      setError('Your browser does not support AVIF encoding yet. Try WebP or PNG instead.');
      return;
    }
    clearResults();
    abortRef.current = false;
    setProgress({ done: 0, total: items.length });

    const out: ConvertedImageItem[] = [];
    const errs: { name: string; error: string }[] = [];
    const effectiveBg: ConvertBg = format === 'jpeg' ? (bg === 'black' ? 'black' : 'white') : format === 'ico' ? bg : 'transparent';

    for (let i = 0; i < items.length; i++) {
      if (abortRef.current) break;
      const src = items[i];
      setProgress({ done: i, total: items.length });
      try {
        const res = await convertImageFile(src.file, {
          format,
          quality: quality / 100,
          bg: effectiveBg,
          icoSize,
          svgScale,
        });
        out.push(res);
      } catch (e: any) {
        errs.push({ name: src.file.name, error: e?.message || 'Could not convert this image.' });
      }
    }

    setProgress(null);
    if (abortRef.current) {
      out.forEach(r => URL.revokeObjectURL(r.url));
      showToast('Cancelled.', 'info');
      return;
    }
    setResults(out);
    setFailed(errs);
    if (out.length === 1 && errs.length === 0) {
      showToast(`Converted to ${FORMAT_META[format].label}`);
    } else if (out.length > 0) {
      showToast(`${out.length} image${out.length > 1 ? 's' : ''} converted`);
    } else if (errs.length > 0) {
      setError(errs[0].error);
    }
  };

  const downloadZip = async () => {
    if (results.length < 2) return;
    setZipping(true);
    try {
      const zip = await buildConvertedZip(results, `converted-${FORMAT_META[format].ext}.zip`);
      downloadBlob(zip.blob, zip.name);
      showToast(`Downloaded ${zip.count} images as ZIP`);
    } catch {
      showToast('Could not create ZIP file.', 'error');
    } finally {
      setZipping(false);
    }
  };

  const showQuality = FORMAT_META[format].lossy;
  const showBg = format === 'jpeg' || format === 'ico';

  return (
    <div className="space-y-5 sm:space-y-6 max-w-4xl mx-auto">
      <ToolSeoMeta page={seoPage} />
      <ToolBreadcrumbs page={seoPage} />
      <PageHeader title={seoPage.heading} subtitle={seoPage.subtitle} />

      <DropZone
        accept="image/jpeg,image/png,image/webp,image/avif,image/svg+xml,image/gif,image/bmp,image/x-icon,image/vnd.microsoft.icon,.jpg,.jpeg,.png,.webp,.avif,.svg,.gif,.bmp,.ico"
        multiple
        label="Click to upload images / फोटो अपलोड करें"
        hint="JPG, PNG, WebP, AVIF, SVG, GIF, BMP, ICO · Up to 30 images"
        selectedText={items.length ? `${items.length} Image${items.length > 1 ? 's' : ''} Selected` : undefined}
        selectedSub={items.length ? `${formatSize(items.reduce((t, i) => t + i.file.size, 0))} total` : undefined}
        changeText="Tap to add more"
        onFiles={addFiles}
      />

      {items.length > 0 && (
        <>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-500 uppercase tracking-wide">
                Selected ({items.length})
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={clearAll}
                className="text-xs font-semibold text-status-danger hover:underline disabled:opacity-40"
              >
                Clear all
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-3">
              {items.map(it => (
                <div key={it.id} className="rounded-2xl border border-line bg-white p-2 shadow-sm flex flex-col gap-1.5 min-w-0">
                  <div className="relative aspect-square bg-surface-muted rounded-xl overflow-hidden flex items-center justify-center">
                    <img src={it.url} alt={it.file.name} className="max-w-full max-h-full object-contain" />
                    <span className="absolute top-1.5 left-1.5 badge bg-navy text-white text-[10px]">{it.srcFormat}</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => removeItem(it.id)}
                      title="Remove"
                      aria-label={`Remove ${it.file.name}`}
                      className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-white/95 border border-line text-status-danger flex items-center justify-center hover:bg-status-danger-bg transition disabled:opacity-40"
                    >
                      <IconRenderer name="x" className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-xs font-medium text-navy truncate px-0.5" title={it.file.name}>{it.file.name}</p>
                  <p className="text-[11px] text-slate-500 tabular px-0.5">{formatSize(it.file.size)}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-white p-4 sm:p-5 shadow-sm space-y-4">
            <div className="space-y-2">
              <label htmlFor="image-converter-format" className="block text-xs font-bold text-slate-500">
                Convert to format
              </label>
              <select
                id="image-converter-format"
                value={format}
                disabled={busy}
                onChange={e => {
                  setFormat(e.target.value as ImageConvertFormat);
                  clearResults();
                }}
                aria-label="Convert to format"
                className="input-field font-semibold text-navy cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {OUTPUT_FORMATS.map(fmt => {
                  const isSource = disabledFormat === fmt;
                  const isUnsupported = fmt === 'avif' && !avifOk;
                  const suffix = isSource ? ' (uploaded format)' : isUnsupported ? ' (not supported)' : '';
                  return (
                    <option key={fmt} value={fmt} disabled={isSource || isUnsupported}>
                      {FORMAT_META[fmt].label}{suffix}
                    </option>
                  );
                })}
              </select>
              {disabledFormat && (
                <p className="text-xs text-slate-500">
                  {FORMAT_META[disabledFormat].label} is disabled because all uploaded images are already {FORMAT_META[disabledFormat].label}.
                </p>
              )}
              {!avifOk && (
                <p className="text-xs text-slate-500">AVIF export is not supported by this browser yet. Use WebP or PNG instead.</p>
              )}
            </div>

            {showQuality && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-500">Quality</span>
                  <span className="font-semibold text-navy tabular">{quality}%</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={100}
                  step={2}
                  value={quality}
                  disabled={busy}
                  onChange={e => {
                    setQuality(Number(e.target.value));
                    clearResults();
                  }}
                  aria-label="Output quality"
                  className="w-full accent-navy"
                />
              </div>
            )}

            {showBg && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-500">
                  {format === 'jpeg' ? 'Background color (for transparent images)' : 'Icon background'}
                </p>
                <div className="flex gap-2">
                  {(format === 'jpeg' ? BG_OPTIONS.filter(b => b.value !== 'transparent') : BG_OPTIONS).map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setBg(opt.value);
                        clearResults();
                      }}
                      className={`flex-1 min-h-9 px-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                        bg === opt.value
                          ? 'border-navy bg-navy text-white'
                          : 'border-line bg-white text-navy hover:border-line-strong'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {format === 'ico' && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-500">Icon size</p>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {ICO_SIZES.map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setIcoSize(opt.value);
                        clearResults();
                      }}
                      className={`min-h-9 px-2 rounded-xl border text-xs font-semibold transition-colors ${
                        icoSize === opt.value
                          ? 'border-navy bg-navy text-white'
                          : 'border-line bg-white text-navy hover:border-line-strong'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {hasSvg && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-500">SVG render scale</p>
                <div className="flex gap-2">
                  {[1, 2, 3, 4].map(scale => (
                    <button
                      key={scale}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setSvgScale(scale);
                        clearResults();
                      }}
                      className={`flex-1 min-h-9 rounded-xl border text-xs font-semibold transition-colors ${
                        svgScale === scale
                          ? 'border-navy bg-navy text-white'
                          : 'border-line bg-white text-navy hover:border-line-strong'
                      }`}
                    >
                      {scale}×
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                className="btn-primary flex-1"
                disabled={busy || format === disabledFormat || (format === 'avif' && !avifOk)}
                onClick={convertAll}
              >
                <IconRenderer name={busy ? 'refresh' : 'bolt'} className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
                {busy
                  ? `Converting ${Math.min(progress!.done + 1, progress!.total)}/${progress!.total}...`
                  : `Convert to ${FORMAT_META[format].label}${items.length > 1 ? ` (${items.length})` : ''}`}
              </button>
              {busy && (
                <button
                  type="button"
                  className="btn-outline"
                  onClick={() => {
                    abortRef.current = true;
                  }}
                >
                  Cancel
                </button>
              )}
            </div>

            {error && <p className="text-sm text-status-danger text-center">{error}</p>}
          </div>
        </>
      )}

      {failed.length > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs sm:text-sm text-red-700 space-y-1">
          {failed.map((f, i) => (
            <p key={i}>
              <span className="font-semibold">{f.name}:</span> {f.error}
            </p>
          ))}
        </div>
      )}

      {results.length === 1 && (
        <div className="rounded-2xl border border-green-200 bg-green-50 p-4 flex items-center gap-3 min-w-0">
          <img
            src={results[0].url}
            alt={results[0].name}
            className="w-16 h-16 rounded-xl object-contain bg-white border border-green-200 shrink-0 p-0.5"
          />
          <div className="flex-1 min-w-0">
            <p className="font-bold text-navy text-sm truncate">{results[0].name}</p>
            <p className="text-xs text-slate-600 tabular mt-0.5">
              <span className="text-green-600 font-bold">✓</span> {results[0].width}×{results[0].height} · {sizeDelta(results[0].sizeBefore, results[0].sizeAfter)}
            </p>
            {results[0].note && <p className="text-[11px] text-slate-500 mt-0.5">{results[0].note}</p>}
          </div>
          <button
            type="button"
            onClick={() => downloadBlob(results[0].blob, results[0].name)}
            className="btn-primary shrink-0 !py-2 !px-3.5 text-xs sm:text-sm"
          >
            <IconRenderer name="download" className="w-4 h-4" />
            Download
          </button>
        </div>
      )}

      {results.length > 1 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-bold text-navy text-sm sm:text-base">
              {results.length} converted images{' '}
              <span className="font-medium text-slate-500 tabular">
                · {formatSize(results.reduce((t, r) => t + r.sizeAfter, 0))} total
              </span>
            </p>
            <button
              type="button"
              disabled={zipping}
              onClick={downloadZip}
              className="btn-primary !py-2 !px-3.5 text-xs sm:text-sm"
            >
              <IconRenderer name={zipping ? 'refresh' : 'download'} className={`w-4 h-4 ${zipping ? 'animate-spin' : ''}`} />
              {zipping ? 'Zipping...' : 'Download All (ZIP)'}
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-3">
            {results.map((r, i) => (
              <div key={`${r.name}-${i}`} className="rounded-2xl border border-line bg-white p-2 shadow-sm flex flex-col gap-1.5 min-w-0">
                <div className="flex items-center justify-between gap-1 px-0.5">
                  <span className="badge bg-surface-muted text-navy border border-line tabular text-[10px]">{formatSize(r.sizeAfter)}</span>
                  <span className="text-[10px] font-semibold text-slate-500 uppercase">{r.ext}</span>
                </div>
                <div className="aspect-square bg-surface-muted rounded-xl overflow-hidden flex items-center justify-center p-1">
                  <img src={r.url} alt={r.name} className="max-w-full max-h-full object-contain" />
                </div>
                <div className="flex items-center justify-between gap-1.5 px-0.5">
                  <span className="text-[11px] font-medium text-navy truncate" title={r.name}>{r.name}</span>
                  <button
                    type="button"
                    onClick={() => downloadBlob(r.blob, r.name)}
                    title={`Download ${r.name}`}
                    aria-label={`Download ${r.name}`}
                    className="w-8 h-8 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition shrink-0"
                  >
                    <IconRenderer name="download" className="w-3.5 h-3.5" />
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
