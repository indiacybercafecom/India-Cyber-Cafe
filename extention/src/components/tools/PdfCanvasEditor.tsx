/**
 * Full-screen canvas editor for Edit PDF.
 * Renders one page with pdf.js and lets the user add / move / resize
 * text, drawings, signatures, images, shapes, highlight and whiteout.
 * Objects are kept in normalised display coordinates (see editPdfModel).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpRight, Bold, CalendarDays, Check, ChevronLeft, ChevronRight, Circle, Copy, Eraser, Highlighter, Image as ImageIcon,
  Italic, Minus, MousePointer2, PenLine, Plus, Redo2, Signature, Square, Trash2, Type, Underline, Undo2, X, ZoomIn, ZoomOut,
  AlignLeft, AlignCenter, AlignRight, BringToFront, Crop,
} from 'lucide-react';
import {
  clamp, displaySize, fitStrokes, totalRot, uid,
  type DrawObj, type EditObj, type FontFamily, type ImageObj, type LineObj, type PageItem, type TextObj,
} from '../../utils/tools/editPdfModel';
import { FONT_CSS, fileToImageDataUrl, loadImage, renderPdfPage } from '../../utils/tools/editPdf';

type Tool = 'select' | 'text' | 'pen' | 'highlight' | 'whiteout' | 'rect' | 'ellipse' | 'line' | 'arrow';

const COLORS = ['#000000', '#000080', '#1D4ED8', '#DC2626', '#15803D', '#E87516', '#7C3AED', '#FFFFFF'];
const HL_COLORS = ['#FDE047', '#86EFAC', '#93C5FD', '#F9A8D4', '#FDBA74'];

interface Props {
  pages: PageItem[];
  docs: { pdf: any }[];
  startIndex: number;
  onClose: (pages: PageItem[]) => void;
}

interface Drag {
  kind: 'move' | 'resize' | 'create' | 'pen';
  id?: string;
  handle?: 'tl' | 'tr' | 'bl' | 'br' | 'r' | 'l';
  sx: number; sy: number; // pointer start (normalised)
  orig?: { x: number; y: number; w: number; h: number };
  box?: { x: number; y: number; w: number; h: number };
  points?: number[];
  moved?: boolean;
}

export default function PdfCanvasEditor({ pages: initial, docs, startIndex, onClose }: Props) {
  const [pages, setPages] = useState<PageItem[]>(initial);
  const [idx, setIdx] = useState(clamp(startIndex, 0, initial.length - 1));
  const [tool, setTool] = useState<Tool>('select');
  const [selected, setSelected] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [color, setColor] = useState('#000080');
  const [hlColor, setHlColor] = useState(HL_COLORS[0]);
  const [fontPt, setFontPt] = useState(14);
  const [penPt, setPenPt] = useState(2);
  const [font, setFont] = useState<FontFamily>('sans');
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState({ w: 600, h: 800 });
  const [sigOpen, setSigOpen] = useState(false);
  const [cropId, setCropId] = useState<string | null>(null);
  const [rendering, setRendering] = useState(true);
  const past = useRef<PageItem[][]>([]);
  const future = useRef<PageItem[][]>([]);
  const [, force] = useState(0);
  const areaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const pagesBeforeDrag = useRef<PageItem[] | null>(null);
  const [live, setLive] = useState<{ box?: { x: number; y: number; w: number; h: number }; points?: number[]; end?: { x: number; y: number } } | null>(null);
  const colorRef = useRef(color);
  const hlColorRef = useRef(hlColor);
  colorRef.current = color;
  hlColorRef.current = hlColor;
  const imgInput = useRef<HTMLInputElement>(null);

  const page = pages[idx];
  const disp = displaySize(page);
  const rot = totalRot(page);
  const cssW = Math.round(fit.w * zoom);
  const cssH = Math.round(cssW * (disp.h / disp.w));
  const objs = page.objects;
  const sel = objs.find(o => o.id === selected) || null;

  /* ---------- history ---------- */
  const commit = useCallback((next: PageItem[]) => {
    past.current.push(pages);
    if (past.current.length > 80) past.current.shift();
    future.current = [];
    setPages(next);
  }, [pages]);
  const updatePage = (fn: (objs: EditObj[]) => EditObj[], record = true) => {
    const next = pages.map((p, i) => (i === idx ? { ...p, objects: fn(p.objects) } : p));
    if (record) commit(next); else setPages(next);
  };
  const patchObj = (id: string, patch: Partial<EditObj>, record = true) =>
    updatePage(list => list.map(o => (o.id === id ? ({ ...o, ...patch } as EditObj) : o)), record);
  const undo = () => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(pages);
    setPages(prev); setSelected(null); setEditingId(null); force(n => n + 1);
  };
  const redo = () => {
    const nx = future.current.pop();
    if (!nx) return;
    past.current.push(pages);
    setPages(nx); setSelected(null); setEditingId(null); force(n => n + 1);
  };

  /* ---------- layout / render ---------- */
  useLayoutEffect(() => {
    const measure = () => {
      const el = areaRef.current;
      if (!el) return;
      const aw = Math.max(200, el.clientWidth - 24);
      const ah = Math.max(200, el.clientHeight - 24);
      const ratio = disp.h / disp.w;
      const w = Math.min(aw, ah / ratio, 1100);
      setFit({ w, h: w * ratio });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [disp.w, disp.h]);

  useEffect(() => {
    let cancelled = false;
    let task: any = null;
    const c = canvasRef.current;
    if (!c) return;
    setRendering(true);
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    (async () => {
      try {
        const src = page.src;
        if (src.kind === 'pdf') {
          const off = document.createElement('canvas');
          const res = await renderPdfPage(docs[src.doc].pdf, src.index, rot, cssW, dpr, off);
          task = res.task;
          if (cancelled) return;
          c.width = off.width; c.height = off.height;
          c.getContext('2d')!.drawImage(off, 0, 0);
        } else {
          c.width = Math.round(cssW * dpr); c.height = Math.round(cssH * dpr);
          const ctx = c.getContext('2d')!;
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
          if (src.kind === 'image') {
            const img = await loadImage(src.src);
            if (cancelled) return;
            ctx.save();
            ctx.translate(c.width / 2, c.height / 2);
            ctx.rotate((rot * Math.PI) / 180);
            const pw = rot % 180 ? c.height : c.width; const ph = rot % 180 ? c.width : c.height;
            const k = Math.min(pw / img.naturalWidth, ph / img.naturalHeight);
            ctx.drawImage(img, -img.naturalWidth * k / 2, -img.naturalHeight * k / 2, img.naturalWidth * k, img.naturalHeight * k);
            ctx.restore();
          }
        }
      } catch { /* render cancelled */ } finally {
        if (!cancelled) setRendering(false);
      }
    })();
    return () => { cancelled = true; try { task?.cancel?.(); } catch { /* ignore */ } };
  }, [idx, rot, cssW, cssH, page.src, docs]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.tagName === 'TEXTAREA' || (e.target as HTMLElement)?.tagName === 'INPUT';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); redo(); return; }
      if (typing) { if (e.key === 'Escape') (e.target as HTMLElement).blur(); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { e.preventDefault(); removeSel(); }
      if (e.key === 'Escape') { if (selected) setSelected(null); else setTool('select'); }
      if (selected && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const o = objs.find(x => x.id === selected); if (!o) return;
        const step = (e.shiftKey ? 10 : 1) / cssW;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step * (cssW / cssH) : e.key === 'ArrowDown' ? step * (cssW / cssH) : 0;
        patchObj(o.id, { x: o.x + dx, y: o.y + dy });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  /* ---------- pointer ---------- */
  const norm = (e: { clientX: number; clientY: number }) => {
    const r = overlayRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  const newText = (x: number, y: number, text = '', extra: Partial<TextObj> = {}): TextObj => ({
    id: uid('t'), type: 'text', x, y, w: Math.min(0.45, 1 - x), h: (fontPt * 1.5) / disp.h,
    text, color, size: fontPt / disp.h, font, align: 'left', ...extra,
  });

  const onOverlayDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (editingId) { (document.activeElement as HTMLElement)?.blur?.(); }
    const p = norm(e);
    if (tool === 'select') { setSelected(null); setEditingId(null); return; }
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    if (tool === 'text') {
      const o = newText(clamp(p.x, 0, 0.95), clamp(p.y - (fontPt * 0.75) / disp.h, 0, 0.98));
      updatePage(list => [...list, o]);
      setSelected(o.id); setEditingId(o.id); setTool('select');
      return;
    }
    if (tool === 'pen') { drag.current = { kind: 'pen', sx: p.x, sy: p.y, points: [p.x, p.y] }; setLive({ points: [p.x, p.y] }); return; }
    drag.current = { kind: 'create', sx: p.x, sy: p.y };
    setLive({ box: { x: p.x, y: p.y, w: 0, h: 0 } });
  };

  const onObjDown = (e: React.PointerEvent, o: EditObj, handle?: Drag['handle']) => {
    if (tool !== 'select') return; // let drawing tools work over objects
    e.stopPropagation();
    if (e.button !== 0) return;
    if (editingId === o.id && !handle) return; // typing inside textarea
    const p = norm(e);
    setSelected(o.id);
    if (editingId && editingId !== o.id) setEditingId(null);
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    pagesBeforeDrag.current = pages;
    drag.current = { kind: handle ? 'resize' : 'move', id: o.id, handle, sx: p.x, sy: p.y, orig: { x: o.x, y: o.y, w: o.w, h: o.h } };
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = norm(e);
    const dx = p.x - d.sx; const dy = p.y - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 0.002) d.moved = true;
    if (d.kind === 'pen') {
      d.points!.push(p.x, p.y);
      setLive({ points: d.points!.slice() });
      return;
    }
    if (d.kind === 'create') {
      let x = Math.min(d.sx, p.x); let y = Math.min(d.sy, p.y);
      let w = Math.abs(dx); let h = Math.abs(dy);
      if (e.shiftKey && (tool === 'rect' || tool === 'ellipse')) { const s = Math.max(w, h * (cssH / cssW)); w = s; h = s * (cssW / cssH); x = dx < 0 ? d.sx - w : d.sx; y = dy < 0 ? d.sy - h : d.sy; }
      const box = { x, y, w, h };
      d.box = box;
      setLive({ box, end: p });
      return;
    }
    const o = objs.find(x => x.id === d.id);
    if (!o || !d.orig) return;
    const g = d.orig;
    if (d.kind === 'move') {
      patchObj(o.id, { x: clamp(g.x + dx, -g.w * 0.8, 1 - g.w * 0.2), y: clamp(g.y + dy, -g.h * 0.8, 1 - g.h * 0.2) }, false);
      return;
    }
    // resize
    let { x, y, w, h } = g;
    const hd = d.handle!;
    if (hd.includes('r')) w = Math.max(0.01, g.w + dx);
    if (hd.includes('l')) { w = Math.max(0.01, g.w - dx); x = g.x + g.w - w; }
    if (hd === 'br' || hd === 'bl') h = Math.max(0.005, g.h + dy);
    if (hd === 'tr' || hd === 'tl') { h = Math.max(0.005, g.h - dy); y = g.y + g.h - h; }
    const keepRatio = (o.type === 'image' || o.type === 'draw') ? !e.shiftKey : e.shiftKey;
    if (keepRatio && hd.length === 2) {
      const ratio = g.h / g.w;
      h = w * ratio;
      if (hd === 'tr' || hd === 'tl') y = g.y + g.h - h;
    }
    if (o.type === 'text') {
      // text: width changes wrap; corner drag also scales the font
      if (hd.length === 2) {
        const k = w / g.w;
        const base = (d as any).baseSize ?? ((d as any).baseSize = (o as TextObj).size);
        patchObj(o.id, { x, w, size: clamp(base * k, 4 / disp.h, 200 / disp.h) } as Partial<TextObj>, false);
      } else patchObj(o.id, { x, w }, false);
      return;
    }
    patchObj(o.id, { x, y, w, h }, false);
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === 'pen') {
      setLive(null);
      const pts = d.points!;
      if (pts.length < 2) return;
      const widthFrac = penPt / disp.w;
      const aspect = cssW / cssH;
      const f = fitStrokes([pts], widthFrac * 0.75, aspect);
      const o: DrawObj = { id: uid('d'), type: 'draw', x: f.x, y: f.y, w: f.w, h: f.h, strokes: f.strokes, color: colorRef.current, width: widthFrac };
      updatePage(list => [...list, o]);
      return;
    }
    if (d.kind === 'create') {
      const box = d.box ?? live?.box;
      setLive(null);
      if (!box) return;
      let { x, y, w, h } = box;
      if (w < 0.01 && h < 0.01) {
        // simple tap -> default size
        const defW = tool === 'highlight' ? 0.3 : 0.2;
        const defH = tool === 'highlight' ? 18 / disp.h : tool === 'line' || tool === 'arrow' ? 0.0001 : 0.08;
        w = defW; h = tool === 'line' || tool === 'arrow' ? 0.002 : defH;
      }
      const activeColor = colorRef.current;
      let o: EditObj;
      if (tool === 'highlight') o = { id: uid('h'), type: 'highlight', x, y, w, h, color: hlColorRef.current };
      else if (tool === 'whiteout') o = { id: uid('w'), type: 'whiteout', x, y, w, h, color: '#FFFFFF' };
      else if (tool === 'rect' || tool === 'ellipse') o = { id: uid('s'), type: tool, x, y, w, h, stroke: activeColor, width: penPt / disp.w };
      else {
        const startLeft = d.sx <= x + 1e-9;
        const dir: 0 | 1 = (startLeft === (d.sy <= y + 1e-9)) ? 0 : 1;
        const pad = 0.002;
        o = { id: uid('l'), type: 'line', x, y, w: Math.max(w, pad), h: Math.max(h, pad), dir, rev: !startLeft, color: activeColor, width: penPt / disp.w, arrow: tool === 'arrow' } as LineObj;
      }
      updatePage(list => [...list, o]);
      setSelected(null);
      return;
    }
    if (d.moved) {
      // record one history entry for the whole drag
      past.current.push(pagesBeforeDrag.current || pages);
      future.current = [];
    }
    pagesBeforeDrag.current = null;
  };

  /* ---------- actions ---------- */
  const removeSel = () => {
    if (!selected) return;
    updatePage(list => list.filter(o => o.id !== selected));
    setSelected(null); setEditingId(null);
  };
  const duplicateSel = () => {
    if (!sel) return;
    const copy = { ...sel, id: uid('c'), x: Math.min(sel.x + 0.02, 0.95), y: Math.min(sel.y + 0.02, 0.95) } as EditObj;
    updatePage(list => [...list, copy]);
    setSelected(copy.id);
  };
  const toFront = () => {
    if (!sel) return;
    updatePage(list => [...list.filter(o => o.id !== sel.id), sel]);
  };
  const addStamp = (text: string, extra: Partial<TextObj> = {}) => {
    const o = newText(0.4, 0.45, text, { w: 0.2, ...extra });
    updatePage(list => [...list, o]);
    setSelected(o.id); setTool('select');
  };
  const addImageSrc = async (src: string, iw: number, ih: number, widthFrac = 0.4) => {
    const w = widthFrac; const h = (w * cssW * (ih / iw)) / cssH;
    const o: ImageObj = { id: uid('i'), type: 'image', src, x: (1 - w) / 2, y: clamp((1 - h) / 2, 0, 1), w, h: Math.min(h, 1) };
    updatePage(list => [...list, o]);
    setSelected(o.id); setTool('select');
  };
  const onPickImage = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    try {
      const { src, w, h } = await fileToImageDataUrl(f);
      await addImageSrc(src, w, h);
    } catch { /* ignore */ }
    if (imgInput.current) imgInput.current.value = '';
  };

  const applyStyle = (patch: Partial<TextObj> & Partial<DrawObj> & { stroke?: string }) => {
    if (!sel) return;
    if (sel.type === 'text') patchObj(sel.id, patch as any);
    else if (sel.type === 'draw' || sel.type === 'line') { const p: any = {}; if (patch.color) p.color = patch.color; if ((patch as any).width) p.width = (patch as any).width; patchObj(sel.id, p); }
    else if (sel.type === 'rect' || sel.type === 'ellipse') { const p: any = {}; if (patch.color) p.stroke = patch.color; if ((patch as any).width) p.width = (patch as any).width; patchObj(sel.id, p); }
    else if (sel.type === 'highlight' && patch.color) patchObj(sel.id, { color: patch.color });
  };

  const pickColor = (c: string) => {
    colorRef.current = c;
    setColor(c);
    if (tool === 'select' && sel && sel.type !== 'highlight' && sel.type !== 'whiteout' && sel.type !== 'image') applyStyle({ color: c });
  };
  const setSize = (pt: number) => {
    if (tool === 'select' && sel?.type === 'text') { setFontPt(pt); patchObj(sel.id, { size: pt / disp.h } as Partial<TextObj>); return; }
    if (tool === 'select' && sel && (sel.type === 'draw' || sel.type === 'line' || sel.type === 'rect' || sel.type === 'ellipse')) { setPenPt(pt); applyStyle({ width: pt / disp.w } as any); return; }
    if (tool === 'text') setFontPt(pt); else setPenPt(pt);
  };
  const sizeValue = sel?.type === 'text' ? Math.round((sel as TextObj).size * disp.h)
    : sel && 'width' in sel ? Math.round(((sel as any).width * disp.w) * 10) / 10
      : (tool === 'text' ? fontPt : penPt);
  const isTextish = sel?.type === 'text' || (!sel && tool === 'text');

  const go = (d: number) => { setSelected(null); setEditingId(null); setIdx(i => clamp(i + d, 0, pages.length - 1)); };
  const done = () => onClose(pages);

  const count = useMemo(() => pages.reduce((n, p) => n + p.objects.length, 0), [pages]);

  /* ---------- render ---------- */
  const toolBtn = (t: Tool, label: string, Icon: any) => (
    <button
      type="button"
      key={t}
      onClick={() => { setTool(t); setSelected(null); setEditingId(null); }}
      className={`shrink-0 flex flex-col items-center justify-center gap-0.5 min-w-[52px] h-12 px-1.5 rounded-xl text-[11px] font-semibold transition-colors ${tool === t ? 'bg-navy text-white' : 'text-navy hover:bg-surface-muted'}`}
      aria-pressed={tool === t}
      title={label}
    >
      <Icon className="w-[18px] h-[18px]" aria-hidden="true" />
      <span className="leading-none">{label}</span>
    </button>
  );
  const actBtn = (label: string, Icon: any, onClick: () => void, disabled = false) => (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="shrink-0 flex flex-col items-center justify-center gap-0.5 min-w-[52px] h-12 px-1.5 rounded-xl text-[11px] font-semibold text-navy hover:bg-surface-muted disabled:opacity-40"
      title={label}
    >
      <Icon className="w-[18px] h-[18px]" aria-hidden="true" />
      <span className="leading-none">{label}</span>
    </button>
  );

  return createPortal(
    <div className="fixed inset-0 z-[1100] flex flex-col bg-surface-muted" role="dialog" aria-modal="true" aria-label="PDF page editor">
      {/* top bar */}
      <div className="flex items-center gap-2 px-3 h-14 bg-white border-b border-line shrink-0">
        <button type="button" onClick={done} className="w-10 h-10 rounded-xl flex items-center justify-center text-navy hover:bg-surface-muted" aria-label="Close editor">
          <X className="w-5 h-5" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="font-bold text-navy text-sm sm:text-base truncate">Edit page {idx + 1} of {pages.length}</p>
          <p className="text-[11px] text-slate-500 truncate">{count} edit{count === 1 ? '' : 's'} · changes save when you tap Done</p>
        </div>
        <button type="button" onClick={undo} disabled={!past.current.length} className="w-10 h-10 rounded-xl flex items-center justify-center text-navy hover:bg-surface-muted disabled:opacity-40" aria-label="Undo"><Undo2 className="w-5 h-5" /></button>
        <button type="button" onClick={redo} disabled={!future.current.length} className="w-10 h-10 rounded-xl flex items-center justify-center text-navy hover:bg-surface-muted disabled:opacity-40" aria-label="Redo"><Redo2 className="w-5 h-5" /></button>
        <button type="button" onClick={done} className="btn-primary min-h-10 px-4 sm:px-5">
          <Check className="w-4 h-4" /> Done
        </button>
      </div>

      {/* tools */}
      <div className="bg-white border-b border-line shrink-0">
        <div className="flex items-center gap-1 px-2 py-1 overflow-x-auto no-scrollbar">
          {toolBtn('select', 'Select', MousePointer2)}
          {toolBtn('text', 'Text', Type)}
          {toolBtn('pen', 'Draw', PenLine)}
          {actBtn('Sign', Signature, () => setSigOpen(true))}
          {actBtn('Image', ImageIcon, () => imgInput.current?.click())}
          {toolBtn('highlight', 'Highlight', Highlighter)}
          {toolBtn('whiteout', 'Whiteout', Eraser)}
          {toolBtn('rect', 'Box', Square)}
          {toolBtn('ellipse', 'Circle', Circle)}
          {toolBtn('line', 'Line', Minus)}
          {toolBtn('arrow', 'Arrow', ArrowUpRight)}
          {actBtn('Tick', Check, () => addStamp('✓', { font: 'sans', bold: true, w: 0.05, size: 20 / disp.h, color: '#15803D' }))}
          {actBtn('Cross', X, () => addStamp('✗', { font: 'sans', bold: true, w: 0.05, size: 20 / disp.h, color: '#DC2626' }))}
          {actBtn('Date', CalendarDays, () => addStamp(new Date().toLocaleDateString('en-GB'), { w: 0.16 }))}
        </div>
        {/* style row */}
        <div className="flex items-center gap-2 px-3 py-1.5 border-t border-line overflow-x-auto no-scrollbar">
          {sel?.type !== 'image' && (tool === 'highlight' || (tool === 'select' && sel?.type === 'highlight') ? HL_COLORS : COLORS).map(c => {
            const isHl = tool === 'highlight' || (tool === 'select' && sel?.type === 'highlight');
            const selColor = tool === 'select' && sel
              ? (sel.type === 'rect' || sel.type === 'ellipse' ? sel.stroke : 'color' in sel ? (sel as any).color : null)
              : null;
            const active = isHl
              ? (tool === 'select' && sel?.type === 'highlight' ? (sel as any).color === c : hlColor === c)
              : (selColor ? selColor.toUpperCase() === c.toUpperCase() : color.toUpperCase() === c.toUpperCase());
            return (
              <button
                key={c}
                type="button"
                onClick={() => isHl
                  ? (hlColorRef.current = c, setHlColor(c), tool === 'select' && sel?.type === 'highlight' && applyStyle({ color: c }))
                  : pickColor(c)}
                className={`shrink-0 w-7 h-7 rounded-full border ${active ? 'ring-2 ring-navy ring-offset-2' : ''} ${c === '#FFFFFF' ? 'border-line-strong' : 'border-transparent'}`}
                style={{ background: c }}
                aria-label={`Colour ${c}`}
              />
            );
          })}
          {sel?.type !== 'image' && (
            <>
          <label className="shrink-0 w-7 h-7 rounded-full border border-line-strong overflow-hidden relative cursor-pointer" title="Custom colour" style={{ background: 'conic-gradient(red, yellow, lime, aqua, blue, magenta, red)' }}>
            <input type="color" value={color} onChange={e => pickColor(e.target.value.toUpperCase())} className="absolute inset-0 opacity-0 cursor-pointer" aria-label="Custom colour" />
          </label>
          <span className="w-px h-6 bg-line shrink-0" />
          <div className="flex items-center gap-1 shrink-0">
            <button type="button" className="w-8 h-8 rounded-lg hover:bg-surface-muted flex items-center justify-center text-navy" onClick={() => setSize(Math.max(isTextish ? 4 : 0.5, sizeValue - (isTextish ? 1 : 0.5)))} aria-label="Smaller"><Minus className="w-4 h-4" /></button>
            <span className="text-xs font-bold text-navy tabular w-12 text-center">{sizeValue}{isTextish ? ' pt' : ' px'}</span>
            <button type="button" className="w-8 h-8 rounded-lg hover:bg-surface-muted flex items-center justify-center text-navy" onClick={() => setSize(Math.min(isTextish ? 200 : 40, sizeValue + (isTextish ? 1 : 0.5)))} aria-label="Bigger"><Plus className="w-4 h-4" /></button>
          </div>
            </>
          )}
          {isTextish && (
            <>
              <span className="w-px h-6 bg-line shrink-0" />
              <select
                value={sel?.type === 'text' ? (sel as TextObj).font : font}
                onChange={e => { const f = e.target.value as FontFamily; setFont(f); if (sel?.type === 'text') patchObj(sel.id, { font: f } as any); }}
                className="shrink-0 h-8 rounded-lg border border-line text-xs text-navy px-2 bg-white"
                aria-label="Font"
              >
                <option value="sans">Sans</option>
                <option value="serif">Serif</option>
                <option value="mono">Mono</option>
                <option value="hand">Hand</option>
              </select>
              {sel?.type === 'text' && (
                <>
                  {([['bold', Bold], ['italic', Italic], ['underline', Underline]] as const).map(([k, Icon]) => (
                    <button key={k} type="button" onClick={() => patchObj(sel.id, { [k]: !(sel as any)[k] } as any)} className={`shrink-0 w-8 h-8 rounded-lg flex items-center justify-center ${(sel as any)[k] ? 'bg-navy text-white' : 'text-navy hover:bg-surface-muted'}`} aria-label={k}><Icon className="w-4 h-4" /></button>
                  ))}
                  {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([k, Icon]) => (
                    <button key={k} type="button" onClick={() => patchObj(sel.id, { align: k } as any)} className={`shrink-0 w-8 h-8 rounded-lg flex items-center justify-center ${(sel as TextObj).align === k ? 'bg-navy text-white' : 'text-navy hover:bg-surface-muted'}`} aria-label={`Align ${k}`}><Icon className="w-4 h-4" /></button>
                  ))}
                  <button type="button" onClick={() => patchObj(sel.id, { bg: (sel as TextObj).bg ? undefined : '#FFFFFF' } as any)} className={`shrink-0 h-8 px-2 rounded-lg text-xs font-semibold ${(sel as TextObj).bg ? 'bg-navy text-white' : 'text-navy hover:bg-surface-muted border border-line'}`}>White bg</button>
                </>
              )}
            </>
          )}
          {sel?.type === 'image' && (
            <button type="button" onClick={() => setCropId(sel.id)} className="shrink-0 h-8 px-2.5 rounded-lg text-xs font-semibold text-navy border border-line hover:bg-surface-muted flex items-center gap-1.5">
              <Crop className="w-4 h-4" /> Crop
            </button>
          )}
          {sel?.type === 'image' && (
            <label className="shrink-0 flex items-center gap-2 text-xs font-semibold text-navy">
              Opacity
              <input type="range" min={10} max={100} value={Math.round(((sel as ImageObj).opacity ?? 1) * 100)} onChange={e => patchObj(sel.id, { opacity: Number(e.target.value) / 100 } as any, false)} className="w-24 accent-[#000080]" />
            </label>
          )}
          {(sel?.type === 'rect' || sel?.type === 'ellipse') && (
            <button type="button" onClick={() => patchObj(sel.id, { fill: (sel as any).fill ? undefined : color } as any)} className={`shrink-0 h-8 px-2 rounded-lg text-xs font-semibold ${(sel as any).fill ? 'bg-navy text-white' : 'text-navy border border-line hover:bg-surface-muted'}`}>Fill</button>
          )}
          {sel && (
            <>
              <span className="w-px h-6 bg-line shrink-0" />
              <button type="button" onClick={toFront} className="shrink-0 w-8 h-8 rounded-lg text-navy hover:bg-surface-muted flex items-center justify-center" aria-label="Bring to front" title="Bring to front"><BringToFront className="w-4 h-4" /></button>
              <button type="button" onClick={duplicateSel} className="shrink-0 w-8 h-8 rounded-lg text-navy hover:bg-surface-muted flex items-center justify-center" aria-label="Duplicate" title="Duplicate"><Copy className="w-4 h-4" /></button>
              <button type="button" onClick={removeSel} className="shrink-0 w-8 h-8 rounded-lg text-status-danger hover:bg-status-danger-bg flex items-center justify-center" aria-label="Delete" title="Delete"><Trash2 className="w-4 h-4" /></button>
            </>
          )}
        </div>
      </div>

      {/* canvas area */}
      <div ref={areaRef} className="relative flex-1 overflow-auto" style={{ touchAction: tool === 'select' ? 'pan-x pan-y pinch-zoom' : 'none' }}>
        <div className="min-h-full min-w-full flex items-center justify-center p-3" style={{ width: cssW + 24 > (areaRef.current?.clientWidth || 0) ? cssW + 24 : undefined }}>
          <div className="relative shadow-lg bg-white" style={{ width: cssW, height: cssH }}>
            <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" aria-hidden="true" />
            {rendering && <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-400">Loading page...</div>}
            <div
              ref={overlayRef}
              className="absolute inset-0"
              style={{ cursor: tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair', touchAction: tool === 'select' ? 'auto' : 'none' }}
              onPointerDown={onOverlayDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
            >
              {objs.map(o => (
                <ObjView
                  key={o.id}
                  o={o}
                  cssW={cssW}
                  cssH={cssH}
                  selected={o.id === selected}
                  editing={o.id === editingId}
                  interactive={tool === 'select'}
                  onDown={onObjDown}
                  onMove={onMove}
                  onUp={onUp}
                  onDouble={() => { if (o.type === 'text') { setSelected(o.id); setEditingId(o.id); } else if (o.type === 'image') { setSelected(o.id); setCropId(o.id); } }}
                  onText={(text, h) => patchObj(o.id, { text, h } as any, false)}
                  onTextDone={() => {
                    setEditingId(null);
                    const cur = pages[idx].objects.find(x => x.id === o.id) as TextObj | undefined;
                    if (cur && !cur.text.trim() && !cur.bg) { updatePage(list => list.filter(x => x.id !== o.id)); setSelected(null); }
                    else { past.current.push(pages); future.current = []; }
                  }}
                  onHeight={h => { if (Math.abs(h - o.h) > 0.0005) patchObj(o.id, { h }, false); }}
                />
              ))}
              {live?.box && (
                tool === 'line' || tool === 'arrow' ? (
                  <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${cssW} ${cssH}`}>
                    <line x1={(drag.current?.sx ?? 0) * cssW} y1={(drag.current?.sy ?? 0) * cssH} x2={(live.end?.x ?? 0) * cssW} y2={(live.end?.y ?? 0) * cssH} stroke={color} strokeWidth={Math.max(1, (penPt / disp.w) * cssW)} strokeLinecap="round" />
                  </svg>
                ) : (
                  <div
                    className="absolute pointer-events-none"
                    style={{
                      left: live.box.x * cssW, top: live.box.y * cssH, width: live.box.w * cssW, height: live.box.h * cssH,
                      background: tool === 'highlight' ? hlColor : tool === 'whiteout' ? '#fff' : 'transparent',
                      opacity: tool === 'highlight' ? 0.45 : 1,
                      border: tool === 'whiteout' ? '1px dashed #94a3b8' : tool === 'highlight' ? 'none' : `${Math.max(1, (penPt / disp.w) * cssW)}px solid ${color}`,
                      borderRadius: tool === 'ellipse' ? '50%' : 0,
                    }}
                  />
                )
              )}
              {live?.points && (
                <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${cssW} ${cssH}`}>
                  <polyline
                    points={pairs(live.points).map(([x, y]) => `${x * cssW},${y * cssH}`).join(' ')}
                    fill="none" stroke={color} strokeWidth={Math.max(1, (penPt / disp.w) * cssW)} strokeLinecap="round" strokeLinejoin="round"
                  />
                </svg>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* bottom bar */}
      <div className="flex items-center gap-2 px-3 h-14 bg-white border-t border-line shrink-0">
        <button type="button" onClick={() => go(-1)} disabled={idx === 0} className="btn-outline min-h-10 px-3" aria-label="Previous page"><ChevronLeft className="w-4 h-4" /><span className="hidden sm:inline">Prev</span></button>
        <div className="flex-1 flex items-center justify-center gap-1">
          <button type="button" onClick={() => setZoom(z => Math.max(0.5, +(z - 0.25).toFixed(2)))} className="w-10 h-10 rounded-xl flex items-center justify-center text-navy hover:bg-surface-muted" aria-label="Zoom out"><ZoomOut className="w-5 h-5" /></button>
          <button type="button" onClick={() => setZoom(1)} className="text-xs font-bold text-navy tabular w-14 h-10 rounded-xl hover:bg-surface-muted">{Math.round(zoom * 100)}%</button>
          <button type="button" onClick={() => setZoom(z => Math.min(4, +(z + 0.25).toFixed(2)))} className="w-10 h-10 rounded-xl flex items-center justify-center text-navy hover:bg-surface-muted" aria-label="Zoom in"><ZoomIn className="w-5 h-5" /></button>
        </div>
        <button type="button" onClick={() => go(1)} disabled={idx >= pages.length - 1} className="btn-outline min-h-10 px-3" aria-label="Next page"><span className="hidden sm:inline">Next</span><ChevronRight className="w-4 h-4" /></button>
      </div>

      <input ref={imgInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={e => void onPickImage(e.target.files)} />
      {cropId && (() => {
        const target = objs.find(o => o.id === cropId) as ImageObj | undefined;
        if (!target) return null;
        return (
          <ImageCropper
            src={target.src}
            onCancel={() => setCropId(null)}
            onApply={(src, c) => {
              // keep the kept part exactly where it was on the page
              patchObj(target.id, { src, x: target.x + c.x * target.w, y: target.y + c.y * target.h, w: c.w * target.w, h: c.h * target.h } as Partial<ImageObj>);
              setCropId(null);
            }}
          />
        );
      })()}
      {sigOpen && (
        <SignaturePad
          color={color}
          onCancel={() => setSigOpen(false)}
          onUse={(src, w, h) => { setSigOpen(false); void addImageSrc(src, w, h, 0.3); }}
        />
      )}
    </div>,
    document.body,
  );
}

function pairs(a: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < a.length; i += 2) out.push([a[i], a[i + 1]]);
  return out;
}

/* ---------------- object view ---------------- */
function ObjView({ o, cssW, cssH, selected, editing, interactive, onDown, onMove, onUp, onDouble, onText, onTextDone, onHeight }: {
  o: EditObj; cssW: number; cssH: number; selected: boolean; editing: boolean; interactive: boolean;
  onDown: (e: React.PointerEvent, o: EditObj, h?: Drag['handle']) => void;
  onMove: (e: React.PointerEvent) => void;
  onUp: () => void;
  onDouble: () => void;
  onText: (t: string, h: number) => void;
  onTextDone: () => void;
  onHeight: (h: number) => void;
}) {
  const style: React.CSSProperties = {
    left: o.x * cssW, top: o.y * cssH, width: Math.max(2, o.w * cssW), height: Math.max(2, o.h * cssH),
    pointerEvents: interactive ? 'auto' : 'none', touchAction: 'none',
  };
  const taRef = useRef<HTMLTextAreaElement>(null);
  const divRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (o.type !== 'text') return;
    const el = editing ? taRef.current : divRef.current;
    if (!el) return;
    if (editing) { el.style.height = '0px'; }
    const h = el.scrollHeight / cssH;
    if (editing) el.style.height = '';
    if (Math.abs(h - o.h) > 0.001) onHeight(h);
  });
  useEffect(() => { if (editing) { const t = taRef.current; t?.focus(); const n = t?.value.length || 0; t?.setSelectionRange(n, n); } }, [editing]);

  let body: React.ReactNode = null;
  if (o.type === 'text') {
    const px = o.size * cssH;
    const ts: React.CSSProperties = {
      fontFamily: FONT_CSS[o.font] || FONT_CSS.sans, fontSize: px, lineHeight: 1.25, color: o.color,
      fontWeight: o.bold ? 700 : 400, fontStyle: o.italic ? 'italic' : 'normal', textDecoration: o.underline ? 'underline' : 'none',
      textAlign: o.align, padding: `0 ${px * 0.15}px`, background: o.bg || 'transparent', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
      overflowWrap: 'anywhere',
    };
    body = editing ? (
      <textarea
        ref={taRef}
        value={o.text}
        onChange={e => { const el = e.target; el.style.height = '0px'; const h = el.scrollHeight / cssH; el.style.height = ''; onText(e.target.value, h); }}
        onBlur={onTextDone}
        onPointerDown={e => e.stopPropagation()}
        placeholder="Type here"
        rows={1}
        className="block w-full h-full resize-none border-0 outline-none m-0 overflow-hidden placeholder:text-slate-400"
        style={{ ...ts, background: o.bg || 'rgba(255,255,255,0.55)' }}
        aria-label="Text"
      />
    ) : (
      <div ref={divRef} style={ts} className="select-none">{o.text || ' '}</div>
    );
    style.height = 'auto';
    style.minHeight = Math.max(2, o.h * cssH);
  } else if (o.type === 'draw') {
    body = (
      <svg className="w-full h-full overflow-visible" viewBox="0 0 1000 1000" preserveAspectRatio="none">
        {o.strokes.map((s, i) => (
          <polyline key={i} points={pairs(s).map(([x, y]) => `${x * 1000},${y * 1000}`).join(' ')} fill="none" stroke={o.color}
            strokeWidth={Math.max(1, o.width * cssW)} vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
        ))}
      </svg>
    );
  } else if (o.type === 'image') {
    body = <img src={o.src} alt="" draggable={false} className="w-full h-full select-none" style={{ opacity: o.opacity ?? 1, objectFit: 'fill' }} />;
  } else if (o.type === 'highlight') {
    body = <div className="w-full h-full" style={{ background: o.color, opacity: 0.45, mixBlendMode: 'multiply' }} />;
  } else if (o.type === 'whiteout') {
    body = <div className="w-full h-full" style={{ background: o.color || '#fff', outline: selected ? 'none' : '1px dashed rgba(148,163,184,0.6)' }} />;
  } else if (o.type === 'rect' || o.type === 'ellipse') {
    body = <div className="w-full h-full" style={{ border: `${Math.max(1, o.width * cssW)}px solid ${o.stroke}`, background: o.fill || 'transparent', borderRadius: o.type === 'ellipse' ? '50%' : 0, boxSizing: 'border-box' }} />;
  } else if (o.type === 'line') {
    const w = Math.max(2, o.w * cssW); const h = Math.max(2, o.h * cssH);
    const sw = Math.max(1, o.width * cssW);
    const a = { x: 0, y: o.dir === 0 ? 0 : h }; const b = { x: w, y: o.dir === 0 ? h : 0 };
    const [p1, p2] = o.rev ? [b, a] : [a, b];
    const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x); const L = sw * 4;
    body = (
      <svg className="w-full h-full overflow-visible" viewBox={`0 0 ${w} ${h}`}>
        <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={o.color} strokeWidth={sw} strokeLinecap="round" />
        {o.arrow && <polygon fill={o.color} points={`${p2.x},${p2.y} ${p2.x - L * Math.cos(ang - 0.45)},${p2.y - L * Math.sin(ang - 0.45)} ${p2.x - L * Math.cos(ang + 0.45)},${p2.y - L * Math.sin(ang + 0.45)}`} />}
      </svg>
    );
  }

  const handles: Drag['handle'][] = o.type === 'text' ? ['l', 'r', 'br'] : ['tl', 'tr', 'bl', 'br'];
  return (
    <div
      className="absolute"
      style={style}
      onPointerDown={e => onDown(e, o)}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onDoubleClick={onDouble}
    >
      {body}
      {selected && interactive && (
        <>
          <div className="absolute -inset-1 border-2 border-navy/70 border-dashed rounded pointer-events-none" />
          {handles.map(hd => (
            <span
              key={hd}
              onPointerDown={e => onDown(e, o, hd)}
              onPointerMove={onMove}
              onPointerUp={onUp}
              className="absolute w-4 h-4 rounded-full bg-white border-2 border-navy shadow"
              style={{
                touchAction: 'none',
                cursor: hd === 'l' || hd === 'r' ? 'ew-resize' : hd === 'tl' || hd === 'br' ? 'nwse-resize' : 'nesw-resize',
                left: hd.includes('l') ? -10 : hd.includes('r') ? undefined : undefined,
                right: hd.includes('r') ? -10 : undefined,
                top: hd === 'l' || hd === 'r' ? 'calc(50% - 8px)' : hd.startsWith('t') ? -10 : undefined,
                bottom: hd.startsWith('b') ? -10 : undefined,
              }}
            />
          ))}
          {o.type === 'text' && !editing && (
            <button
              type="button"
              onPointerDown={e => e.stopPropagation()}
              onClick={onDouble}
              className="absolute -top-9 left-0 h-7 px-2.5 rounded-lg bg-navy text-white text-[11px] font-semibold shadow whitespace-nowrap"
            >
              Edit text
            </button>
          )}
        </>
      )}
    </div>
  );
}

/* ---------------- signature pad ---------------- */
function SignaturePad({ color, onCancel, onUse }: { color: string; onCancel: () => void; onUse: (src: string, w: number, h: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);
  const [ink, setInk] = useState(color === '#FFFFFF' ? '#000080' : color);
  const [mode, setMode] = useState<'draw' | 'type'>('draw');
  const [typed, setTyped] = useState('');

  useEffect(() => {
    const c = ref.current; if (!c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const r = c.getBoundingClientRect();
    c.width = r.width * dpr; c.height = r.height * dpr;
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 2.6;
  }, [mode]);

  const pos = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const down = (e: React.PointerEvent) => { e.preventDefault(); ref.current!.setPointerCapture(e.pointerId); drawing.current = true; const ctx = ref.current!.getContext('2d')!; ctx.strokeStyle = ink; const p = pos(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + 0.1, p.y + 0.1); ctx.stroke(); setEmpty(false); };
  const move = (e: React.PointerEvent) => { if (!drawing.current) return; const ctx = ref.current!.getContext('2d')!; const p = pos(e); ctx.lineTo(p.x, p.y); ctx.stroke(); };
  const up = () => { drawing.current = false; };
  const clear = () => { const c = ref.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); setEmpty(true); };

  const use = () => {
    let src: HTMLCanvasElement;
    if (mode === 'type') {
      if (!typed.trim()) return;
      const px = 96;
      const probe = document.createElement('canvas').getContext('2d')!;
      probe.font = `400 ${px}px ${FONT_CSS.hand}`;
      const w = Math.ceil(probe.measureText(typed).width + px * 0.4);
      src = document.createElement('canvas'); src.width = w; src.height = Math.ceil(px * 1.5);
      const ctx = src.getContext('2d')!; ctx.font = `400 ${px}px ${FONT_CSS.hand}`; ctx.fillStyle = ink; ctx.fillText(typed, px * 0.2, px * 1.1);
    } else {
      if (empty) return;
      src = ref.current!;
    }
    // trim transparent edges
    const ctx = src.getContext('2d')!;
    const { width, height } = src;
    const data = ctx.getImageData(0, 0, width, height).data;
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    }
    if (maxX < 0) return;
    const pad = 6;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad); maxX = Math.min(width - 1, maxX + pad); maxY = Math.min(height - 1, maxY + pad);
    const out = document.createElement('canvas');
    out.width = maxX - minX + 1; out.height = maxY - minY + 1;
    out.getContext('2d')!.drawImage(src, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
    onUse(out.toDataURL('image/png'), out.width, out.height);
  };

  return (
    <div className="fixed inset-0 z-[1101] bg-slate-900/55 flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="Add signature">
      <div className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <p className="font-bold text-navy">Add signature</p>
          <button type="button" onClick={onCancel} className="w-9 h-9 rounded-lg flex items-center justify-center text-navy hover:bg-surface-muted" aria-label="Close"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex gap-1 p-1 bg-surface-muted rounded-xl">
          {(['draw', 'type'] as const).map(m => (
            <button key={m} type="button" onClick={() => setMode(m)} className={`flex-1 h-9 rounded-lg text-sm font-semibold ${mode === m ? 'bg-white text-navy shadow-sm' : 'text-slate-500'}`}>{m === 'draw' ? 'Draw' : 'Type'}</button>
          ))}
        </div>
        {mode === 'draw' ? (
          <canvas
            ref={ref}
            className="w-full h-44 rounded-xl border border-dashed border-line-strong bg-white"
            style={{ touchAction: 'none' }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
          />
        ) : (
          <div className="space-y-2">
            <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="Type your name" className="input-field" autoFocus aria-label="Your name" />
            <div className="h-24 rounded-xl border border-dashed border-line-strong flex items-center justify-center text-4xl truncate px-3" style={{ fontFamily: FONT_CSS.hand, color: ink }}>{typed || 'Signature'}</div>
          </div>
        )}
        <div className="flex items-center gap-2">
          {['#000000', '#000080', '#1D4ED8'].map(c => (
            <button key={c} type="button" onClick={() => setInk(c)} className={`w-7 h-7 rounded-full ${ink === c ? 'ring-2 ring-navy ring-offset-2' : ''}`} style={{ background: c }} aria-label={`Ink ${c}`} />
          ))}
          <div className="flex-1" />
          {mode === 'draw' && <button type="button" onClick={clear} className="btn-outline min-h-10 px-4">Clear</button>}
          <button type="button" onClick={use} disabled={mode === 'draw' ? empty : !typed.trim()} className="btn-primary min-h-10 px-5">Use</button>
        </div>
      </div>
    </div>
  );
}

/* ---------------- image cropper ---------------- */
type CropBox = { x: number; y: number; w: number; h: number };
const RATIOS: [string, number | null][] = [['Free', null], ['Square', 1], ['Passport', 35 / 45], ['3:4', 3 / 4], ['4:3', 4 / 3], ['16:9', 16 / 9]];

function ImageCropper({ src, onCancel, onApply }: { src: string; onCancel: () => void; onApply: (src: string, crop: CropBox) => void }) {
  const [crop, setCrop] = useState<CropBox>({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
  const [ratio, setRatio] = useState<number | null>(null);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [view, setView] = useState({ w: 300, h: 300 });
  const areaRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: 'move' | 'tl' | 'tr' | 'bl' | 'br' | 'new'; sx: number; sy: number; orig: CropBox } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { void loadImage(src).then(img => setNat({ w: img.naturalWidth, h: img.naturalHeight })).catch(() => onCancel()); }, [src, onCancel]);
  useLayoutEffect(() => {
    const fit = () => {
      const el = areaRef.current; if (!el || !nat) return;
      const aw = el.clientWidth - 32; const ah = el.clientHeight - 32;
      const k = Math.min(aw / nat.w, ah / nat.h);
      setView({ w: Math.max(50, nat.w * k), h: Math.max(50, nat.h * k) });
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [nat]);

  /** apply an aspect ratio (in image pixels) to a crop box, centred on its old centre */
  const withRatio = (c: CropBox, r: number | null): CropBox => {
    if (!r || !nat) return c;
    const imgR = nat.w / nat.h;
    const rn = r / imgR; // ratio in normalised units (w/h)
    let w = c.w; let h = w / rn;
    if (h > 1) { h = 1; w = h * rn; }
    if (w > 1) { w = 1; h = w / rn; }
    const cx = c.x + c.w / 2; const cy = c.y + c.h / 2;
    return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
  };
  const pickRatio = (r: number | null) => { setRatio(r); if (r) setCrop(c => withRatio(c.w < 0.05 ? { x: 0, y: 0, w: 1, h: 1 } : { ...c, w: Math.max(c.w, 0.3) }, r)); };

  const pos = (e: React.PointerEvent) => { const r = boxRef.current!.getBoundingClientRect(); return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1) }; };
  const start = (e: React.PointerEvent, mode: 'move' | 'tl' | 'tr' | 'bl' | 'br' | 'new') => {
    e.preventDefault(); e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    const p = pos(e);
    drag.current = { mode, sx: p.x, sy: p.y, orig: mode === 'new' ? { x: p.x, y: p.y, w: 0, h: 0 } : crop };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const p = pos(e); const dx = p.x - d.sx; const dy = p.y - d.sy; const o = d.orig;
    let c: CropBox;
    if (d.mode === 'move') c = { ...o, x: clamp(o.x + dx, 0, 1 - o.w), y: clamp(o.y + dy, 0, 1 - o.h) };
    else if (d.mode === 'new') c = { x: Math.min(d.sx, p.x), y: Math.min(d.sy, p.y), w: Math.abs(dx), h: Math.abs(dy) };
    else {
      let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
      if (d.mode.includes('l')) x1 = clamp(o.x + dx, 0, x2 - 0.03); else x2 = clamp(x2 + dx, x1 + 0.03, 1);
      if (d.mode.includes('t')) y1 = clamp(o.y + dy, 0, y2 - 0.03); else y2 = clamp(y2 + dy, y1 + 0.03, 1);
      c = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
      if (ratio && nat) {
        const rn = ratio / (nat.w / nat.h);
        const h = c.w / rn;
        if (d.mode.includes('t')) c = { ...c, y: Math.max(0, y2 - h), h: Math.min(h, y2) };
        else c = { ...c, h: Math.min(h, 1 - c.y) };
        c.w = c.h * rn;
        if (d.mode.includes('l')) c.x = x2 - c.w;
      }
    }
    if (d.mode === 'new' && ratio) c = withRatio({ ...c, w: Math.max(c.w, 0.05) }, ratio);
    setCrop(c);
  };
  const end = () => {
    const d = drag.current; drag.current = null;
    if (d?.mode === 'new' && (crop.w < 0.03 || crop.h < 0.03)) setCrop(d.orig.w ? d.orig : { x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
  };

  const apply = async () => {
    if (!nat) return;
    setBusy(true);
    try {
      const img = await loadImage(src);
      const sx = Math.round(crop.x * nat.w); const sy = Math.round(crop.y * nat.h);
      const sw = Math.max(1, Math.round(crop.w * nat.w)); const sh = Math.max(1, Math.round(crop.h * nat.h));
      const c = document.createElement('canvas'); c.width = sw; c.height = sh;
      c.getContext('2d')!.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      const isPng = /^data:image\/png/i.test(src);
      onApply(c.toDataURL(isPng ? 'image/png' : 'image/jpeg', 0.92), { x: sx / nat.w, y: sy / nat.h, w: sw / nat.w, h: sh / nat.h });
    } finally { setBusy(false); }
  };

  const handle = (m: 'tl' | 'tr' | 'bl' | 'br') => (
    <span
      onPointerDown={e => start(e, m)} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
      className="absolute w-6 h-6 -m-3 rounded-full bg-white border-2 border-navy shadow"
      style={{ touchAction: 'none', left: m.includes('l') ? 0 : '100%', top: m.includes('t') ? 0 : '100%', cursor: m === 'tl' || m === 'br' ? 'nwse-resize' : 'nesw-resize' }}
    />
  );

  return (
    <div className="fixed inset-0 z-[1101] flex flex-col bg-slate-900" role="dialog" aria-modal="true" aria-label="Crop image">
      <div className="flex items-center gap-2 px-3 h-14 bg-white border-b border-line shrink-0">
        <button type="button" onClick={onCancel} className="w-10 h-10 rounded-xl flex items-center justify-center text-navy hover:bg-surface-muted" aria-label="Cancel crop"><X className="w-5 h-5" /></button>
        <p className="flex-1 font-bold text-navy">Crop image</p>
        <button type="button" onClick={() => { setRatio(null); setCrop({ x: 0, y: 0, w: 1, h: 1 }); }} className="btn-outline min-h-10 px-3">Reset</button>
        <button type="button" onClick={() => void apply()} disabled={busy || !nat} className="btn-primary min-h-10 px-4"><Check className="w-4 h-4" /> Apply</button>
      </div>
      <div ref={areaRef} className="flex-1 flex items-center justify-center overflow-hidden p-4">
        {nat && (
          <div ref={boxRef} className="relative select-none" style={{ width: view.w, height: view.h, touchAction: 'none' }}
            onPointerDown={e => start(e, 'new')} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
            <img src={src} alt="" draggable={false} className="w-full h-full block pointer-events-none" />
            {/* dim outside the crop */}
            <div className="absolute inset-0 pointer-events-none" style={{ background: 'rgba(15,23,42,.55)', clipPath: `polygon(0 0,100% 0,100% 100%,0 100%,0 0,${crop.x * 100}% ${crop.y * 100}%,${crop.x * 100}% ${(crop.y + crop.h) * 100}%,${(crop.x + crop.w) * 100}% ${(crop.y + crop.h) * 100}%,${(crop.x + crop.w) * 100}% ${crop.y * 100}%,${crop.x * 100}% ${crop.y * 100}%)` }} />
            <div
              className="absolute border-2 border-white"
              style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%`, cursor: 'move', touchAction: 'none', boxShadow: '0 0 0 1px rgba(0,0,128,.6)' }}
              onPointerDown={e => start(e, 'move')} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
            >
              <div className="absolute inset-0 pointer-events-none" style={{ backgroundImage: 'linear-gradient(to right, transparent 33.2%, rgba(255,255,255,.5) 33.3%, transparent 33.4%, transparent 66.5%, rgba(255,255,255,.5) 66.6%, transparent 66.7%), linear-gradient(to bottom, transparent 33.2%, rgba(255,255,255,.5) 33.3%, transparent 33.4%, transparent 66.5%, rgba(255,255,255,.5) 66.6%, transparent 66.7%)' }} />
              {handle('tl')}{handle('tr')}{handle('bl')}{handle('br')}
            </div>
          </div>
        )}
      </div>
      <div className="bg-white border-t border-line shrink-0">
        <div className="flex items-center gap-1.5 px-3 py-2 overflow-x-auto no-scrollbar">
          {RATIOS.map(([label, r]) => (
            <button key={label} type="button" onClick={() => pickRatio(r)} className={`shrink-0 h-9 px-3 rounded-lg text-xs font-semibold border ${ratio === r ? 'bg-navy text-white border-navy' : 'border-line text-navy hover:bg-surface-muted'}`}>{label}</button>
          ))}
          {nat && <span className="shrink-0 ml-auto text-[11px] text-slate-500 tabular">{Math.round(crop.w * nat.w)} × {Math.round(crop.h * nat.h)} px</span>}
        </div>
      </div>
    </div>
  );
}
