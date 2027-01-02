import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, CornerLeftUp, Download, X } from 'lucide-react';
import { PdfViewerModal } from './PdfViewerModal';
import { IconRenderer } from './Icons';
import { showToast } from './Toast';
import { countPdfPages, type RenderedPage } from '../utils/pdfToImages';
import {
  checkPlan, commitTurn, createChatState, defaultArgs, describePlan, fetchServerStats, formatStats, getTool, guardNoFalseReupload, isPdfFile, isToolsDebug,
  listTools, readCommand, resolveLocal, setPlan, understandAgent,
  type AgentDecision, type AgentIntentContext, type ChatState, type FileCatalogEntry, type FileInfo, type IntentResult, type TimelineSnapshotMeta, type ToolPlan,
} from '../utils/toolsIntent';
import { getToolHandler, type ToolOutput } from '../utils/toolHandlers';
import { useNavigate } from 'react-router-dom';
import { setPendingEditFile } from '../utils/tools/editPdfHandoff';
import { persistPendingEditImage, setPendingEditImage, tabForArgs, type EditImageTab } from '../utils/tools/editImageHandoff';
import type { EditImageArgs } from '../server-shared/toolsText';
import { clearToolsChat, loadToolsChat, saveToolsChat, splitSteps, type StoredFileRecord } from '../utils/toolsChatStore';
import { parseIloveSlashCommand, planIloveCommand, runIloveCommand } from '../utils/iloveApi';
import { CHAT_SYNC_CHANNEL, broadcastChatUpdated } from '../shared/ExtNavContext';
import {
  FORMAT_META,
  OUTPUT_FORMATS,
  getDisabledOutputFormat,
  pickFallbackOutputFormat,
  supportsAvifEncoding,
  type ImageConvertFormat,
} from '../utils/tools/imageConverter';

/* Tools chat on /tools: the local engine picks (AI only for messages it cannot read) the tool + settings, the real browser tool does the work. */

interface Attached { id: string; file: File; pages?: number }

type Msg =
  | { id: string; role: 'user'; text: string; files: string[]; fileIds?: string[] }
  | { id: string; role: 'bot'; text: string; offerButtons?: boolean }
  | { id: string; role: 'plan'; plan: ToolPlan; state: 'ready' | 'running' | 'done' | 'cancelled'; steps?: ToolPlan[]; files?: Attached[]; fileIds?: string[] }
  | { id: string; role: 'progress'; text: string; done: number; total: number }
  | { id: string; role: 'images'; pages: RenderedPage[]; ext: string; base: string }
  | {
      id: string;
      role: 'converted_images';
      items: { blob: Blob; url: string; name: string; mime: string; ext: string; sizeBefore: number; sizeAfter: number; note?: string }[];
      format: string;
      ext: string;
    }
  | { id: string; role: 'pdf'; blob: Blob; name: string; pages: number; sizeBefore?: number; sizeAfter?: number }
  | { id: string; role: 'file'; blob: Blob; name: string; meta: string; url?: string };

const RE_WRONG_FILE_REASON = /^(image_has_no_pages|image_for_pdf_tool|pdf_for_image_tool|wrong_file_for_tool)$/;
const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function fmtSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
function baseName(name: string) { return name.replace(/\.[^.]+$/, '') || 'file'; }
function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Count "/Type /Page" objects to verify the PDF we wrote has the right page count. */

const HINTS = ['PDF to image', 'JPG to PNG', 'PNG to WebP', 'Photos to PDF', 'Merge PDFs', 'Split PDF', 'Compress PDF', 'Edit PDF', 'Page 2 ghumao', 'Page number lagao', 'Protect PDF', 'Unlock PDF', 'Only page 2', 'Page 3 bhi', 'PNG me do', 'Page 5 hata do', 'High quality', 'Ulta order'];
const SUGGESTIONS = ['Convert this PDF to images', 'Convert JPG to PNG', 'Compress this PDF', 'Protect this PDF with password', 'Unlock this PDF', 'Merge these PDFs', 'Split this PDF into pages'];
const SLASH_COMMANDS = [
  { cmd: '/ilovepdf', desc: 'All iLovePDF & iLoveIMG tools' },
];

function Toggle<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-1.5">
      {options.map(([v, l]) => (
        <button key={v} type="button" onClick={() => onChange(v)}
          className={`flex-1 min-h-9 px-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${value === v ? 'border-navy bg-navy text-white' : 'border-line bg-white text-navy hover:border-line-strong'}`}>
          {l}
        </button>
      ))}
    </div>
  );
}

function GenericEditor({ plan, onChange }: { plan: ToolPlan; onChange: (p: ToolPlan) => void }) {
  const def = getTool(plan.tool);
  if (!def) return null;
  const args = plan.args as unknown as Record<string, string | number>;
  return (
    <div className="grid grid-cols-1 gap-2 pt-2">
      {def.params.map(p => {
        if (p.kind === 'turns' || p.kind === 'sequence' || p.kind === 'groups') return null;
        if (p.kind === 'enum' && p.values?.length) {
          const opts = p.values.map(v => [v, p.labels?.[v] ?? p.label(v)] as [string, string]);
          return (
            <Toggle
              key={p.name}
              value={String(args[p.name] ?? p.default)}
              options={opts}
              onChange={v => onChange({ ...plan, args: { ...args, [p.name]: v } } as unknown as ToolPlan)}
            />
          );
        }
        if (p.kind === 'pages') {
          return (
            <input
              key={p.name}
              value={String(args[p.name] ?? p.default)}
              onChange={e => onChange({ ...plan, args: { ...args, [p.name]: e.target.value.replace(/[^0-9,\-alAL]/g, '') || 'all' } } as unknown as ToolPlan)}
              className="min-h-9 rounded-xl border border-line px-3 text-sm text-navy"
              placeholder="all / 2 / 1-3"
              aria-label="Pages"
            />
          );
        }
        return null;
      })}
    </div>
  );
}

/** Edit Image plan card: what will be done (chips, tap to drop) + watermark / text words. */
const IMG_OP_LABEL: Record<string, string> = {
  bg_remove: 'Remove background', bg_fill: 'Background colour', watermark: 'Watermark', text: 'Text', max_kb: 'Max KB', preset: 'Preset size',
  resize: 'Resize', rotate: 'Rotate', flip: 'Mirror', bw: 'Black & white', gray: 'Grayscale', filter: 'Filter', adjust: 'Adjust', blur: 'Blur', pixelate: 'Pixelate', border: 'Border',
};
function EditImageEditor({ plan, onChange }: { plan: ToolPlan; onChange: (p: ToolPlan) => void }) {
  const a = plan.args as unknown as EditImageArgs & Record<string, string | number>;
  const ops = String(a.ops || '').split(',').filter(Boolean);
  const set = (patch: Record<string, string | number | undefined>) => {
    const next: Record<string, string | number> = { ...(a as any) };
    for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete next[k]; else next[k] = v; }
    onChange({ ...plan, args: next } as unknown as ToolPlan);
  };
  const drop = (op: string) => {
    const rest = ops.filter(o => o !== op);
    const clear: Record<string, undefined> = {};
    const KEYS: Record<string, string[]> = {
      bg_remove: ['bgRemove', 'bgKey'], bg_fill: ['bgFill'], watermark: ['wmText', 'wmPos'], text: ['text', 'textPos'], max_kb: ['maxKB'], preset: ['preset'],
      resize: ['width', 'height'], rotate: ['rotate'], flip: ['flip'], bw: ['bw'], gray: ['gray'], filter: ['filter'], adjust: ['brightness', 'contrast', 'saturation'],
      blur: ['blur'], pixelate: ['pixelate'], border: ['border', 'padding', 'radius'],
    };
    for (const k of KEYS[op] || []) clear[k] = undefined;
    set({ ...clear, ops: rest.join(',') || undefined });
  };
  return (
    <div className="grid grid-cols-1 gap-2 pt-2">
      <Toggle value={String(a.action || 'run')} options={[['run', 'Apply now'], ['editor', 'Open editor']]} onChange={v => set({ action: v })} />
      {ops.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {ops.map(o => (
            <button key={o} type="button" onClick={() => drop(o)} className="h-8 px-3 rounded-full border border-line text-xs font-semibold text-navy hover:bg-surface-muted" title="Remove">
              {IMG_OP_LABEL[o] || o}{o === 'max_kb' && a.maxKB ? ` ${a.maxKB}` : ''} ×
            </button>
          ))}
        </div>
      )}
      {ops.includes('watermark') && (
        <input value={String(a.wmText ?? '')} maxLength={60} onChange={e => set({ wmText: e.target.value })}
          className="min-h-9 rounded-xl border border-line px-3 text-sm text-navy" placeholder="Watermark text" aria-label="Watermark text" />
      )}
      {ops.includes('text') && (
        <input value={String(a.text ?? '')} maxLength={80} onChange={e => set({ text: e.target.value })}
          className="min-h-9 rounded-xl border border-line px-3 text-sm text-navy" placeholder="Text on photo" aria-label="Text on photo" />
      )}
      {ops.includes('max_kb') && (
        <input type="number" min={5} max={51200} value={Number(a.maxKB || 0) || ''} onChange={e => set({ maxKB: Math.max(0, Math.min(51200, Number(e.target.value) || 0)) || undefined })}
          className="min-h-9 rounded-xl border border-line px-3 text-sm text-navy" placeholder="Max size in KB" aria-label="Max size in KB" />
      )}
    </div>
  );
}

function ImageConverterEditor({ plan, files, onChange }: { plan: Extract<ToolPlan, { tool: 'image_converter' }>; files: File[]; onChange: (p: ToolPlan) => void }) {
  const a = plan.args;
  const [avifOk, setAvifOk] = useState(true);
  const disabledFormat = getDisabledOutputFormat(files);

  useEffect(() => {
    let alive = true;
    void supportsAvifEncoding().then(ok => {
      if (alive) setAvifOk(ok);
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if ((disabledFormat && a.format === disabledFormat) || (a.format === 'avif' && !avifOk)) {
      onChange({ ...plan, args: { ...a, format: pickFallbackOutputFormat(disabledFormat, avifOk) } });
    }
  }, [disabledFormat, a.format, avifOk]);

  const effectiveFormat = (disabledFormat && a.format === disabledFormat) || (a.format === 'avif' && !avifOk)
    ? pickFallbackOutputFormat(disabledFormat, avifOk)
    : a.format;
  const isLossy = effectiveFormat === 'jpeg' || effectiveFormat === 'webp' || effectiveFormat === 'avif';

  return (
    <div className="grid grid-cols-1 gap-2 pt-2">
      <div className="space-y-1">
        <select
          value={effectiveFormat}
          onChange={e => onChange({ ...plan, args: { ...a, format: e.target.value as ImageConvertFormat } })}
          aria-label="Convert to format"
          className="input-field !min-h-9 !py-1.5 !text-sm font-semibold text-navy cursor-pointer"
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
          <p className="text-[11px] text-slate-500">
            {FORMAT_META[disabledFormat].label} is disabled because all uploaded images are already {FORMAT_META[disabledFormat].label}.
          </p>
        )}
      </div>
      {isLossy && (
        <Toggle value={a.quality} options={[['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]} onChange={v => onChange({ ...plan, args: { ...a, quality: v } })} />
      )}
      {effectiveFormat === 'jpeg' && (
        <Toggle value={a.bg === 'black' ? 'black' : 'white'} options={[['white', 'White bg'], ['black', 'Black bg']]} onChange={v => onChange({ ...plan, args: { ...a, bg: v } })} />
      )}
      {effectiveFormat === 'ico' && (
        <div className="grid grid-cols-5 gap-1">
          {([['multi', 'Multi'], ['32', '32'], ['64', '64'], ['128', '128'], ['256', '256']] as const).map(([v, l]) => (
            <button key={v} type="button" onClick={() => onChange({ ...plan, args: { ...a, icoSize: v } })}
              className={`min-h-9 px-1 rounded-xl border text-xs font-semibold transition-colors ${a.icoSize === v ? 'border-navy bg-navy text-white' : 'border-line bg-white text-navy hover:border-line-strong'}`}>
              {l}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PlanEditor({ plan, onChange, names = [], files = [] }: { plan: ToolPlan; onChange: (p: ToolPlan) => void; names?: string[]; files?: File[] }) {
  if (plan.tool === 'pdf_to_image') {
    const a = plan.args;
    return (
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2">
        <Toggle value={a.format} options={[['jpeg', 'JPG'], ['png', 'PNG']]} onChange={v => onChange({ ...plan, args: { ...a, format: v } })} />
        <Toggle value={a.quality} options={[['normal', 'Normal'], ['high', 'High']]} onChange={v => onChange({ ...plan, args: { ...a, quality: v } })} />
        <input value={a.pages} onChange={e => onChange({ ...plan, args: { ...a, pages: e.target.value.replace(/[^0-9,\-alAL]/g, '') || 'all' } })}
          className="min-h-9 rounded-xl border border-line px-3 text-sm text-navy" placeholder="all / 2 / 1-3" aria-label="Pages" />
      </div>
    );
  }
  if (plan.tool === 'merge_pdf') {
    const a = plan.args;
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
        <Toggle value={a.sequence ? ('custom' as any) : a.order} options={[['as_uploaded', 'Same'], ['reverse', 'Reverse'], ['by_name', 'By name']]} onChange={v => onChange({ ...plan, args: { ...a, order: v, sequence: '' } })} />
        {names.length > 1 && <PhotoOrder title="PDF order" names={names} sequence={a.sequence || ''} onChange={seq => onChange({ ...plan, args: { ...a, order: 'as_uploaded', sequence: seq } })} />}
      </div>
    );
  }
  if (plan.tool === 'pdf_to_office') {
    const a = plan.args;
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
        <Toggle value={a.target} options={[['docx', 'Word'], ['xlsx', 'Excel'], ['pptx', 'PPT'], ['txt', 'Text']]} onChange={v => onChange({ ...plan, args: { ...a, target: v } })} />
        <input value={a.pages} onChange={e => onChange({ ...plan, args: { ...a, pages: e.target.value.replace(/[^0-9,\-alAL]/g, '') || 'all' } })}
          className="min-h-9 rounded-xl border border-line px-3 text-sm text-navy" placeholder="all / 2 / 1-3" aria-label="Pages" />
      </div>
    );
  }
  if (plan.tool === 'split_pdf') {
    const a = plan.args;
    return (
      <div className="grid grid-cols-1 gap-2 pt-2">
        <Toggle value={a.mode} options={[['each', 'Every page'], ['extract', 'Selected pages'], ['groups', 'Groups']]} onChange={v => onChange({ ...plan, args: { ...a, mode: v } })} />
        {a.mode === 'extract' && (
          <input value={a.pages} onChange={e => onChange({ ...plan, args: { ...a, pages: e.target.value.replace(/[^0-9,\-alAL]/g, '') || 'all' } })}
            className="min-h-9 rounded-xl border border-line px-3 text-sm text-navy" placeholder="2-5 / 1,3" aria-label="Pages" />
        )}
        {a.mode === 'groups' && (
          <input value={a.groups} onChange={e => onChange({ ...plan, args: { ...a, groups: e.target.value.replace(/[^0-9,;\-]/g, '') } })}
            className="min-h-9 rounded-xl border border-line px-3 text-sm text-navy" placeholder="1-3;4-6" aria-label="Page groups" />
        )}
      </div>
    );
  }
  if (plan.tool === 'images_to_pdf') {
    const a = plan.args;
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
        <Toggle value={a.pageSize} options={[['a4', 'A4'], ['fit', 'Same as image']]} onChange={v => onChange({ ...plan, args: { ...a, pageSize: v } })} />
        {a.pageSize === 'a4' && <Toggle value={a.orientation || 'auto'} options={[['auto', 'Auto'], ['portrait', 'Portrait'], ['landscape', 'Landscape']]} onChange={v => onChange({ ...plan, args: { ...a, orientation: v } })} />}
        <Toggle value={a.sequence ? ('custom' as any) : a.order} options={[['as_uploaded', 'Same'], ['reverse', 'Reverse'], ['by_name', 'By name']]} onChange={v => onChange({ ...plan, args: { ...a, order: v, sequence: '' } })} />
        {names.length > 1 && <PhotoOrder names={names} sequence={a.sequence || ''} onChange={seq => onChange({ ...plan, args: { ...a, order: 'as_uploaded', sequence: seq } })} />}
      </div>
    );
  }
  if (plan.tool === 'edit_image') return <EditImageEditor plan={plan} onChange={onChange} />;
  if (plan.tool === 'image_converter') return <ImageConverterEditor plan={plan} files={files} onChange={onChange} />;
  return <GenericEditor plan={plan} onChange={onChange} />;
}

/** Same as the Images to PDF page: move photos left / right to set the page order (chat keeps it as "sequence"). */
function PhotoOrder({ names, sequence, onChange, title = 'Page order' }: { names: string[]; sequence: string; onChange: (seq: string) => void; title?: string }) {
  const n = names.length;
  const cur = (sequence && sequence.split(',').length === n ? sequence.split(',').map(Number) : Array.from({ length: n }, (_, i) => i + 1));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= n) return;
    const next = [...cur]; [next[i], next[j]] = [next[j], next[i]];
    onChange(next.every((k, x) => k === x + 1) ? '' : next.join(','));
  };
  return (
    <div className="sm:col-span-2 space-y-1.5">
      <p className="text-xs font-bold text-slate-500">{title}</p>
      <ol className="no-scrollbar flex gap-1.5 overflow-x-auto list-none p-0 m-0">
        {cur.map((k, i) => (
          <li key={k} className="shrink-0 flex items-center gap-1 rounded-xl border border-line bg-white px-1.5 py-1 text-xs text-navy">
            <button type="button" aria-label={`Move ${names[k - 1]} left`} disabled={i === 0} onClick={() => move(i, -1)} className="w-6 h-6 rounded-lg disabled:opacity-30 hover:bg-primary/10"><ChevronLeft className="w-4 h-4 mx-auto" /></button>
            <span className="font-semibold">{i + 1}.</span>
            <span className="max-w-[7rem] truncate" title={names[k - 1]}>{names[k - 1]}</span>
            <button type="button" aria-label={`Move ${names[k - 1]} right`} disabled={i === n - 1} onClick={() => move(i, 1)} className="w-6 h-6 rounded-lg disabled:opacity-30 hover:bg-primary/10"><ChevronRight className="w-4 h-4 mx-auto" /></button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* Full-screen image viewer: tap an image card to open, X / Esc / back-tap to close, arrows or swipe for other pages. */
function ImageViewer({ pages, start, base, ext, onClose, title, fileName }: { pages: RenderedPage[]; start: number; base: string; ext: string; onClose: () => void; title?: string; fileName?: string }) {
  const [i, setI] = useState(start);
  const touchX = useRef<number | null>(null);
  const p = pages[i];
  const go = (d: number) => setI(v => Math.min(pages.length - 1, Math.max(0, v + d)));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, []);
  if (!p) return null;
  return (
    <div className="fixed inset-0 app-safe-inset z-[3000] flex flex-col bg-black/10 backdrop-blur-md" role="dialog" aria-modal="true">
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 text-navy">
        <button type="button" onClick={onClose} className="w-10 h-10 shrink-0 rounded-full bg-white text-navy shadow-md hover:bg-surface-muted flex items-center justify-center" title="Close" aria-label="Close">
          <X className="w-5 h-5" />
        </button>
        <p className="min-w-0 max-w-[70%] mx-auto rounded-full bg-white/90 shadow-md px-3 py-1.5 text-center text-sm font-semibold text-navy truncate tabular">{title ?? `Page ${p.index}`}{pages.length > 1 ? ` · ${i + 1}/${pages.length}` : ''} <span className="text-slate-500 font-medium">· {fmtSize(p.blob.size)} · {ext.toUpperCase()}</span></p>
        <button type="button" onClick={() => downloadBlob(p.blob, fileName ?? `${base}-page-${p.index}.${ext}`)} className="w-10 h-10 shrink-0 rounded-full bg-primary text-navy shadow-md hover:opacity-90 flex items-center justify-center" title="Download" aria-label="Download">
          <Download className="w-5 h-5" />
        </button>
      </div>
      <div className="relative flex-1 min-h-0 flex items-center justify-center p-3"
        onClick={e => { if (e.target === e.currentTarget) onClose(); }}
        onTouchStart={e => { touchX.current = e.touches[0].clientX; }}
        onTouchEnd={e => { if (touchX.current == null) return; const dx = e.changedTouches[0].clientX - touchX.current; touchX.current = null; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); }}>
        <img src={p.url} alt={`Page ${p.index}`} className="max-w-full max-h-full object-contain rounded-xl bg-white shadow-2xl select-none" draggable={false} />
        {pages.length > 1 && i > 0 && (
          <button type="button" onClick={() => go(-1)} className="absolute left-2 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white shadow-md hover:bg-surface-muted text-navy flex items-center justify-center" aria-label="Previous"><ChevronLeft className="w-6 h-6" /></button>
        )}
        {pages.length > 1 && i < pages.length - 1 && (
          <button type="button" onClick={() => go(1)} className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white shadow-md hover:bg-surface-muted text-navy flex items-center justify-center" aria-label="Next"><ChevronRight className="w-6 h-6" /></button>
        )}
      </div>
    </div>
  );
}

type Viewer = { kind: 'img'; pages: RenderedPage[]; start: number; base: string; ext: string; title?: string; fileName?: string; tempUrl?: string } | { kind: 'pdf'; url: string; blob: Blob; name: string };

export function ToolsAiChat({ compact = false, popup = false }: { compact?: boolean; popup?: boolean } = {}) {
  const navigate = useNavigate();
  const [draftFiles, setDraftFiles] = useState<Attached[]>([]); // transient composer chips (cleared on Send)
  const [text, setText] = useState('');
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const slashMirrorRef = useRef<HTMLDivElement>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [thinking, setThinking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const openPdf = (blob: Blob, name: string) => setViewer({ kind: 'pdf', url: URL.createObjectURL(blob), blob, name });
  const isOpen = viewer !== null;
  // edited photo (file card) -> same full-screen image viewer as page images
  const openImgFile = (m: { blob: Blob; name: string; url?: string }) => {
    const url = m.url || URL.createObjectURL(m.blob);
    setViewer({ kind: 'img', pages: [{ index: 1, url, blob: m.blob } as any], start: 0, base: baseName(m.name), ext: (m.name.split('.').pop() || 'img').toLowerCase(), title: m.name, fileName: m.name, tempUrl: m.url ? undefined : url });
  };
  const openEditImagePage = (payload: { file: File; args: EditImageArgs; tab: EditImageTab }) => {
    setPendingEditImage(payload);
    if (popup) {
      void persistPendingEditImage(payload).then(() => navigate('/tools/image/edit-image'));
    } else {
      navigate('/tools/image/edit-image');
    }
  };
  // phone/browser Back closes the viewer: push a history entry on open, close on popstate
  useEffect(() => {
    if (!isOpen) return;
    window.history.pushState({ ...(window.history.state || {}), toolsViewer: true }, '');
    const onPop = () => clearViewer();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [isOpen]);
  const closeViewer = () => { if (window.history.state?.toolsViewer) window.history.back(); else clearViewer(); };
  const clearViewer = () => setViewer(v => { if (v?.kind === 'pdf') URL.revokeObjectURL(v.url); if (v?.kind === 'img' && v.tempUrl) URL.revokeObjectURL(v.tempUrl); return null; });
  // attached file chip -> same viewer (image full screen, PDF in the site's PDF viewer)
  const openAttached = (f: File) => {
    if (isPdfFile(f)) return openPdf(f, f.name);
    if (f.type.startsWith('image/')) {
      const url = URL.createObjectURL(f);
      return setViewer({ kind: 'img', pages: [{ index: 1, url, blob: f }], start: 0, base: baseName(f.name), ext: (f.name.split('.').pop() || 'img').toLowerCase(), title: f.name, fileName: f.name, tempUrl: url });
    }
    showToast('Preview is only for images and PDFs', 'info');
  };
  const [editing, setEditing] = useState<string | null>(null);
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [showPw, setShowPw] = useState<Record<string, boolean>>({});
  const lastUploaded = useRef<Attached[]>([]); // most recent batch uploaded & sent by the user
  const lastOut = useRef<Attached[]>([]); // files the last run produced, for chaining
  const preferSource = useRef<'upload' | 'out'>('upload'); // which source is newer for empty-draft follow-ups
  // Immutable on-device file vault + ordered timeline for Undo/Redo/original recovery
  const fileRecordsRef = useRef<Map<string, StoredFileRecord>>(new Map());
  const timelineRef = useRef<TimelineSnapshotMeta[]>([]);
  const cursorRef = useRef<number>(-1);
  const originalBatchIdsRef = useRef<string[]>([]);

  const hydrateFiles = (ids: string[]): Attached[] => {
    const out: Attached[] = [];
    for (const id of ids) {
      const rec = fileRecordsRef.current.get(id);
      if (rec?.file) out.push({ id: rec.id, file: rec.file, pages: rec.pages });
    }
    return out;
  };
  const currentActiveIds = (): string[] => {
    const cur = timelineRef.current[cursorRef.current];
    if (cur?.fileIds?.length) {
      const valid = cur.fileIds.filter(id => fileRecordsRef.current.has(id));
      if (valid.length) return valid;
    }
    if (preferSource.current === 'out' && lastOut.current.length) return lastOut.current.map(f => f.id).filter(id => fileRecordsRef.current.has(id));
    if (lastUploaded.current.length) return lastUploaded.current.map(f => f.id).filter(id => fileRecordsRef.current.has(id));
    return lastOut.current.map(f => f.id).filter(id => fileRecordsRef.current.has(id));
  };
  const effectiveSessionFiles = (): Attached[] => {
    const active = hydrateFiles(currentActiveIds());
    if (active.length) return active;
    if (preferSource.current === 'out' && lastOut.current.length) return lastOut.current;
    if (lastUploaded.current.length) return lastUploaded.current;
    return lastOut.current;
  };
  const syncLegacyRefsFromIds = (ids: string[]) => {
    const hydrated = hydrateFiles(ids);
    if (!hydrated.length) return;
    const allUpload = ids.every(id => fileRecordsRef.current.get(id)?.origin === 'upload');
    if (allUpload) {
      lastUploaded.current = hydrated;
      preferSource.current = 'upload';
    } else {
      lastOut.current = hydrated;
      preferSource.current = 'out';
    }
  };
  const pushTimelineEntry = (entry: Omit<TimelineSnapshotMeta, 'id' | 'createdAt'>) => {
    const step: TimelineSnapshotMeta = { ...entry, id: uid(), createdAt: Date.now() };
    // Keep all fileRecords immutable; advance timeline branch from cursor so Undo/Redo stays linear.
    const next = timelineRef.current.slice(0, Math.max(0, cursorRef.current + 1));
    next.push(step);
    timelineRef.current = next;
    cursorRef.current = next.length - 1;
  };
  const registerUploadBatch = (uploads: Attached[], msgId?: string): string[] => {
    if (!uploads.length) return [];
    const batchId = uid();
    const now = Date.now();
    const ids: string[] = [];
    for (const a of uploads) {
      if (!fileRecordsRef.current.has(a.id)) {
        fileRecordsRef.current.set(a.id, {
          id: a.id,
          file: a.file,
          name: a.file.name,
          type: a.file.type,
          size: a.file.size,
          pages: a.pages,
          origin: 'upload',
          parentIds: [],
          msgId,
          batchId,
          createdAt: now,
        });
      }
      ids.push(a.id);
    }
    originalBatchIdsRef.current = [...new Set([...originalBatchIdsRef.current, ...ids])];
    const label = uploads.length === 1 ? `Uploaded ${uploads[0].file.name}` : `Uploaded ${uploads.length} files`;
    pushTimelineEntry({ fileIds: ids, label, kind: 'upload' });
    lastUploaded.current = uploads;
    preferSource.current = 'upload';
    return ids;
  };
  const registerOutputBatch = (outputs: Attached[], parentIds: string[], operation: string, msgId: string, tool?: ToolPlan['tool']): string[] => {
    if (!outputs.length) return [];
    const batchId = uid();
    const now = Date.now();
    const ids: string[] = [];
    for (const a of outputs) {
      fileRecordsRef.current.set(a.id, {
        id: a.id,
        file: a.file,
        name: a.file.name,
        type: a.file.type,
        size: a.file.size,
        pages: a.pages,
        origin: 'output',
        parentIds: [...new Set(parentIds)],
        operation,
        msgId,
        batchId,
        createdAt: now,
      });
      ids.push(a.id);
    }
    pushTimelineEntry({ fileIds: ids, label: operation || 'Processed output', kind: 'operation', tool });
    lastOut.current = outputs;
    preferSource.current = 'out';
    return ids;
  };
  const toCatalogEntries = (): FileCatalogEntry[] => {
    return [...fileRecordsRef.current.values()]
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(-50)
      .map(r => ({
        id: r.id,
        name: r.name,
        type: r.type,
        size: r.size,
        pages: r.pages,
        origin: r.origin,
        parentIds: r.parentIds,
        operation: r.operation,
        createdAt: r.createdAt,
        batchId: r.batchId,
      }));
  };
  const buildAgentContext = (pendingMsg?: Extract<Msg, { role: 'plan' }>): AgentIntentContext => {
    const activeIds = currentActiveIds();
    const origIds = originalBatchIdsRef.current.filter(id => fileRecordsRef.current.has(id));
    const pendingFileIds = pendingMsg
      ? (pendingMsg.fileIds?.length ? pendingMsg.fileIds : pendingMsg.files?.map(f => f.id) || []).filter(id => fileRecordsRef.current.has(id))
      : [];
    return {
      catalog: toCatalogEntries(),
      activeFileIds: activeIds,
      originalFileIds: origIds,
      timeline: timelineRef.current.slice(-30),
      cursor: Math.min(cursorRef.current, timelineRef.current.length - 1),
      pendingPlan: pendingMsg?.plan || null,
      pendingFileIds,
    };
  };
  const fileNamesForIds = (ids: string[]) => ids.map(id => fileRecordsRef.current.get(id)?.name).filter((x): x is string => Boolean(x));
  const formatNames = (ids: string[]) => {
    const names = [...new Set(fileNamesForIds(ids))];
    if (!names.length) return 'your saved file';
    if (names.length === 1) return `"${names[0]}"`;
    if (names.length === 2) return `"${names[0]}" and "${names[1]}"`;
    return `${names.length} files`;
  };

  // attached PDFs that are password protected (checked once per file, on device)
  const [locked, setLocked] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let live = true;
    const seen = new Set<string>();
    const toCheck: Attached[] = [];
    const add = (list?: Attached[]) => {
      list?.forEach(f => {
        if (!seen.has(f.id)) {
          seen.add(f.id);
          if (!(f.id in locked)) toCheck.push(f);
        }
      });
    };
    add(draftFiles);
    add(lastUploaded.current);
    add(lastOut.current);
    fileRecordsRef.current.forEach(r => add([{ id: r.id, file: r.file, pages: r.pages }]));
    msgs.forEach(m => { if (m.role === 'plan' && m.state === 'ready') add(m.files); });
    toCheck.forEach(f => {
      isEncryptedPdf(f.file).then(v => { if (live) setLocked(prev => (f.id in prev ? prev : { ...prev, [f.id]: v })); });
    });
    return () => { live = false; };
  }, [draftFiles, msgs]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Protected PDFs the plan will use (Protect/Unlock have their own field). */
  const lockedFor = (plan: ToolPlan, targetFiles?: Attached[], fileIds?: string[]) => {
    const list = targetFiles ?? (fileIds?.length ? hydrateFiles(fileIds) : effectiveSessionFiles());
    return plan.tool === 'protect_pdf' || plan.tool === 'unlock_pdf' ? [] : list.filter(f => locked[f.id] && getTool(plan.tool)?.accepts(f.file));
  };
  const chat = useRef<ChatState>(createChatState()); // structured conversation state
  const sending = useRef(false);
  const [hint, setHint] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const urls = useRef<string[]>([]);

  const persistSnapshot = (nextMsgs: Msg[], nextDrafts: Attached[]) => {
    if (!nextMsgs.length && !nextDrafts.length && !fileRecordsRef.current.size && !lastUploaded.current.length && !lastOut.current.length) {
      void clearToolsChat().then(() => broadcastChatUpdated());
      return;
    }
    const fileRecordsObj: Record<string, StoredFileRecord> = {};
    fileRecordsRef.current.forEach((v, k) => { fileRecordsObj[k] = v; });
    void saveToolsChat({
      msgs: nextMsgs.filter(m => m.role !== 'progress'),
      draftFiles: nextDrafts,
      lastUploaded: lastUploaded.current,
      lastOut: lastOut.current,
      preferSource: preferSource.current,
      fileRecords: fileRecordsObj,
      timeline: timelineRef.current,
      cursor: cursorRef.current,
      originalBatchIds: originalBatchIdsRef.current,
      chat: chat.current,
    }).then(() => broadcastChatUpdated());
  };

  useEffect(() => () => urls.current.forEach(u => URL.revokeObjectURL(u)), []);
  // ---- keep the chat after a reload (on device, IndexedDB, stays until Clear chat) ----
  const restored = useRef(false);
  const [confirmClear, setConfirmClear] = useState(false);
  useEffect(() => {
    loadToolsChat().then(snap => {
      if (snap && (snap.msgs?.length || snap.fileRecords || snap.lastUploaded?.length || snap.files?.length || snap.draftFiles?.length)) {
        const restoredUploaded = ((snap.lastUploaded ?? snap.files) || []) as Attached[];
        const restoredOut = (snap.lastOut || []) as Attached[];
        const restoredDraft = (snap.draftFiles || []) as Attached[];
        const restoredPrefer: 'upload' | 'out' = snap.preferSource ?? (restoredOut.length ? 'out' : 'upload');
        lastUploaded.current = restoredUploaded;
        lastOut.current = restoredOut;
        preferSource.current = restoredPrefer;

        // Restore or migrate the immutable file vault
        const map = new Map<string, StoredFileRecord>();
        if (snap.fileRecords && typeof snap.fileRecords === 'object') {
          Object.entries(snap.fileRecords).forEach(([k, rec]) => {
            if (rec?.file) map.set(k, { ...rec, id: rec.id || k });
          });
        } else {
          // Legacy snapshot migration: keep every old upload & output intact in the vault
          const now = snap.savedAt || Date.now();
          const upIds: string[] = [];
          if (restoredUploaded.length) {
            const batchId = uid();
            for (const f of restoredUploaded) {
              if (!f?.file) continue;
              const id = f.id || uid();
              map.set(id, { id, file: f.file, name: f.file.name, type: f.file.type, size: f.file.size, pages: f.pages, origin: 'upload', parentIds: [], batchId, createdAt: now - 1000 });
              upIds.push(id);
            }
          }
          const outIds: string[] = [];
          if (restoredOut.length) {
            const batchId = uid();
            for (const f of restoredOut) {
              if (!f?.file) continue;
              const id = f.id || uid();
              map.set(id, { id, file: f.file, name: f.file.name, type: f.file.type, size: f.file.size, pages: f.pages, origin: 'output', parentIds: upIds, batchId, createdAt: now });
              outIds.push(id);
            }
          }
          originalBatchIdsRef.current = upIds;
          const t: TimelineSnapshotMeta[] = [];
          if (upIds.length) t.push({ id: uid(), fileIds: upIds, label: upIds.length === 1 ? `Uploaded ${map.get(upIds[0])!.name}` : `Uploaded ${upIds.length} files`, kind: 'upload', createdAt: now - 1000 });
          if (outIds.length) t.push({ id: uid(), fileIds: outIds, label: 'Previous output', kind: 'operation', createdAt: now });
          timelineRef.current = t;
          cursorRef.current = t.length ? (restoredPrefer === 'upload' && upIds.length ? 0 : t.length - 1) : -1;
        }
        fileRecordsRef.current = map;
        if (Array.isArray(snap.timeline)) timelineRef.current = snap.timeline as TimelineSnapshotMeta[];
        if (typeof snap.cursor === 'number') cursorRef.current = Math.max(-1, Math.min(snap.cursor, timelineRef.current.length - 1));
        if (Array.isArray(snap.originalBatchIds)) originalBatchIdsRef.current = snap.originalBatchIds;

        // Also ensure any File embedded on old plan cards is registered in the vault
        const fallbackIds = (restoredPrefer === 'out' && restoredOut.length ? restoredOut : (restoredUploaded.length ? restoredUploaded : restoredOut))
          .map(f => f.id).filter(id => fileRecordsRef.current.has(id));
        const mk = (b: Blob) => { const u = URL.createObjectURL(b); urls.current.push(u); return u; };
        const back = ((snap.msgs || []) as Msg[])
          .filter(m => m.role !== 'progress')
          .map(m => {
            if (m.role === 'plan') {
              const nextState = m.state === 'running' ? ('ready' as const) : m.state;
              if (m.files?.length) {
                for (const f of m.files) {
                  if (f?.file && !fileRecordsRef.current.has(f.id)) {
                    fileRecordsRef.current.set(f.id, {
                      id: f.id, file: f.file, name: f.file.name, type: f.file.type, size: f.file.size, pages: f.pages,
                      origin: 'upload', parentIds: [], createdAt: snap.savedAt || Date.now(),
                    });
                  }
                }
              }
              const ids = (m.fileIds?.length ? m.fileIds : m.files?.map(f => f.id) || (nextState === 'ready' ? fallbackIds : []))
                .filter(id => fileRecordsRef.current.has(id));
              const nextFiles = ids.length ? hydrateFiles(ids) : m.files;
              return { ...m, state: nextState, fileIds: ids.length ? ids : m.fileIds, files: nextFiles };
            }
            if (m.role === 'images') return { ...m, pages: m.pages.map(pg => ({ ...pg, url: mk(pg.blob) })) };
            if (m.role === 'converted_images') return { ...m, items: m.items.map(it => ({ ...it, url: mk(it.blob) })) };
            if (m.role === 'file' && m.url) return { ...m, url: mk(m.blob) };
            return m;
          });
        setMsgs(back);
        setDraftFiles(restoredDraft);
        if (snap.chat) chat.current = { ...createChatState(), ...snap.chat };
      }
      restored.current = true;
    });
  }, []);
  useEffect(() => {
    if (!restored.current) return;
    const t = setTimeout(() => { persistSnapshot(msgs, draftFiles); }, 400);
    return () => clearTimeout(t);
  }, [msgs, draftFiles]); // eslint-disable-line react-hooks/exhaustive-deps
  const clearChat = () => {
    runAbortRef.current?.abort();
    setMsgs([]); setDraftFiles([]); setEditing(null); setPasswords({}); setShowPw({}); setLocked({}); setConfirmClear(false);
    lastUploaded.current = []; lastOut.current = []; preferSource.current = 'upload';
    fileRecordsRef.current = new Map(); timelineRef.current = []; cursorRef.current = -1; originalBatchIdsRef.current = [];
    chat.current = createChatState();
    urls.current.forEach(u => URL.revokeObjectURL(u)); urls.current = [];
    void clearToolsChat().then(() => broadcastChatUpdated());
  };
  useEffect(() => {
    if (text) return;
    const t = setInterval(() => setHint(h => (h + 1) % HINTS.length), 2500);
    return () => clearInterval(t);
  }, [text]);
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const raf = requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    });
    return () => cancelAnimationFrame(raf);
  }, [msgs, thinking, draftFiles.length]);

  const push = (m: Msg) => setMsgs(prev => [...prev, m]);
  const patch = (id: string, fn: (m: Msg) => Msg) => setMsgs(prev => prev.map(m => (m.id === id ? fn(m) : m)));

  const addFiles = async (list: File[]) => {
    if (!list.length) return;
    const next: Attached[] = list.map(file => ({ id: uid(), file }));
    setDraftFiles(prev => [...prev, ...next]);
    for (const a of next) {
      if (isPdfFile(a.file)) {
        const pages = await countPdfPages(a.file);
        setDraftFiles(prev => prev.map(x => (x.id === a.id ? { ...x, pages } : x)));
        const rec = fileRecordsRef.current.get(a.id);
        if (rec) fileRecordsRef.current.set(a.id, { ...rec, pages });
        lastUploaded.current = lastUploaded.current.map(x => (x.id === a.id ? { ...x, pages } : x));
        setMsgs(prev => prev.map(m => (m.role === 'plan' && m.files?.some(x => x.id === a.id)
          ? { ...m, files: m.files.map(x => (x.id === a.id ? { ...x, pages } : x)) }
          : m)));
      }
    }
  };

  const infos = (list: Attached[] = effectiveSessionFiles()): FileInfo[] => list.map(f => ({ id: f.id, name: f.file.name, type: f.file.type, size: f.file.size, pages: f.pages }));

  const handle = (result: IntentResult, boundFiles?: Attached[], boundFileIds?: string[]) => {
    if (result.kind === 'reply') {
      const guarded = guardNoFalseReupload(result.message, toCatalogEntries(), chat.current.plan?.tool);
      push({ id: uid(), role: 'bot', text: guarded || result.message, offerButtons: result.offerButtons });
      return;
    }
    if (result.note) push({ id: uid(), role: 'bot', text: result.note });
    setEditing(null);
    const ids = boundFileIds?.length ? boundFileIds : (boundFiles?.map(f => f.id) || []);
    const files = ids.length ? hydrateFiles(ids) : boundFiles;
    // only the newest card stays actionable, older unstarted ones are replaced
    setMsgs(prev => [...prev.map(m => (m.role === 'plan' && m.state === 'ready' ? { ...m, state: 'cancelled' as const } : m)), { id: uid(), role: 'plan', plan: result.plan, state: 'ready', files: files?.length ? files : boundFiles, fileIds: ids.length ? ids : undefined }]);
  };

  const send = async (raw?: string) => {
    const message = (raw ?? text).trim();
    // "cancel" / "ruko" while a conversion runs stops it (same as the Cancel button)
    if (busy && message && readCommand(message) === 'cancel') {
      push({ id: uid(), role: 'user', text: message, files: [] });
      setText('');
      cancelRun();
      return;
    }
    if (thinking || busy || sending.current) return;
    if (!message && !draftFiles.length) { inputRef.current?.click(); return; }
    if (message.toLowerCase().replace(/\s+/g, '') === 'ai-test') {
      push({ id: uid(), role: 'user', text: message, files: [] });
      setText('');
      push({ id: uid(), role: 'bot', text: '🔒 Only admin can run ai-test.' });
      return;
    }
    if (message.toLowerCase().replace(/\s+/g, '') === 'ilovepdf-test') {
      push({ id: uid(), role: 'user', text: message, files: [] });
      setText('');
      push({ id: uid(), role: 'bot', text: '🔒 Only admin can run ilovepdf-test.' });
      return;
    }
    if (message.toLowerCase().replace(/\s+/g, '') === 'ai-stats') {
      push({ id: uid(), role: 'user', text: message, files: [] });
      setText('');
      push({ id: uid(), role: 'bot', text: formatStats(await fetchServerStats()) });
      return;
    }
    // Independent /ilovepdf command powered by iLoveAPI (completely separate from local browser tools).
    const ilove = parseIloveSlashCommand(message);
    if (ilove.isIlove) {
      const draftSnapshot = draftFiles;
      const userMsgId = uid();
      if (draftSnapshot.length) {
        setDraftFiles([]);
        registerUploadBatch(draftSnapshot, userMsgId);
      }
      const activeIdsNow = draftSnapshot.length ? draftSnapshot.map(f => f.id) : currentActiveIds();
      push({
        id: userMsgId,
        role: 'user',
        text: message,
        files: draftSnapshot.length ? draftSnapshot.map(f => f.file.name) : [],
        fileIds: draftSnapshot.length ? draftSnapshot.map(f => f.id) : undefined,
      });
      setText('');
      if (!ilove.prompt) {
        push({
          id: uid(),
          role: 'bot',
          text: 'Add a command after /ilovepdf — e.g. "compress pdf", "summarize hindi", "translate english", "pdf to markdown", "remove bg", "repair image", "upscale 4x", "html to pdf https://example.com", or "sign name@gmail.com name Rahul".',
        });
        return;
      }
      const abortCtrl = new AbortController();
      runAbortRef.current = abortCtrl;
      const progId = uid();
      setBusy(true);
      sending.current = true;
      push({ id: progId, role: 'progress', text: 'Reading command', done: 0, total: 0 });
      try {
        const catalog = toCatalogEntries().map(c => ({
          id: c.id,
          name: c.name,
          type: c.type,
          size: c.size,
          origin: c.origin,
        }));
        const planned = await planIloveCommand(ilove.prompt, catalog, activeIdsNow, abortCtrl.signal);
        if (planned.ok === false) {
          setMsgs(prev => prev.filter(m => m.id !== progId));
          push({ id: uid(), role: 'bot', text: planned.error });
          return;
        }
        const plan = planned.plan;
        const selectedIds = plan.fileIds.filter(id => fileRecordsRef.current.has(id));
        if (!draftSnapshot.length && selectedIds.length) {
          const names = fileNamesForIds(selectedIds);
          patch(userMsgId, m => (m.role === 'user' ? { ...m, fileIds: selectedIds, files: names } : m));
        }
        const selectedFiles = hydrateFiles(selectedIds).map(f => f.file);
        patch(progId, m => (m.role === 'progress' ? { ...m, text: `Running ${plan.label}`, done: 0, total: 0 } : m));
        const executed = await runIloveCommand(plan, selectedFiles, abortCtrl.signal);
        setMsgs(prev => prev.filter(m => m.id !== progId));
        if (executed.ok === false) {
          push({ id: uid(), role: 'bot', text: executed.error });
          return;
        }
        const out = executed.result;
        const outMsgId = uid();
        const opLabel = `${out.label} (iLoveAPI)`;
        const pdfItems = out.outputs.filter(f => f.mime === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
        const imgItems = out.outputs.filter(f => f.mime.startsWith('image/'));
        const otherItems = out.outputs.filter(f => !pdfItems.includes(f) && !imgItems.includes(f));
        const producedForVault: Attached[] = [];

        if (pdfItems.length) {
          for (const item of pdfItems) {
            const pdfFile = new File([item.blob], item.name, { type: 'application/pdf' });
            const pages = await countPdfPages(pdfFile).catch(() => 1);
            producedForVault.push({ id: uid(), file: pdfFile, pages });
            push({ id: uid(), role: 'pdf', blob: item.blob, name: item.name, pages });
          }
        }
        if (imgItems.length) {
          const pages: RenderedPage[] = imgItems.map((item, idx) => {
            const url = URL.createObjectURL(item.blob);
            urls.current.push(url);
            producedForVault.push({ id: uid(), file: new File([item.blob], item.name, { type: item.mime }) });
            return { index: idx + 1, url, blob: item.blob };
          });
          const firstName = imgItems[0].name;
          const ext = (firstName.split('.').pop() || 'png').toLowerCase();
          const base = imgItems.length === 1 ? baseName(firstName) : baseName(out.downloadName);
          push({ id: outMsgId, role: 'images', pages, ext, base });
        }
        if (otherItems.length) {
          for (const item of otherItems) {
            producedForVault.push({ id: uid(), file: new File([item.blob], item.name, { type: item.mime }) });
            push({ id: uid(), role: 'file', blob: item.blob, name: item.name, meta: fmtSize(item.size || item.blob.size) });
          }
        }
        if (out.isZip && out.zipBlob) {
          push({
            id: uid(),
            role: 'file',
            blob: out.zipBlob,
            name: out.downloadName,
            meta: out.outputs.length
              ? `ZIP archive · ${out.outputs.length} files · ${fmtSize(out.zipBlob.size)}`
              : `ZIP archive · ${fmtSize(out.zipBlob.size)}`,
          });
          if (!producedForVault.length) {
            producedForVault.push({ id: uid(), file: new File([out.zipBlob], out.downloadName, { type: 'application/zip' }) });
          }
        } else if (out.message) {
          push({ id: uid(), role: 'bot', text: out.message });
        } else if (!out.outputs.length) {
          push({ id: uid(), role: 'bot', text: `${out.label} finished, but no output file was returned.` });
        }
        if (producedForVault.length) {
          registerOutputBatch(producedForVault, selectedIds, opLabel, outMsgId);
        }
        showToast(`${out.label} done`);
      } catch (e: any) {
        setMsgs(prev => prev.filter(m => m.id !== progId));
        push({
          id: uid(),
          role: 'bot',
          text: e?.name === 'AbortError' ? 'Cancelled.' : (e?.message || 'Could not complete /ilovepdf request.'),
        });
      } finally {
        runAbortRef.current = null;
        sending.current = false;
        setBusy(false);
      }
      return;
    }
    // "start" / "ha karo start" / "cancel" / "change karo" act on the card that is waiting
    const cmd = readCommand(message);
    const pending = [...msgs].reverse().find(m => m.role === 'plan' && m.state === 'ready') as Extract<Msg, { role: 'plan' }> | undefined;
    if (cmd && pending) {
      push({ id: uid(), role: 'user', text: message, files: [] });
      setText('');
      if (cmd === 'confirm') { run(pending.id, pending.plan, pending.files, pending.fileIds); return; }
      if (cmd === 'cancel') {
        patch(pending.id, m => (m.role === 'plan' ? { ...m, state: 'cancelled' } : m));
        setEditing(null);
        push({ id: uid(), role: 'bot', text: 'Cancelled. What next?' });
        return;
      }
      setEditing(pending.id);
      push({ id: uid(), role: 'bot', text: 'Change the settings, then tap Start.' });
      return;
    }
    if (cmd === 'cancel' && !pending) {
      push({ id: uid(), role: 'user', text: message, files: [] });
      setText('');
      push({ id: uid(), role: 'bot', text: 'Nothing is running. Tell me what to convert.' });
      return;
    }
    // Stamp user message with newly attached drafts immediately, or resolve target fileIds BEFORE stamping for follow-ups.
    const draftSnapshot = draftFiles;
    const userMsgId = uid();
    if (draftSnapshot.length) {
      setDraftFiles([]);
      registerUploadBatch(draftSnapshot, userMsgId);
    }
    const activeIdsBefore = currentActiveIds();
    const initialUserFiles = draftSnapshot.length ? draftSnapshot.map(f => f.file.name) : [];
    const initialUserFileIds = draftSnapshot.length ? draftSnapshot.map(f => f.id) : undefined;
    push({ id: userMsgId, role: 'user', text: message || 'Convert', files: initialUserFiles, fileIds: initialUserFileIds });
    setText('');
    setThinking(true);
    sending.current = true;
    const said = message || 'Convert this';
    const stampUserFiles = (ids: string[]) => {
      if (!ids.length || draftSnapshot.length) return;
      const names = fileNamesForIds(ids);
      patch(userMsgId, m => (m.role === 'user' ? { ...m, fileIds: ids, files: names } : m));
    };

    try {
      const current = draftSnapshot.length ? draftSnapshot : hydrateFiles(activeIdsBefore);
      // several jobs in one message ("rotate page 1 and add page numbers") -> one card, run one after another
      const parts = message ? splitSteps(message) : [];
      if (parts.length > 1 && !/\b(original|upload|uploaded|undo|redo|previous|pichli|pichla|ye nahi|don'?t do that|actually|instead|galat)\b/i.test(message)) {
        const steps: ToolPlan[] = [];
        let stepInfos = infos(current);
        for (const part of parts) {
          const r = resolveLocal(part, stepInfos, chat.current).result;
          if (r.kind !== 'plan') { steps.length = 0; break; }
          steps.push(r.plan);
          const base = (stepInfos[0]?.name || 'file').replace(/\.[^.]+$/, '');
          stepInfos = r.plan.tool === 'pdf_to_image'
            ? [{ name: `${base}-page-1.jpg`, type: 'image/jpeg', size: 1 } as any]
            : [{ name: `${base}.pdf`, type: 'application/pdf', size: 1, pages: stepInfos[0]?.pages } as any];
        }
        const key = (pl: ToolPlan) => `${pl.tool}:${(pl.args as any)?.action ?? ''}`;
        if (steps.length > 1 && new Set(steps.map(key)).size === steps.length) {
          const fixed = steps.map((pl, i) => (i > 0 && 'fileIndex' in (pl.args as any) ? ({ ...pl, args: { ...(pl.args as any), fileIndex: 0 } } as ToolPlan) : pl));
          const stepIds = current.map(f => f.id);
          stampUserFiles(stepIds);
          const isChained = !draftSnapshot.length && stepIds.some(id => fileRecordsRef.current.get(id)?.origin === 'output');
          chat.current = commitTurn(chat.current, said, { kind: 'plan', plan: fixed[fixed.length - 1], source: 'rules' } as IntentResult, 'RESOLVED' as any, 'local');
          if (isChained) push({ id: uid(), role: 'bot', text: 'Using the file you just made.' });
          setEditing(null);
          setMsgs(prev => [...prev.map(m => (m.role === 'plan' && m.state === 'ready' ? { ...m, state: 'cancelled' as const } : m)), { id: uid(), role: 'plan', plan: fixed[0], steps: fixed, state: 'ready', files: current, fileIds: stepIds }]);
          return;
        }
      }

      const agentCtx = buildAgentContext(pending);
      let u = await understandAgent(said, agentCtx, chat.current);
      let d: AgentDecision = u.decision;

      // Active files incompatible, user did NOT explicitly specify a file -> try most recent compatible vault batch locally
      if (
        d.kind === 'reply' &&
        RE_WRONG_FILE_REASON.test(u.reason) &&
        !draftSnapshot.length &&
        !/\b(original|upload|uploaded|previous|pichli|pichla|latest|edited)\b/i.test(said)
      ) {
        const candidates = [
          ...(lastOut.current.length ? [lastOut.current.map(f => f.id)] : []),
          ...(lastUploaded.current.length ? [lastUploaded.current.map(f => f.id)] : []),
        ].filter(ids => ids.length && ids.join(',') !== activeIdsBefore.join(','));
        for (const candIds of candidates) {
          const candFiles = hydrateFiles(candIds);
          if (!candFiles.length) continue;
          const tryLocal = resolveLocal(said, infos(candFiles), { ...chat.current, plan: null });
          if (tryLocal.status === 'RESOLVED' && tryLocal.result.kind === 'plan') {
            u = { decision: { kind: 'plan', plan: tryLocal.result.plan, fileIds: candIds, source: 'rules', note: tryLocal.result.note }, status: 'RESOLVED', handledBy: 'LOCAL ENGINE', reason: tryLocal.reason };
            d = u.decision;
            break;
          }
        }
      }

      if (isToolsDebug()) console.debug('[tools-agent]', u.handledBy, u.status, u.reason, d);

      if (d.kind === 'select_files') {
        const targetIds = d.fileIds.filter(id => fileRecordsRef.current.has(id));
        if (!targetIds.length) {
          const guarded = guardNoFalseReupload('Please upload your file again.', toCatalogEntries());
          push({ id: uid(), role: 'bot', text: guarded || 'Which saved file should I use?' });
          return;
        }
        stampUserFiles(targetIds);
        syncLegacyRefsFromIds(targetIds);
        pushTimelineEntry({ fileIds: targetIds, label: `Switched to ${formatNames(targetIds)}`, kind: 'switch' });
        const targetFiles = hydrateFiles(targetIds);
        if (d.rebindPending && pending) {
          const rechecked = checkPlan(pending.plan, infos(targetFiles));
          if (rechecked.kind === 'plan') {
            chat.current = setPlan(chat.current, rechecked.plan);
            setEditing(null);
            push({ id: uid(), role: 'bot', text: d.note });
            setMsgs(prev => [
              ...prev.map(m => (m.role === 'plan' && m.state === 'ready' ? { ...m, state: 'cancelled' as const } : m)),
              { id: uid(), role: 'plan', plan: rechecked.plan, steps: pending.steps, state: 'ready', files: targetFiles, fileIds: targetIds },
            ]);
          } else {
            patch(pending.id, m => (m.role === 'plan' ? { ...m, state: 'cancelled' } : m));
            push({ id: uid(), role: 'bot', text: `${d.note} ${rechecked.message}` });
          }
        } else {
          push({ id: uid(), role: 'bot', text: d.note });
        }
        return;
      }

      if (d.kind === 'undo') {
        const stepsBack = Math.max(1, d.steps ?? 1);
        const nextCursor = Math.max(0, cursorRef.current - stepsBack);
        if (nextCursor === cursorRef.current || !timelineRef.current[nextCursor]) {
          push({ id: uid(), role: 'bot', text: 'You are already at the first step. Nothing earlier to undo.' });
          return;
        }
        cursorRef.current = nextCursor;
        const snap = timelineRef.current[nextCursor];
        const validIds = snap.fileIds.filter(id => fileRecordsRef.current.has(id));
        stampUserFiles(validIds);
        syncLegacyRefsFromIds(validIds);
        setEditing(null);
        if (pending) patch(pending.id, m => (m.role === 'plan' ? { ...m, state: 'cancelled' } : m));
        push({ id: uid(), role: 'bot', text: d.note || `Went back to ${formatNames(validIds)}.` });
        return;
      }

      if (d.kind === 'redo') {
        const stepsFwd = Math.max(1, d.steps ?? 1);
        const nextCursor = Math.min(timelineRef.current.length - 1, cursorRef.current + stepsFwd);
        if (nextCursor === cursorRef.current || !timelineRef.current[nextCursor]) {
          push({ id: uid(), role: 'bot', text: 'Nothing to redo. You are on the latest step.' });
          return;
        }
        cursorRef.current = nextCursor;
        const snap = timelineRef.current[nextCursor];
        const validIds = snap.fileIds.filter(id => fileRecordsRef.current.has(id));
        stampUserFiles(validIds);
        syncLegacyRefsFromIds(validIds);
        setEditing(null);
        if (pending) patch(pending.id, m => (m.role === 'plan' ? { ...m, state: 'cancelled' } : m));
        push({ id: uid(), role: 'bot', text: d.note || `Moved forward to ${formatNames(validIds)}.` });
        return;
      }

      if (d.kind === 'reject') {
        setEditing(null);
        if (d.cancelPending && pending) {
          patch(pending.id, m => (m.role === 'plan' ? { ...m, state: 'cancelled' } : m));
        }
        if (d.plan) {
          const targetIds = (d.fileIds?.length ? d.fileIds : activeIdsBefore).filter(id => fileRecordsRef.current.has(id));
          stampUserFiles(targetIds);
          if (targetIds.length) {
            syncLegacyRefsFromIds(targetIds);
          }
          const planResult: IntentResult = { kind: 'plan', plan: d.plan, source: d.source, note: d.note };
          chat.current = commitTurn(chat.current, said, planResult, u.status === 'GEMINI' ? 'UNRESOLVED' : u.status, u.handledBy === 'GEMINI' ? 'gemini' : 'local');
          handle(planResult, hydrateFiles(targetIds), targetIds);
          return;
        }
        if (d.rollback && cursorRef.current > 0) {
          cursorRef.current -= 1;
          const snap = timelineRef.current[cursorRef.current];
          const validIds = snap.fileIds.filter(id => fileRecordsRef.current.has(id));
          stampUserFiles(validIds);
          syncLegacyRefsFromIds(validIds);
        }
        push({ id: uid(), role: 'bot', text: d.note });
        return;
      }

      if (d.kind === 'plan') {
        const targetIds = (d.fileIds?.length ? d.fileIds : activeIdsBefore).filter(id => fileRecordsRef.current.has(id));
        const targetFiles = hydrateFiles(targetIds);
        stampUserFiles(targetIds);
        const switchedFiles = targetIds.join(',') !== activeIdsBefore.join(',');
        if (switchedFiles && targetIds.length) {
          syncLegacyRefsFromIds(targetIds);
          pushTimelineEntry({ fileIds: targetIds, label: `Selected ${formatNames(targetIds)}`, kind: 'switch' });
        }
        const isChainedOutput = !draftSnapshot.length && !switchedFiles && targetIds.length > 0 && targetIds.every(id => fileRecordsRef.current.get(id)?.origin === 'output');
        let note = d.note;
        if (!note && isChainedOutput && targetFiles.length) {
          const n = targetFiles.length;
          const what = isPdfFile(targetFiles[0].file) ? (n > 1 ? `the ${n} PDFs` : 'the PDF') : n > 1 ? `the ${n} images` : 'the image';
          note = `Using ${what} you just made.`;
        }
        const planResult: IntentResult = { kind: 'plan', plan: d.plan, source: d.source, note };
        chat.current = commitTurn(chat.current, said, planResult, u.status === 'GEMINI' ? 'UNRESOLVED' : u.status, u.handledBy === 'GEMINI' ? 'gemini' : 'local');
        handle(planResult, targetFiles, targetIds);
        return;
      }

      // Reply
      const guarded = guardNoFalseReupload(d.message, toCatalogEntries(), chat.current.plan?.tool);
      const replyResult: IntentResult = { kind: 'reply', message: guarded || d.message, source: d.source, offerButtons: d.offerButtons };
      chat.current = commitTurn(chat.current, said, replyResult, u.status === 'GEMINI' ? 'UNRESOLVED' : u.status, u.handledBy === 'GEMINI' ? 'gemini' : 'local');
      handle(replyResult);
    } finally {
      sending.current = false;
      setThinking(false);
    }
  };

  const pickTool = (tool: ToolPlan['tool']) => {
    const def = getTool(tool);
    if (!def) return;
    let targetIds: string[];
    let targetFiles: Attached[];
    if (draftFiles.length) {
      targetFiles = draftFiles;
      targetIds = registerUploadBatch(draftFiles);
      setDraftFiles([]);
    } else {
      targetIds = currentActiveIds();
      targetFiles = hydrateFiles(targetIds);
      if (!targetFiles.length) targetFiles = effectiveSessionFiles();
    }
    const prev = chat.current.plan?.tool === tool ? chat.current.plan : null; // keep earlier choices
    const plan: ToolPlan = prev ?? ({ tool, args: defaultArgs(def) } as unknown as ToolPlan);
    const r = checkPlan(plan, infos(targetFiles));
    if (r.kind === 'plan') chat.current = setPlan(chat.current, r.plan);
    handle(r, targetFiles, targetIds);
  };

  const runAbortRef = useRef<AbortController | null>(null);
  const cancelRun = () => {
    runAbortRef.current?.abort();
  };

  const run = async (msgId: string, plan: ToolPlan, cardFilesArg?: Attached[], cardFileIdsArg?: string[]) => {
    const cardMsg = msgs.find(m => m.id === msgId) as Extract<Msg, { role: 'plan' }> | undefined;
    const boundIds = (cardFileIdsArg?.length ? cardFileIdsArg : cardMsg?.fileIds || []).filter(id => fileRecordsRef.current.has(id));
    const activeFiles = boundIds.length ? hydrateFiles(boundIds) : (cardFilesArg ?? cardMsg?.files ?? effectiveSessionFiles());
    const parentIds = boundIds.length ? boundIds : activeFiles.map(f => f.id);
    const checked = checkPlan(plan, infos(activeFiles));
    if (checked.kind === 'reply') {
      const guarded = guardNoFalseReupload(checked.message, toCatalogEntries(), plan.tool);
      push({ id: uid(), role: 'bot', text: guarded || checked.message });
      return;
    }
    plan = checked.plan;
    chat.current = setPlan(chat.current, plan);
    if (plan.tool === 'edit_pdf' && plan.args.action === 'editor') {
      // full editor (text, sign, watermark...) lives on the Edit PDF page; hand the PDF over in memory
      const f = activeFiles[plan.args.fileIndex]?.file;
      if (f) { setPendingEditFile(f); navigate('/tools/pdf/edit-pdf'); }
      return;
    }
    if (plan.tool === 'edit_image' && (plan.args as any).action === 'editor') {
      // hand work (crop, draw, face blur) happens on the Edit Image page; hand the photo + edits over (IndexedDB when called from popup)
      const a = plan.args as unknown as EditImageArgs;
      const f = activeFiles[Number(a.fileIndex) || 0]?.file;
      const lastText = chat.current.instructions?.[chat.current.instructions.length - 1] || '';
      if (f) openEditImagePage({ file: f, args: a, tab: tabForArgs(a, lastText) });
      return;
    }
    setEditing(null);
    setBusy(true);
    const abortCtrl = new AbortController();
    runAbortRef.current = abortCtrl;
    patch(msgId, m => (m.role === 'plan' ? { ...m, plan, state: 'running' } : m));
    const progId = uid();
    try {
      const stepsOf = cardMsg?.steps;
      const list: ToolPlan[] = stepsOf && stepsOf.length > 1 ? [plan, ...stepsOf.slice(1)] : [plan];
      for (const st of list) if (!getToolHandler(st.tool)) throw new Error('This tool is coming soon.');
      let shown = false;
      let runFiles = activeFiles.map(f => f.file);
      if (plan.tool !== 'protect_pdf' && plan.tool !== 'unlock_pdf' && activeFiles.some(f => locked[f.id])) {
        const pw = passwords[msgId] || '';
        if (!pw.trim()) throw new Error('This PDF is password protected. Enter the password above.');
        shown = true;
        push({ id: progId, role: 'progress', text: 'Unlocking', done: 0, total: 0 });
        runFiles = await unlockProtectedPdfs(activeFiles.map(f => ({ file: f.file, locked: !!locked[f.id] })), pw, abortCtrl.signal);
      }
      let out: ToolOutput | undefined;
      for (let i = 0; i < list.length; i++) {
        const step = list[i];
        if (i > 0) {
          runFiles = outToFiles(out!);
          if (!runFiles.length) throw new Error(`Step ${i + 1} can't use the result of step ${i}. Send it as a new message.`);
        }
        const tag = list.length > 1 ? `Step ${i + 1}/${list.length}: ` : '';
        out = await getToolHandler(step.tool)!(step, {
          files: runFiles,
          signal: abortCtrl.signal,
          password: passwords[msgId],
          onProgress: (label, done, total) => {
            if (!shown) { shown = true; push({ id: progId, role: 'progress', text: tag + label, done, total }); }
            else patch(progId, m => (m.role === 'progress' ? { ...m, text: tag + label, done, total } : m));
          },
        });
      }
      if (!out) throw new Error('Nothing to do.');
      if (passwords[msgId]) {
        setPasswords(prev => { const next = { ...prev }; delete next[msgId]; return next; });
      }
      setMsgs(prev => prev.filter(m => m.id !== progId));
      const opLabel = list.map(st => describePlan(st).join(' · ')).join(' → ');
      const outMsgId = uid();
      if (out.kind === 'file') {
        lastOut.current = [];
        preferSource.current = 'upload';
        push({ id: outMsgId, role: 'file', blob: out.blob, name: out.name, meta: `${out.pages} page${out.pages > 1 ? 's' : ''} · ${fmtSize(out.blob.size)}` });
      } else if (out.kind === 'pdfs') {
        const produced = out.parts.map(p => ({ id: uid(), file: new File([p.blob], p.name, { type: 'application/pdf' }), pages: p.pages }));
        registerOutputBatch(produced, parentIds, opLabel, outMsgId, plan.tool);
        out.parts.forEach(p => push({ id: uid(), role: 'pdf', blob: p.blob, name: p.name, pages: p.pages }));
      } else if (out.kind === 'images') {
        const mime = out.ext === 'png' ? 'image/png' : 'image/jpeg';
        const produced = out.pages.map(p => ({ id: uid(), file: new File([p.blob], `${out.base}-page-${p.index}.${out.ext}`, { type: mime }) }));
        registerOutputBatch(produced, parentIds, opLabel, outMsgId, plan.tool);
        out.pages.forEach(p => urls.current.push(p.url));
        push({ id: outMsgId, role: 'images', pages: out.pages, ext: out.ext, base: out.base });
      } else if (out.kind === 'pdf') {
        const produced = [{ id: uid(), file: new File([out.blob], out.name, { type: 'application/pdf' }), pages: out.pages }];
        registerOutputBatch(produced, parentIds, opLabel, outMsgId, plan.tool);
        push({ id: outMsgId, role: 'pdf', blob: out.blob, name: out.name, pages: out.pages, sizeBefore: out.sizeBefore, sizeAfter: out.sizeAfter });
      } else if (out.kind === 'zip') {
        push({ id: outMsgId, role: 'file', blob: out.blob, name: out.name, meta: `${out.count} files · ${fmtSize(out.blob.size)}` });
      } else if (out.kind === 'text') {
        const blob = new Blob([out.text], { type: 'text/plain;charset=utf-8' });
        push({ id: outMsgId, role: 'file', blob, name: out.name, meta: fmtSize(blob.size) });
      } else if (out.kind === 'image') {
        urls.current.push(out.url);
        const produced = [{ id: uid(), file: new File([out.blob], out.name, { type: out.blob.type || 'image/png' }) }];
        registerOutputBatch(produced, parentIds, opLabel, outMsgId, plan.tool);
        push({ id: outMsgId, role: 'file', blob: out.blob, name: out.name, meta: fmtSize(out.blob.size), url: out.url });
      } else if (out.kind === 'converted_images') {
        out.items.forEach(it => urls.current.push(it.url));
        const produced = out.items.map(it => ({ id: uid(), file: new File([it.blob], it.name, { type: it.mime || it.blob.type || 'image/png' }) }));
        registerOutputBatch(produced, parentIds, opLabel, outMsgId, plan.tool);
        push({ id: outMsgId, role: 'converted_images', items: out.items, format: out.format, ext: out.ext });
      } else {
        push({ id: uid(), role: 'bot', text: 'Could not display the result.' });
        patch(msgId, m => (m.role === 'plan' ? { ...m, state: 'ready' } : m));
        return;
      }
      if (out.warning) push({ id: uid(), role: 'bot', text: out.warning });
      showToast(out.toast);
      patch(msgId, m => (m.role === 'plan' ? { ...m, state: 'done' } : m));
    } catch (e: any) {
      setMsgs(prev => prev.filter(m => m.id !== progId));
      patch(msgId, m => (m.role === 'plan' ? { ...m, state: 'ready' } : m));
      const msg = e?.name === 'AbortError'
        ? 'Cancelled.'
        : e?.name === 'PasswordException'
          ? 'Wrong password. Please try again.'
          : (e?.message || 'Something went wrong. Please try again.');
      push({ id: uid(), role: 'bot', text: msg });
    } finally {
      runAbortRef.current = null;
      setBusy(false);
    }
  };

  const downloadAll = async (pages: RenderedPage[], base: string, ext: string) => {
    for (const p of pages) {
      downloadBlob(p.blob, `${base}-page-${p.index}.${ext}`);
      await new Promise(r => setTimeout(r, 350));
    }
  };
  const downloadConvertedZip = async (items: { blob: Blob; name: string }[], ext: string) => {
    try {
      const { buildConvertedZip } = await import('../utils/tools/imageConverter');
      const zip = await buildConvertedZip(items, `converted-${ext}.zip`);
      downloadBlob(zip.blob, zip.name);
      showToast(`Downloaded ${zip.count} images as ZIP`);
    } catch {
      showToast('Could not create ZIP file.', 'error');
    }
  };

  const liveTools = listTools().filter(t => t.status !== 'coming_soon');
  const acceptAttr = Array.from(new Set(liveTools.map(t => t.accept).filter(Boolean) as string[])).join(',');
  const quickMatchFiles = draftFiles.length ? draftFiles : effectiveSessionFiles();
  const matchingQuickTools =
    liveTools.length > 5 && quickMatchFiles.length
      ? liveTools.filter(t => quickMatchFiles.some(f => t.accepts({ name: f.file.name, type: f.file.type, size: f.file.size, pages: f.pages })))
      : liveTools;
  const quickTools = matchingQuickTools.length ? matchingQuickTools : liveTools;

  const boxClass = drag ? 'border-primary bg-primary/5' : 'border-line bg-white';

  return (
    <div className={popup ? 'flex-1 min-h-0 flex flex-col w-full gap-1.5 overflow-hidden' : 'w-full space-y-2'}>
    <section
      className={`rounded-2xl border border-line ${boxClass} shadow-sm ${popup ? 'flex-1 min-h-0 flex flex-col overflow-hidden p-2.5 gap-2' : compact ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'} transition w-full`}
      onDragOver={e => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={e => { e.preventDefault(); setDrag(false); addFiles(Array.from(e.dataTransfer.files || [])); }}
      aria-label="AI tools chat"
    >
      {msgs.length > 0 && (
        <div className="shrink-0 flex justify-end -mt-0.5 mb-0.5">
          {confirmClear ? (
            <div role="alertdialog" aria-label="Clear chat" className="w-full rounded-xl border border-line bg-white p-2 shadow-sm flex items-center gap-2">
              <p className="flex-1 text-xs text-navy">Clear this chat?</p>
              <button type="button" className="btn-outline !py-1 !px-2.5 text-xs" onClick={() => setConfirmClear(false)}>Cancel</button>
              <button type="button" className="btn-primary !py-1 !px-2.5 text-xs" onClick={clearChat}>Yes</button>
            </div>
          ) : (
            <button type="button" className="text-[11px] font-semibold text-slate-500 hover:text-red-600 px-1.5 py-0.5" disabled={busy} onClick={() => setConfirmClear(true)}>Clear chat</button>
          )}
        </div>
      )}
      {(msgs.length > 0 || thinking) && (
        <div ref={listRef} className={popup ? 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden pr-0.5 space-y-2' : `no-scrollbar ${compact ? 'max-h-[15rem]' : 'max-h-[25rem]'} overflow-y-auto overflow-x-hidden space-y-2`}>
          {msgs.map(m => {
            if (m.role === 'user') {
              const uSlash = /^(\s*\/[^\s]+)([\s\S]*)$/.exec(m.text);
              return (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-md bg-navy text-white px-3 py-2 text-sm">
                    {m.files.length > 0 && <p className="text-[11px] opacity-80 break-all mb-0.5">📎 {m.files.join(', ')}</p>}
                    <p className="whitespace-pre-wrap break-words">
                      {uSlash ? (
                        <>
                          <span className="slash-glow-dark">{uSlash[1]}</span>
                          {uSlash[2]}
                        </>
                      ) : m.text}
                    </p>
                  </div>
                </div>
              );
            }
            if (m.role === 'bot') return (
              <div key={m.id} className="w-fit max-w-[90%] space-y-2">
                <div className="w-fit max-w-full rounded-2xl rounded-bl-md bg-surface-muted border border-line px-3 py-2 text-sm text-navy whitespace-pre-wrap break-words">{m.text.trim()}</div>
                {m.offerButtons && (
                  <div className="flex flex-wrap gap-2">
                    {quickTools.map(t => (
                      <button key={t.id} type="button" className="btn-outline" onClick={() => pickTool(t.id)}>
                        <IconRenderer name={t.ui.icon} className="w-4 h-4" /> {t.ui.button}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
            if (m.role === 'plan') return (
              <div key={m.id} className="max-w-[95%] rounded-2xl border border-line bg-white p-3 shadow-sm">
                <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto overscroll-x-contain w-full min-w-0 pb-0.5" style={{ WebkitOverflowScrolling: 'touch' }}>
                  {(m.steps && m.steps.length > 1 ? [m.plan, ...m.steps.slice(1)] : [m.plan]).map((pl, si, all) => describePlan(pl).map((p, i) => (
                    <span key={`${si}-${i}`} className={`badge shrink-0 whitespace-nowrap ${i === 0 ? 'bg-navy text-white' : 'bg-primary/10 text-navy border border-line'}`}>{all.length > 1 && i === 0 ? `${si + 1}. ${p}` : p}</span>
                  )))}
                </div>
                {m.state === 'ready' && (m.plan.tool === 'protect_pdf' || m.plan.tool === 'unlock_pdf' || lockedFor(m.plan, m.files, m.fileIds).length > 0) && (
                  <div className="pt-2.5">
                    <div className="relative">
                      <input
                        type={showPw[m.id] ? 'text' : 'password'}
                        value={passwords[m.id] || ''}
                        onChange={e => setPasswords(prev => ({ ...prev, [m.id]: e.target.value }))}
                        disabled={busy}
                        autoComplete="off"
                        placeholder={m.plan.tool === 'protect_pdf' ? 'Set PDF password (stays on device)' : m.plan.tool === 'unlock_pdf' ? 'Enter current PDF password' : 'PDF is locked. Enter its password'}
                        aria-label={m.plan.tool === 'protect_pdf' ? 'Set PDF password' : 'Enter PDF password'}
                        className="w-full min-h-10 rounded-xl border border-line pl-3 pr-10 text-sm text-navy"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPw(prev => ({ ...prev, [m.id]: !prev[m.id] }))}
                        aria-label={showPw[m.id] ? 'Hide password' : 'Show password'}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-surface-muted"
                      >
                        <IconRenderer name={showPw[m.id] ? 'eye-off' : 'eye'} className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
                {m.state === 'ready' && editing === m.id && m.plan.tool !== 'protect_pdf' && m.plan.tool !== 'unlock_pdf' && (() => {
                  const planFiles = ((m.fileIds?.length ? hydrateFiles(m.fileIds) : m.files) ?? effectiveSessionFiles()).filter(f => getTool(m.plan.tool)?.accepts(f.file)).map(f => f.file);
                  return (
                    <PlanEditor
                      plan={m.plan}
                      names={planFiles.map(f => f.name)}
                      files={planFiles}
                      onChange={plan => { chat.current = setPlan(chat.current, plan); patch(m.id, x => (x.role === 'plan' ? { ...x, plan } : x)); }}
                    />
                  );
                })()}
                {m.state === 'ready' && (
                  <div className="flex gap-2 pt-2.5">
                    <button type="button" className="btn-primary flex-1" disabled={busy || ((m.plan.tool === 'protect_pdf' || m.plan.tool === 'unlock_pdf' || lockedFor(m.plan, m.files, m.fileIds).length > 0) && !(passwords[m.id] || '').trim())} onClick={() => run(m.id, m.plan, m.files, m.fileIds)}>
                      <IconRenderer name={m.plan.tool === 'protect_pdf' ? 'lock' : m.plan.tool === 'unlock_pdf' ? 'unlock' : m.plan.tool === 'edit_pdf' && m.plan.args.action === 'editor' ? 'file-pen' : m.plan.tool === 'edit_image' && (m.plan.args as any).action === 'editor' ? 'image' : 'bolt'} className="w-4 h-4" /> {m.plan.tool === 'protect_pdf' ? 'Protect' : m.plan.tool === 'unlock_pdf' ? 'Unlock' : (m.plan.tool === 'edit_pdf' || m.plan.tool === 'edit_image') && (m.plan.args as any).action === 'editor' ? 'Open editor' : 'Start'}
                    </button>
                    {m.plan.tool !== 'protect_pdf' && m.plan.tool !== 'unlock_pdf' && (
                      <button type="button" className="btn-outline" disabled={busy} onClick={() => setEditing(editing === m.id ? null : m.id)}>
                        {editing === m.id ? 'Done' : 'Change'}
                      </button>
                    )}
                  </div>
                )}
                {m.state === 'running' && (
                  <div className="flex items-center justify-between gap-2 pt-2">
                    <p className="text-xs text-slate-500">Working…</p>
                    <button type="button" className="text-xs font-semibold text-status-danger hover:underline" onClick={cancelRun}>Cancel</button>
                  </div>
                )}
                {m.state === 'done' && <p className="text-xs text-green-700 font-semibold pt-2">✓ Done</p>}
                {m.state === 'cancelled' && <p className="text-xs text-slate-400 pt-2">Replaced / cancelled</p>}
              </div>
            );
            if (m.role === 'progress') return (
              <div key={m.id} className="flex items-center gap-2 text-sm text-navy">
                <IconRenderer name="refresh" className="w-4 h-4 animate-spin" />
                {m.text}{m.total > 0 ? ` ${m.done}/${m.total}` : '…'}
              </div>
            );
            if (m.role === 'images') return (
              <div key={m.id} className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-navy text-sm">{m.pages.length} image{m.pages.length > 1 ? 's' : ''} <span className="font-medium text-slate-500 tabular">· {fmtSize(m.pages.reduce((t, p) => t + p.blob.size, 0))}</span></p>
                  {m.pages.length > 1 && (
                    <button type="button" className="btn-outline" onClick={() => downloadAll(m.pages, m.base, m.ext)}>
                      <IconRenderer name="download" className="w-4 h-4" /> Download All
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {m.pages.map(p => (
                    <div key={p.index} className="rounded-2xl border border-line bg-white p-2 shadow-sm flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2 px-1">
                        <span className="badge bg-surface-muted text-navy border border-line tabular">{fmtSize(p.blob.size)}</span>
                        <span className="text-xs font-semibold text-slate-500 uppercase">{m.ext}</span>
                      </div>
                      <div role="button" tabIndex={0} title="View" onClick={() => setViewer({ kind: 'img', pages: m.pages, start: m.pages.indexOf(p), base: m.base, ext: m.ext })}
                        onKeyDown={e => { if (e.key === 'Enter') setViewer({ kind: 'img', pages: m.pages, start: m.pages.indexOf(p), base: m.base, ext: m.ext }); }}
                        className="aspect-[3/4] bg-surface-muted rounded-xl overflow-hidden flex items-center justify-center cursor-zoom-in">
                        <img src={p.url} alt={`Page ${p.index}`} className="max-w-full max-h-full object-contain" />
                      </div>
                      <div className="flex items-center justify-between gap-2 px-1">
                        <span className="text-xs font-semibold text-slate-500">Page {p.index}{p.blankWarning ? ' ⚠' : ''}</span>
                        <button type="button" onClick={() => downloadBlob(p.blob, `${m.base}-page-${p.index}.${m.ext}`)}
                          className="w-9 h-9 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition" title="Download">
                          <IconRenderer name="download" className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
            if (m.role === 'converted_images') return (
              <div key={m.id} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-navy text-sm">{m.items.length} converted images <span className="font-medium text-slate-500 tabular">· {fmtSize(m.items.reduce((t, p) => t + p.blob.size, 0))}</span></p>
                  {m.items.length > 1 && (
                    <button type="button" className="btn-outline !py-1.5 !px-3 text-xs" onClick={() => void downloadConvertedZip(m.items, m.ext)}>
                      <IconRenderer name="download" className="w-3.5 h-3.5" /> Download All (ZIP)
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {m.items.map((it, idx) => (
                    <div key={`${it.name}-${idx}`} className="rounded-2xl border border-line bg-white p-2 shadow-sm flex flex-col gap-1.5 min-w-0">
                      <div className="flex items-center justify-between gap-1 px-0.5">
                        <span className="badge bg-surface-muted text-navy border border-line tabular text-[10px]">{fmtSize(it.sizeAfter)}</span>
                        <span className="text-[10px] font-semibold text-slate-500 uppercase">{it.ext}</span>
                      </div>
                      <div role="button" tabIndex={0} title="View" onClick={() => openImgFile(it)}
                        onKeyDown={e => { if (e.key === 'Enter') openImgFile(it); }}
                        className="aspect-square bg-surface-muted rounded-xl overflow-hidden flex items-center justify-center cursor-zoom-in p-1">
                        <img src={it.url} alt={it.name} className="max-w-full max-h-full object-contain" />
                      </div>
                      <div className="flex items-center justify-between gap-1 px-0.5">
                        <span className="text-[11px] font-medium text-navy truncate" title={it.name}>{it.name}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          {it.ext !== 'ico' && (
                            <button type="button" onClick={() => openEditImagePage({ file: new File([it.blob], it.name, { type: it.mime || it.blob.type }), args: {}, tab: 'select' })}
                              className="w-7 h-7 rounded-full border border-line text-navy flex items-center justify-center hover:bg-surface-muted transition" title="Open in editor" aria-label={`Edit ${it.name}`}>
                              <IconRenderer name="image" className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button type="button" onClick={() => downloadBlob(it.blob, it.name)}
                            className="w-7 h-7 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition" title="Download" aria-label={`Download ${it.name}`}>
                            <IconRenderer name="download" className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
            if (m.role === 'file') return (
              <div key={m.id} className="flex items-center gap-3 p-3 bg-green-50 rounded-xl border border-green-200 text-sm min-w-0">
                {m.url && /^image\//.test(m.blob.type)
                  ? <img src={m.url} alt={m.name} role="button" tabIndex={0} title="View" onClick={() => openImgFile(m)} onKeyDown={e => { if (e.key === 'Enter') openImgFile(m); }}
                      className="w-12 h-12 rounded-xl object-cover bg-white border border-green-200 shrink-0 cursor-zoom-in" />
                  : <span className="w-10 h-10 rounded-xl bg-white border border-green-200 text-navy flex items-center justify-center shrink-0"><IconRenderer name="file-text" className="w-5 h-5" /></span>}
                <span className={`flex-1 min-w-0 ${m.url && /^image\//.test(m.blob.type) ? 'cursor-zoom-in' : ''}`} onClick={() => { if (m.url && /^image\//.test(m.blob.type)) openImgFile(m); }}>
                  <span className="block font-semibold text-navy truncate">{m.name}</span>
                  <span className="block text-xs text-slate-500 tabular mt-0.5"><span className="text-green-600 font-bold">✓</span> {m.meta}</span>
                </span>
                {m.url && /^image\//.test(m.blob.type) && !/\.ico$/i.test(m.name) && (
                  <button type="button" onClick={() => openEditImagePage({ file: new File([m.blob], m.name, { type: m.blob.type }), args: {}, tab: 'select' })}
                    className="h-10 px-3 rounded-full border border-green-300 text-xs font-semibold text-navy hover:bg-white transition shrink-0" title="Open in editor">
                    Open in editor
                  </button>
                )}
                <button type="button" onClick={() => downloadBlob(m.blob, m.name)}
                  className="w-10 h-10 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition shrink-0" title="Download" aria-label="Download">
                  <IconRenderer name="download" className="w-4 h-4" />
                </button>
              </div>
            );
            const hasDiff = typeof m.sizeBefore === 'number' && typeof m.sizeAfter === 'number' && m.sizeBefore > 0;
            const savedPct = hasDiff ? Math.max(0, Math.round((1 - m.sizeAfter! / m.sizeBefore!) * 100)) : 0;
            return (
              <div key={m.id} className="flex items-center gap-3 p-3 bg-green-50 rounded-xl border border-green-200 text-sm min-w-0">
                <span className="w-10 h-10 rounded-xl bg-white border border-green-200 text-navy flex items-center justify-center shrink-0"><IconRenderer name="file-text" className="w-5 h-5" /></span>
                <span role="button" tabIndex={0} title="View PDF" onClick={() => openPdf(m.blob, m.name)} onKeyDown={e => { if (e.key === 'Enter') openPdf(m.blob, m.name); }}
                  className="flex-1 min-w-0 cursor-pointer">
                  <span className="block font-semibold text-navy truncate">{m.name}</span>
                  <span className="block text-xs text-slate-500 tabular mt-0.5">
                    <span className="text-green-600 font-bold">✓</span> {m.pages} page{m.pages > 1 ? 's' : ''} ·{' '}
                    {hasDiff
                      ? `${fmtSize(m.sizeBefore!)} → ${fmtSize(m.sizeAfter!)}${savedPct > 0 ? ` (${savedPct}% smaller)` : ''}`
                      : fmtSize(m.blob.size)}
                  </span>
                </span>
                <button type="button" onClick={() => downloadBlob(m.blob, m.name)}
                  className="w-10 h-10 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition shrink-0" title="Download" aria-label="Download">
                  <IconRenderer name="download" className="w-4 h-4" />
                </button>
              </div>
            );
          })}
          {thinking && <p className="text-sm text-slate-500 flex items-center gap-2"><IconRenderer name="refresh" className="w-4 h-4 animate-spin" /> Thinking…</p>}
        </div>
      )}

      {draftFiles.length > 0 && (
        <div className="shrink-0 no-scrollbar flex flex-nowrap gap-1.5 overflow-x-auto overscroll-x-contain w-full min-w-0 pb-0.5" style={{ WebkitOverflowScrolling: 'touch' }}>
          {draftFiles.map(f => (
            <span key={f.id} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-green-500 bg-green-50 pl-2.5 pr-1 py-0.5 text-xs text-green-800">
              <span role="button" tabIndex={0} title="View" onClick={() => openAttached(f.file)} onKeyDown={e => { if (e.key === 'Enter') openAttached(f.file); }} className="truncate max-w-[9rem] cursor-pointer">{f.file.name}</span>
              <span className="text-slate-500 tabular shrink-0">{fmtSize(f.file.size)}{f.pages ? ` · ${f.pages}p` : ''}</span>
              <button type="button" disabled={busy} onClick={() => setDraftFiles(prev => prev.filter(x => x.id !== f.id))}
                className="w-5 h-5 rounded-full flex items-center justify-center hover:bg-green-100" title="Remove">
                <IconRenderer name="x" className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {(() => {
        const slashMatch = /^\s*(\/[^\s]*)$/.exec(text);
        const slashQuery = slashMatch ? slashMatch[1].toLowerCase() : '';
        const slashMatches = slashMatch && !slashDismissed
          ? SLASH_COMMANDS.filter(c => c.cmd.toLowerCase().startsWith(slashQuery))
          : [];
        const slashLead = /^(\s*\/[^\s]+)([\s\S]*)$/.exec(text);
        const activeSlashIdx = slashMatches.length ? Math.min(slashIndex, slashMatches.length - 1) : 0;
        const hasSlashCmd = Boolean(slashLead && SLASH_COMMANDS.some(c => c.cmd.toLowerCase() === slashLead[1].trim().toLowerCase()));
        const applySlash = (cmd: string) => {
          setText(`${cmd} `);
          setSlashDismissed(false);
          setSlashIndex(0);
          requestAnimationFrame(() => textRef.current?.focus());
        };
        return (
          <form className={`shrink-0 relative flex items-end rounded-2xl border bg-white transition-colors ${hasSlashCmd ? 'border-emerald-500' : 'border-line focus-within:border-primary'}`} onSubmit={e => { e.preventDefault(); send(); }}>
            {slashMatches.length > 0 && (
              <div role="listbox" aria-label="Slash commands" className="absolute bottom-full left-0 right-0 z-20 mb-1.5 overflow-hidden rounded-2xl border border-line bg-white p-1 shadow-md">
                {slashMatches.map((item, idx) => (
                  <button
                    key={item.cmd}
                    type="button"
                    role="option"
                    aria-selected={idx === activeSlashIdx}
                    onMouseDown={e => e.preventDefault()}
                    onMouseEnter={() => setSlashIndex(idx)}
                    onClick={() => applySlash(item.cmd)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm transition ${idx === activeSlashIdx ? 'bg-emerald-50 text-navy' : 'text-navy hover:bg-emerald-50/60'}`}
                  >
                    <span className="slash-glow font-bold">{item.cmd}</span>
                    <span className="truncate text-xs text-slate-500">{item.desc}</span>
                  </button>
                ))}
              </div>
            )}
            <button type="button" onClick={() => inputRef.current?.click()} disabled={busy}
              className="relative z-10 ml-1.5 mb-1.5 w-8 h-8 shrink-0 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition" title="Attach file" aria-label="Attach file">
              <IconRenderer name="plus" className="w-4 h-4" />
            </button>
            <div className="relative flex-1 min-w-0">
              {slashLead && (
                <div
                  ref={slashMirrorRef}
                  aria-hidden="true"
                  className="pointer-events-none no-scrollbar absolute inset-0 overflow-hidden whitespace-pre-wrap break-words pl-1.5 pr-1.5 py-2.5 text-sm leading-6 text-navy"
                >
                  <span className="slash-glow-input">{slashLead[1]}</span>
                  <span>{slashLead[2]}</span>
                  {slashLead[2].endsWith('\n') ? '\u200b' : ''}
                </div>
              )}
              <textarea
                ref={textRef}
                value={text}
                rows={1}
                onScroll={e => {
                  if (slashMirrorRef.current) slashMirrorRef.current.scrollTop = e.currentTarget.scrollTop;
                }}
                onChange={e => { setText(e.target.value); setSlashDismissed(false); setSlashIndex(0); }}
                onKeyDown={e => {
                  if (slashMatches.length > 0) {
                    if (e.key === 'ArrowDown') { e.preventDefault(); setSlashIndex(i => (i + 1) % slashMatches.length); return; }
                    if (e.key === 'ArrowUp') { e.preventDefault(); setSlashIndex(i => (i - 1 + slashMatches.length) % slashMatches.length); return; }
                    if (e.key === 'Escape') { e.preventDefault(); setSlashDismissed(true); return; }
                    if (e.key === 'Tab') { e.preventDefault(); applySlash(slashMatches[activeSlashIdx].cmd); return; }
                    if (e.key === 'Enter' && !e.shiftKey && slashQuery !== slashMatches[activeSlashIdx].cmd.toLowerCase()) {
                      e.preventDefault();
                      applySlash(slashMatches[activeSlashIdx].cmd);
                      return;
                    }
                  }
                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
                }}
                placeholder=""
                className={`relative no-scrollbar block w-full min-h-11 max-h-40 overflow-y-auto resize-none rounded-2xl bg-transparent pl-1.5 pr-1.5 py-2.5 text-sm leading-6 focus:outline-none ${slashLead ? 'text-transparent caret-navy selection:bg-emerald-200/60 selection:text-transparent' : 'text-navy'}`}
                aria-label="Command"
              />
            </div>
            {!text && (
              <span aria-hidden="true" className="pointer-events-none absolute left-11 right-11 top-0 h-11 overflow-hidden text-sm leading-6 text-slate-400">
                <span key={hint} className="tools-hint absolute inset-x-0 top-2.5 truncate">{HINTS[hint]}</span>
              </span>
            )}
            <style>{`@keyframes toolsHintIn{0%{transform:translateY(100%);opacity:0}15%,85%{transform:translateY(0);opacity:1}100%{transform:translateY(-100%);opacity:0}}.tools-hint{animation:toolsHintIn 2.5s cubic-bezier(.22,1,.36,1) both}.slash-glow{color:#059669;font-weight:700}.slash-glow-input{color:#059669;text-shadow:0.4px 0 0 #059669,-0.4px 0 0 #059669}.slash-glow-dark{color:#6ee7b7;font-weight:700}@media (prefers-reduced-motion:reduce){.tools-hint{animation:none}}`}</style>
            <button type="submit" disabled={thinking || (busy && readCommand(text.trim()) !== 'cancel')}
              className="relative z-10 mr-1.5 mb-1.5 w-8 h-8 shrink-0 rounded-full bg-navy text-white flex items-center justify-center disabled:opacity-50" title="Send" aria-label="Send">
              <IconRenderer name="paper-plane" className="w-3.5 h-3.5" />
            </button>
            <input ref={inputRef} type="file" multiple accept={parseIloveSlashCommand(text).isIlove ? undefined : (acceptAttr || undefined)} className="hidden"
              onChange={e => { addFiles(Array.from(e.target.files || [])); e.target.value = ''; }} />
          </form>
        );
      })()}

    </section>
      <div className="shrink-0 no-scrollbar overflow-x-auto overscroll-x-contain w-full min-w-0 px-1 pb-0.5" style={{ WebkitOverflowScrolling: 'touch' }}>
        <div className="flex flex-nowrap w-max mx-auto gap-1.5">
        {SUGGESTIONS.map(s => (
          <button key={s} type="button" onClick={() => { setText(s); textRef.current?.focus(); }}
            className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1 text-xs text-navy hover:border-primary hover:bg-primary/5 transition">
            <CornerLeftUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />{s}
          </button>
        ))}
        </div>
      </div>
      {viewer && createPortal(<>
      {viewer.kind === 'img' && <ImageViewer pages={viewer.pages} start={viewer.start} base={viewer.base} ext={viewer.ext} title={viewer.title} fileName={viewer.fileName} onClose={closeViewer} />}
      {viewer.kind === 'pdf' && <PdfViewerModal title={viewer.name} sourceUrl={viewer.url} onDownload={() => downloadBlob(viewer.blob, viewer.name)} onClose={closeViewer} />}
      </>, document.body)}
    </div>
  );
}

/** Quick on-device check for /Encrypt: reads only the start and end of the file (trailer lives there). */
async function isEncryptedPdf(f: File): Promise<boolean> {
  if (!(f.type === 'application/pdf' || /\.pdf$/i.test(f.name))) return false;
  const re = /\/Encrypt\s*(\d+\s+\d+\s+R|<<)/;
  const dec = new TextDecoder('latin1');
  const head = dec.decode(await f.slice(0, 64 * 1024).arrayBuffer());
  if (re.test(head)) return true;
  const tail = dec.decode(await f.slice(Math.max(0, f.size - 1024 * 1024)).arrayBuffer());
  return re.test(tail);
}

/** Replace locked PDFs with unlocked copies using the password typed in the chat card (never leaves the device). */
async function unlockProtectedPdfs(list: { file: File; locked: boolean }[], password: string, signal?: AbortSignal): Promise<File[]> {
  const out: File[] = [];
  for (const { file, locked } of list) {
    if (!locked) { out.push(file); continue; }
    if (signal?.aborted) { const e = new Error('Cancelled.'); e.name = 'AbortError'; throw e; }
    const { unlockForEditing } = await import('../utils/tools/editPdf');
    const unlocked = await unlockForEditing(await file.arrayBuffer(), password); // throws PasswordException on wrong password
    out.push(new File([unlocked], file.name, { type: 'application/pdf' }));
  }
  return out;
}

/** Files a step produced, to feed the next step of a multi-step card. */
function outToFiles(out: ToolOutput): File[] {
  switch (out.kind) {
    case 'pdf': return [new File([out.blob], out.name, { type: 'application/pdf' })];
    case 'pdfs': return out.parts.map(p => new File([p.blob], p.name, { type: 'application/pdf' }));
    case 'images': {
      const mime = out.ext === 'png' ? 'image/png' : 'image/jpeg';
      return out.pages.map(p => new File([p.blob], `${out.base}-page-${p.index}.${out.ext}`, { type: mime }));
    }
    case 'image': return [new File([out.blob], out.name, { type: out.blob.type || 'image/png' })];
    case 'file': return [new File([out.blob], out.name, { type: out.blob.type })];
    default: return [];
  }
}
