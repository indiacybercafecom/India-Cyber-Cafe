import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Crop, Droplets, Maximize2, RotateCw, Scaling, SlidersHorizontal, Sparkles, Stamp, Type, Wand2, X } from 'lucide-react';
import { IconRenderer } from '../../components/Icons';
import { showToast } from '../../components/Toast';
import { getToolSeoPage } from '../../utils/seoContent';
import {
  DEFAULT_STATE, EXT, defaultFormat, editCount,
  type ImgState, type OutFormat,
} from '../../utils/tools/editImageModel';
import type { Src } from '../../utils/tools/editImage';
import type { Tab } from '../../components/tools/ImageCanvasEditor';
import { consumePendingEditImage } from '../../utils/tools/editImageHandoff';
import { exportOpts, planToState } from '../../utils/tools/editImagePlan';
import type { EditImageArgs } from '../../server-shared/toolsText';
import {
  DropZone, PageHeader, PrivacyNote, ToolBreadcrumbs, ToolSeoMeta, baseName, downloadBlob, formatSize,
} from '../Tools';

const ImageCanvasEditor = lazy(() => import('../../components/tools/ImageCanvasEditor'));
const engine = () => import('../../utils/tools/editImage');

const isImage = (f: File) => /^image\/(png|jpe?g|webp|gif|bmp|avif)/i.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name);
const KB_CHIPS = [20, 50, 100, 200, 500];

interface Loaded { name: string; type: string; size: number; full: HTMLCanvasElement }
interface Result { blob: Blob; name: string; w: number; h: number; note?: string }

const QUICK: { tab: Tab; label: string; icon: any }[] = [
  { tab: 'crop', label: 'Crop', icon: Crop },
  { tab: 'resize', label: 'Resize', icon: Scaling },
  { tab: 'rotate', label: 'Rotate / Flip', icon: RotateCw },
  { tab: 'adjust', label: 'Adjust', icon: SlidersHorizontal },
  { tab: 'filters', label: 'Filters / B&W', icon: Sparkles },
  { tab: 'text', label: 'Add text', icon: Type },
  { tab: 'blur', label: 'Blur / Hide', icon: Droplets },
  { tab: 'watermark', label: 'Watermark', icon: Stamp },
  { tab: 'background', label: 'Background', icon: Wand2 },
];

export default function EditImage() {
  const [file, setFile] = useState<Loaded | null>(null);
  const [state, setState] = useState<ImgState>(DEFAULT_STATE);
  const [editorTab, setEditorTab] = useState<Tab | null>(null);
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [format, setFormat] = useState<OutFormat>('jpeg');
  const [quality, setQuality] = useState(92);
  const [maxKB, setMaxKB] = useState<number | null>(null);
  const logos = useRef<Map<string, Src>>(new Map());
  const seoPage = getToolSeoPage('/tools/image/edit-image')!;

  const open = async (files: File[], plan?: { args: EditImageArgs; tab: Tab }) => {
    const f = files.find(isImage);
    if (!f) { showToast('Please choose an image (JPG, PNG or WebP)', 'error'); return; }
    setError(''); setResult(null); setLoading('Opening image...');
    try {
      const { fileToCanvas } = await engine();
      const full = await fileToCanvas(f);
      logos.current = new Map();
      setFile({ name: f.name, type: f.type, size: f.size, full });
      if (plan) {
        // photo + edits handed over from the /tools chat
        const ex = exportOpts(plan.args, defaultFormat(f.type, f.name));
        setState(planToState(plan.args, DEFAULT_STATE, { w: full.width, h: full.height }));
        setFormat(ex.format);
        setMaxKB(ex.maxKB || null);
        setEditorTab(plan.tab);
      } else {
        setState(DEFAULT_STATE);
        setFormat(defaultFormat(f.type, f.name));
        setEditorTab('select');
      }
    } catch (e: any) {
      setError(e?.message || 'This image could not be opened. Please check the file.');
    } finally {
      setLoading('');
    }
  };

  /* photo handed over from the /tools chat (in-memory or Popup -> Side Panel IndexedDB) */
  useEffect(() => {
    let active = true;
    void consumePendingEditImage().then(p => {
      if (active && p) void open([p.file], { args: p.args, tab: p.tab });
    });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* preview of the current edit on the page */
  useEffect(() => {
    if (!file) { setPreviewUrl(null); return; }
    let cancelled = false;
    (async () => {
      const { renderImage, scaleTo } = await engine();
      const small = scaleTo(file.full, 900);
      const k = small.width / file.full.width;
      const c = renderImage(small, state, k, 'full', { logos: logos.current });
      c.toBlob(b => { if (!cancelled && b) setPreviewUrl(prev => { if (prev) URL.revokeObjectURL(prev); return URL.createObjectURL(b); }); }, 'image/png');
    })();
    return () => { cancelled = true; };
  }, [file, state]);

  const save = async () => {
    if (!file) return;
    setBusy(true); setError('');
    try {
      await new Promise(r => setTimeout(r, 30));
      const { renderImage, exportImage } = await engine();
      const c = renderImage(file.full, state, 1, 'full', { logos: logos.current });
      const out = await exportImage(c, format, quality / 100, maxKB);
      const name = `${baseName(file.name)}-edited.${EXT[out.fmt]}`;
      setResult({ blob: out.blob, name, w: out.w, h: out.h, note: out.note });
      showToast('Edited image ready');
    } catch (e: any) {
      setError(e?.message || 'Could not save this image.');
    } finally {
      setBusy(false);
    }
  };

  const reset = () => { setFile(null); setState(DEFAULT_STATE); setResult(null); setError(''); logos.current = new Map(); };
  const edits = editCount(state);
  const transparentWarn = format === 'jpeg' && (state.bg.remove && !state.bg.fill || (state.radius > 0 && !state.padding && !state.border));

  return (
    <div className="space-y-6 sm:space-y-8 max-w-4xl mx-auto">
      <ToolSeoMeta page={seoPage} />
      <ToolBreadcrumbs page={seoPage} />
      <PageHeader title={seoPage.heading} subtitle={seoPage.subtitle} />

      {!file && (
        <DropZone
          accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,.jpg,.jpeg,.png,.webp"
          label={loading || 'Click to upload image / फोटो अपलोड करें'}
          hint="JPG, PNG, WebP · Max 40 MB. Tap to select or drag and drop"
          onFiles={f => void open(f)}
        />
      )}
      {!file && error && <p className="text-sm text-status-danger text-center">{error}</p>}

      {file && (
        <>
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-white p-3 sm:p-4 shadow-sm">
            <span className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0"><IconRenderer name="image" className="w-5 h-5 text-navy" /></span>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-navy text-sm truncate">{file.name}</p>
              <p className="text-xs text-slate-500 tabular">{file.full.width} × {file.full.height} px · {formatSize(file.size)}{edits ? ` · ${edits} edit${edits === 1 ? '' : 's'}` : ''}</p>
            </div>
            <div className="flex gap-2 w-full sm:w-auto">
              <button type="button" onClick={() => setEditorTab('select')} className="btn-primary min-h-10 px-4 flex-1 sm:flex-none"><Maximize2 className="w-4 h-4" /> Open editor</button>
              <button type="button" onClick={reset} className="btn-outline min-h-10 px-4"><X className="w-4 h-4" /> Close</button>
            </div>
          </div>

          {!editorTab && (
            <div className="rounded-2xl border border-line bg-white p-3 sm:p-4 shadow-sm">
              <button type="button" onClick={() => setEditorTab('select')} className="block w-full rounded-xl overflow-hidden border border-line"
                style={{ background: 'repeating-conic-gradient(#e5e7eb 0% 25%, #fff 0% 50%) 50% / 16px 16px' }} aria-label="Open editor">
                {previewUrl ? <img src={previewUrl} alt="Edited preview" className="block mx-auto max-h-[320px] w-auto max-w-full object-contain" /> : <span className="block py-12 text-sm text-slate-400">Loading...</span>}
              </button>
              <div className="flex gap-2 overflow-x-auto no-scrollbar pt-3">
                {QUICK.map(q => (
                  <button key={q.tab} type="button" onClick={() => setEditorTab(q.tab)} className="shrink-0 h-9 px-3 rounded-lg border border-line text-xs font-semibold text-navy hover:bg-surface-muted flex items-center gap-1.5">
                    <q.icon className="w-4 h-4" /> {q.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {editorTab && (
            <Suspense fallback={<div className="rounded-2xl border border-line bg-white p-6 text-center text-xs text-slate-500">Opening editor...</div>}>
              <ImageCanvasEditor
                full={file.full}
                name={file.name}
                state={state}
                logos={logos.current}
                startTab={editorTab}
                onClose={next => { setEditorTab(null); if (next !== state) { setState(next); setResult(null); } }}
              />
            </Suspense>
          )}

          <div className="rounded-2xl border border-line bg-white p-4 sm:p-6 shadow-sm space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <span className="block text-xs font-bold text-slate-500 mb-1.5">Format</span>
                <div className="flex gap-1.5">
                  {(['jpeg', 'png', 'webp'] as OutFormat[]).map(f => (
                    <button key={f} type="button" onClick={() => { setFormat(f); setResult(null); }} className={`h-9 px-4 rounded-lg border text-xs font-semibold uppercase ${format === f ? 'bg-navy text-white border-navy' : 'border-line text-navy hover:bg-surface-muted'}`}>{f === 'jpeg' ? 'JPG' : f}</button>
                  ))}
                </div>
              </div>
              {format !== 'png' && (
                <label className="block">
                  <span className="block text-xs font-bold text-slate-500 mb-1.5">Quality · {quality}%</span>
                  <input type="range" min={30} max={100} value={quality} onChange={e => { setQuality(Number(e.target.value)); setResult(null); }} className="w-full accent-[#000080]" />
                </label>
              )}
              <div className="sm:col-span-2">
                <span className="block text-xs font-bold text-slate-500 mb-1.5">Max file size (for online forms)</span>
                <div className="flex flex-wrap gap-1.5 items-center">
                  <button type="button" onClick={() => { setMaxKB(null); setResult(null); }} className={`h-9 px-3 rounded-lg border text-xs font-semibold ${maxKB === null ? 'bg-navy text-white border-navy' : 'border-line text-navy hover:bg-surface-muted'}`}>No limit</button>
                  {KB_CHIPS.map(kb => (
                    <button key={kb} type="button" onClick={() => { setMaxKB(kb); setResult(null); }} className={`h-9 px-3 rounded-lg border text-xs font-semibold ${maxKB === kb ? 'bg-navy text-white border-navy' : 'border-line text-navy hover:bg-surface-muted'}`}>{kb} KB</button>
                  ))}
                  <input type="number" min={5} max={20000} placeholder="KB" value={maxKB && !KB_CHIPS.includes(maxKB) ? maxKB : ''} onChange={e => { const v = Number(e.target.value); setMaxKB(v > 0 ? v : null); setResult(null); }} className="input-field w-24 h-9" aria-label="Custom KB limit" />
                </div>
              </div>
            </div>
            {transparentWarn && <p className="text-xs text-slate-500">JPG has no transparency, so empty parts will turn white. Choose PNG to keep them clear.</p>}
            <button type="button" className="btn-primary w-full" disabled={busy} onClick={() => void save()}>
              <IconRenderer name={busy ? 'refresh' : 'save'} className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
              {busy ? 'Saving image...' : 'Save edited image'}
            </button>
            {error && <p className="text-sm text-status-danger text-center">{error}</p>}
          </div>

          {result && !busy && (
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-green-50 rounded-2xl border border-green-200 text-sm" role="status">
              <div className="flex items-start gap-2.5 min-w-0">
                <span className="text-green-600 font-bold text-lg leading-none mt-0.5 shrink-0">✓</span>
                <div className="min-w-0">
                  <p className="font-bold text-navy break-all">{result.name}</p>
                  <p className="text-xs text-slate-600 tabular mt-0.5">{result.w} × {result.h} px · {formatSize(result.blob.size)}</p>
                  {result.note && <p className="text-xs text-slate-600 mt-0.5">{result.note}</p>}
                </div>
              </div>
              <button type="button" className="btn-primary w-full sm:w-auto" onClick={() => downloadBlob(result.blob, result.name)}>
                <IconRenderer name="download" className="w-4 h-4" /> Download
              </button>
            </div>
          )}
        </>
      )}

      <PrivacyNote />
    </div>
  );
}
