/**
 * Full-screen canvas editor for Edit Image (same feel as the Edit PDF editor).
 * Tabs: Crop, Rotate, Resize, Adjust, Filters, Text, Draw, Blur, Watermark,
 * Logo, Background, Border. Live preview renders on a small copy; the page
 * exports from the full-size image with the same pipeline.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight, Bold, Check, Circle, Copy, Crop, Droplets, Eraser, FlipHorizontal2, FlipVertical2, Frame, Grid3x3,
  Highlighter, Image as ImageIcon, Italic, Lock, LockOpen, Minus, MousePointer2, Paintbrush, PenLine, Plus, Redo2,
  RotateCcw, RotateCw, Scaling, SlidersHorizontal, Sparkles, Square, Stamp, Trash2, Type, Undo2, Wand2, X, ZoomIn, ZoomOut,
  AlignLeft, AlignCenter, AlignRight, BringToFront, Eye,
} from 'lucide-react';
import {
  CROP_RATIOS, DEFAULT_ADJ, DEFAULT_STATE, FILTERS, SIZE_PRESETS, aspectCrop, clamp, contentSize, cropRect,
  fitBox, normRot, outputSize, resizeDims, straightenSize, rotatedSize, uid,
  type Adjust, type Box, type FilterName, type ImgFont, type ImgObj, type ImgState, type ImgTextObj, type WmPos,
} from '../../utils/tools/editImageModel';
import { geoStage, loadImage, measureTextH, pickColor, renderImage, scaleTo, IMG_FONT_CSS, type Src } from '../../utils/tools/editImage';

export type Tab = 'select' | 'crop' | 'rotate' | 'resize' | 'adjust' | 'filters' | 'text' | 'draw' | 'blur' | 'watermark' | 'logo' | 'background' | 'border';
type DrawMode = 'pen' | 'marker' | 'rect' | 'ellipse' | 'arrow' | 'line';
type BlurMode = 'blur' | 'pixelate';

const COLORS = ['#000000', '#FFFFFF', '#000080', '#1D4ED8', '#DC2626', '#15803D', '#E87516', '#FACC15', '#7C3AED'];
const TABS: { id: Tab; label: string; icon: any }[] = [
  { id: 'select', label: 'Select', icon: MousePointer2 },
  { id: 'crop', label: 'Crop', icon: Crop },
  { id: 'rotate', label: 'Rotate', icon: RotateCw },
  { id: 'resize', label: 'Resize', icon: Scaling },
  { id: 'adjust', label: 'Adjust', icon: SlidersHorizontal },
  { id: 'filters', label: 'Filters', icon: Sparkles },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'draw', label: 'Draw', icon: PenLine },
  { id: 'blur', label: 'Blur', icon: Droplets },
  { id: 'watermark', label: 'Watermark', icon: Stamp },
  { id: 'logo', label: 'Logo', icon: ImageIcon },
  { id: 'background', label: 'Background', icon: Wand2 },
  { id: 'border', label: 'Border', icon: Frame },
];

interface Props {
  full: HTMLCanvasElement;
  name: string;
  state: ImgState;
  logos: Map<string, Src>;
  startTab?: Tab;
  onClose: (state: ImgState) => void;
}

interface Drag {
  kind: 'move' | 'resize' | 'create' | 'pen' | 'crop-move' | 'crop-resize' | 'rotate';
  id?: string; handle?: string;
  sx: number; sy: number;
  orig?: Box; box?: Box; points?: number[]; moved?: boolean; baseSize?: number;
}

export default function ImageCanvasEditor({ full, name, state: initial, logos, startTab = 'select', onClose }: Props) {
  const [s, setS] = useState<ImgState>(initial);
  const [tab, setTab] = useState<Tab>(startTab);
  const [selected, setSelected] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [color, setColor] = useState('#FFFFFF');
  const [drawColor, setDrawColor] = useState('#DC2626');
  const [drawMode, setDrawMode] = useState<DrawMode>('pen');
  const [penW, setPenW] = useState(0.006);
  const [blurMode, setBlurMode] = useState<BlurMode>('blur');
  const [blurAmt, setBlurAmt] = useState(60);
  const [ratio, setRatio] = useState<string>('free');
  const [lock, setLock] = useState(true);
  const [pickKey, setPickKey] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState({ w: 340, h: 360 });
  const [compare, setCompare] = useState(false);
  const [live, setLive] = useState<{ box?: Box; points?: number[]; end?: { x: number; y: number } } | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [, force] = useState(0);
  const colorRef = useRef(color);
  const drawColorRef = useRef(drawColor);
  const drawModeRef = useRef(drawMode);
  const penWRef = useRef(penW);
  colorRef.current = color;
  drawColorRef.current = drawColor;
  drawModeRef.current = drawMode;
  penWRef.current = penW;
  const past = useRef<ImgState[]>([]);
  const future = useRef<ImgState[]>([]);
  const snap = useRef<ImgState | null>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const logoInput = useRef<HTMLInputElement>(null);

  /* ---------- preview base ---------- */
  const preview = useMemo(() => scaleTo(full, 1400), [full]);
  const k = preview.width / full.width;

  /* ---------- history ---------- */
  const commit = useCallback((next: ImgState) => {
    past.current.push(s);
    if (past.current.length > 80) past.current.shift();
    future.current = [];
    setS(next);
  }, [s]);
  const patch = (p: Partial<ImgState>, record = true) => (record ? commit({ ...s, ...p }) : setS(cur => ({ ...cur, ...p })));
  const begin = () => { if (!snap.current) snap.current = s; };
  const end = () => {
    const b = snap.current; snap.current = null;
    if (b && b !== s) { past.current.push(b); future.current = []; force(n => n + 1); }
  };
  const undo = () => { const p = past.current.pop(); if (!p) return; future.current.push(s); setS(p); setSelected(null); setEditingId(null); force(n => n + 1); };
  const redo = () => { const n = future.current.pop(); if (!n) return; past.current.push(s); setS(n); setSelected(null); setEditingId(null); force(x => x + 1); };
  const setObjs = (fn: (o: ImgObj[]) => ImgObj[], record = true) => patch({ objects: fn(s.objects) }, record);
  const patchObj = (id: string, p: Partial<ImgObj>, record = true) => setObjs(list => list.map(o => (o.id === id ? ({ ...o, ...p } as ImgObj) : o)), record);
  const sel = s.objects.find(o => o.id === selected) || null;

  /* ---------- sizes ---------- */
  const isCrop = tab === 'crop';
  const geoW = useMemo(() => { const r = rotatedSize(preview.width, preview.height, s.rot); return s.angle ? straightenSize(r.w, r.h, s.angle) : r; }, [preview, s.rot, s.angle]);
  const content = useMemo(() => {
    if (s.resize) return { w: Math.max(1, Math.round(s.resize.w * k)), h: Math.max(1, Math.round(s.resize.h * k)) };
    const c = cropRect(geoW.w, geoW.h, s.crop); return { w: c.w, h: c.h };
  }, [geoW, s.crop, s.resize, k]);
  const out = useMemo(() => outputSize(content.w, content.h, s), [content, s]);
  const viewW = isCrop ? geoW.w : out.w;
  const viewH = isCrop ? geoW.h : out.h;
  const fitK = Math.min((area.w - 24) / viewW, (area.h - 24) / viewH, 3);
  const cssW = Math.max(40, Math.round(viewW * fitK * zoom));
  const cssH = Math.max(40, Math.round(viewH * fitK * zoom));
  const off = isCrop ? 0 : out.pad + out.border;
  const ov = isCrop ? { l: 0, t: 0, w: 1, h: 1 } : { l: off / out.w, t: off / out.h, w: content.w / out.w, h: content.h / out.h };
  const ovCssW = cssW * ov.w, ovCssH = cssH * ov.h;
  const fullOut = useMemo(() => { const c = contentSize(full.width, full.height, s); return outputSize(c.w, c.h, s); }, [full, s]);

  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const measure = () => {
      setArea({ w: Math.max(180, el.clientWidth), h: Math.max(200, el.clientHeight) });
    };
    measure();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      ro.observe(el);
    }
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  /* ---------- live render ---------- */
  useEffect(() => {
    let raf = 0;
    raf = requestAnimationFrame(() => {
      const c = canvasRef.current; if (!c) return;
      try {
        const img = compare ? preview : isCrop ? geoStage(preview, s) : renderImage(preview, s, k, 'full', { skipObjects: editingId, logos });
        c.width = img.width; c.height = img.height;
        const x = c.getContext('2d')!; x.clearRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0);
      } catch (err) { console.error("render", err); }
    });
    return () => cancelAnimationFrame(raf);
  }, [s, isCrop, editingId, compare, preview, k, logos]);

  /* ---------- filter thumbnails ---------- */
  useEffect(() => {
    if (tab !== 'filters' || Object.keys(thumbs).length) return;
    let stop = false;
    const tiny = scaleTo(preview, 120);
    (async () => {
      for (const f of Object.keys(FILTERS) as FilterName[]) {
        if (stop) return;
        await new Promise(r => setTimeout(r, 0));
        const c = renderImage(tiny, { ...DEFAULT_STATE, filter: f }, 1, 'content');
        if (!stop) setThumbs(t => ({ ...t, [f]: c.toDataURL('image/jpeg', 0.7) }));
      }
    })();
    return () => { stop = true; };
  }, [tab, preview, thumbs]);

  /* ---------- keys ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { e.preventDefault(); removeSel(); }
      else if (e.key === 'Escape') { setSelected(null); setEditingId(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const switchTab = (t: Tab) => { setTab(t); setSelected(null); setEditingId(null); setPickKey(false); setLive(null); };

  /* ---------- pointer ---------- */
  const norm = (e: { clientX: number; clientY: number }) => {
    const r = overlayRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const cropBox: Box = s.crop || { x: 0, y: 0, w: 1, h: 1 };
  const ratioValue = CROP_RATIOS.find(r => r.id === ratio)?.r ?? null;

  const hit = (p: { x: number; y: number }) => {
    for (let i = s.objects.length - 1; i >= 0; i--) {
      const o = s.objects[i];
      const pad = 0.012;
      if (p.x >= o.x - pad && p.x <= o.x + o.w + pad && p.y >= o.y - pad && p.y <= o.y + o.h + pad) return o;
    }
    return null;
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (editingId) { (document.activeElement as HTMLElement)?.blur?.(); setEditingId(null); }
    const p = norm(e);
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    e.preventDefault();

    if (isCrop) {
      const inside = p.x >= cropBox.x && p.x <= cropBox.x + cropBox.w && p.y >= cropBox.y && p.y <= cropBox.y + cropBox.h;
      if (inside) { begin(); drag.current = { kind: 'crop-move', sx: p.x, sy: p.y, orig: cropBox }; }
      else { begin(); drag.current = { kind: 'crop-resize', handle: 'new', sx: p.x, sy: p.y, orig: cropBox }; }
      return;
    }
    if (pickKey) {
      const base = renderImage(preview, { ...s, bg: { ...s.bg, remove: false, fill: null }, objects: [], watermark: { ...s.watermark, enabled: false } }, k, 'content');
      const c = pickColor(base, p.x, p.y);
      patch({ bg: { ...s.bg, remove: true, key: c } });
      setPickKey(false);
      return;
    }
    const drawing = tab === 'draw' && (drawMode === 'pen' || drawMode === 'marker');
    const creating = (tab === 'draw') || tab === 'blur' || tab === 'text';
    const o = drawing ? null : hit(p);
    if (o && (tab !== 'blur' || o.type === 'blur' || o.type === 'pixelate')) {
      setSelected(o.id);
      begin();
      drag.current = { kind: 'move', id: o.id, sx: p.x, sy: p.y, orig: { x: o.x, y: o.y, w: o.w, h: o.h } };
      return;
    }
    setSelected(null);
    if (!creating) return;
    if (tab === 'text') {
      const size = 0.06;
      const activeColor = colorRef.current;
      const t: ImgTextObj = { id: uid('t'), type: 'text', x: clamp(p.x - 0.2, 0, 0.6), y: clamp(p.y - size / 2, 0, 0.95), w: 0.4, h: size * 1.45, text: '', size, color: activeColor, font: 'sans', align: 'center', bold: true, shadow: activeColor === '#FFFFFF' };
      commit({ ...s, objects: [...s.objects, t] });
      setSelected(t.id); setEditingId(t.id);
      return;
    }
    if (drawing) { drag.current = { kind: 'pen', sx: p.x, sy: p.y, points: [p.x, p.y] }; setLive({ points: [p.x, p.y] }); return; }
    const startBox = { x: p.x, y: p.y, w: 0, h: 0 };
    drag.current = { kind: 'create', sx: p.x, sy: p.y, box: startBox };
    setLive({ box: startBox, end: p });
  };

  const onHandleDown = (e: React.PointerEvent, handle: string) => {
    e.stopPropagation(); e.preventDefault();
    const p = norm(e);
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    begin();
    if (isCrop) { drag.current = { kind: 'crop-resize', handle, sx: p.x, sy: p.y, orig: cropBox }; return; }
    if (!sel) return;
    if (handle === 'rot') { drag.current = { kind: 'rotate', id: sel.id, handle, sx: p.x, sy: p.y, orig: { x: sel.x, y: sel.y, w: sel.w, h: sel.h } }; return; }
    drag.current = { kind: 'resize', id: sel.id, handle, sx: p.x, sy: p.y, orig: { x: sel.x, y: sel.y, w: sel.w, h: sel.h }, baseSize: sel.type === 'text' ? sel.size : undefined };
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const p = norm(e);
    const dx = p.x - d.sx, dy = p.y - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 0.003) d.moved = true;
    const aspectPx = geoW.w / geoW.h; // crop ratio in normalised units: h = w * aspectPx / r
    if (d.kind === 'crop-move' && d.orig) { patch({ crop: fitBox({ ...d.orig, x: d.orig.x + dx, y: d.orig.y + dy }) }, false); return; }
    if (d.kind === 'crop-resize' && d.orig) {
      let b: Box;
      if (d.handle === 'new') b = { x: Math.min(d.sx, p.x), y: Math.min(d.sy, p.y), w: Math.abs(dx), h: Math.abs(dy) };
      else {
        const g = d.orig; let { x, y, w, h } = g; const hd = d.handle!;
        if (hd.includes('r')) w = g.w + dx;
        if (hd.includes('l')) { w = g.w - dx; x = g.x + dx; }
        if (hd.includes('b')) h = g.h + dy;
        if (hd.includes('t')) { h = g.h - dy; y = g.y + dy; }
        b = { x, y, w, h };
      }
      if (ratioValue) { const nh = (b.w * aspectPx) / ratioValue; if (d.handle?.includes('t')) b.y = b.y + b.h - nh; b.h = nh; }
      if (b.w < 0.03 || b.h < 0.03) return;
      patch({ crop: fitBox(b) }, false);
      return;
    }
    if (d.kind === 'pen') { d.points!.push(p.x, p.y); setLive({ points: d.points!.slice() }); return; }
    if (d.kind === 'create') {
      const box = { x: Math.min(d.sx, p.x), y: Math.min(d.sy, p.y), w: Math.abs(dx), h: Math.abs(dy) };
      d.box = box;
      setLive({ box, end: p });
      return;
    }
    const o = s.objects.find(x => x.id === d.id); if (!o || !d.orig) return;
    const g = d.orig;
    if (d.kind === 'rotate' && o.type === 'text') {
      // angle from the box centre to the finger, in real pixels (snaps to 0 / ±90 / 180 within 4°)
      const cx = (g.x + g.w / 2) * content.w, cy = (g.y + g.h / 2) * content.h;
      let deg = (Math.atan2(p.y * content.h - cy, p.x * content.w - cx) * 180) / Math.PI + 90;
      deg = ((deg + 540) % 360) - 180;
      for (const snap of [-180, -90, 0, 90, 180]) if (Math.abs(deg - snap) < 4) deg = snap === -180 ? 180 : snap;
      patchObj(o.id, { angle: Math.round(deg) } as Partial<ImgTextObj>, false);
      return;
    }
    if (d.kind === 'move') { patchObj(o.id, { x: clamp(g.x + dx, -g.w * 0.8, 1 - g.w * 0.2), y: clamp(g.y + dy, -g.h * 0.8, 1 - g.h * 0.2) }, false); return; }
    let { x, y, w, h } = g; const hd = d.handle!;
    if (hd.includes('r')) w = Math.max(0.02, g.w + dx);
    if (hd.includes('l')) { w = Math.max(0.02, g.w - dx); x = g.x + g.w - w; }
    if (hd.includes('b')) h = Math.max(0.01, g.h + dy);
    if (hd.includes('t')) { h = Math.max(0.01, g.h - dy); y = g.y + g.h - h; }
    const keepRatio = o.type === 'image' || o.type === 'draw';
    if (keepRatio) { h = w * (g.h / g.w); if (hd.includes('t')) y = g.y + g.h - h; }
    if (o.type === 'text') {
      const kk = w / g.w;
      const size = clamp((d.baseSize || o.size) * kk, 0.01, 0.6);
      const t = { ...o, x, w, size };
      patchObj(o.id, { x, w, size, h: measureTextH(t, content.w, content.h) } as Partial<ImgTextObj>, false);
      return;
    }
    patchObj(o.id, { x, y, w, h }, false);
  };

  const onUp = () => {
    const d = drag.current; drag.current = null;
    if (!d) return;
    if (d.kind === 'pen') {
      setLive(null);
      const pts = d.points!; if (pts.length < 2) return;
      let minX = 1, minY = 1, maxX = 0, maxY = 0;
      for (let i = 0; i < pts.length; i += 2) { minX = Math.min(minX, pts[i]); maxX = Math.max(maxX, pts[i]); minY = Math.min(minY, pts[i + 1]); maxY = Math.max(maxY, pts[i + 1]); }
      const activePenW = penWRef.current;
      const activeColor = drawColorRef.current;
      const pad = activePenW * 0.6;
      const bx = minX - pad, by = minY - pad * (content.w / content.h), bw = Math.max(0.01, maxX - minX + 2 * pad), bh = Math.max(0.01, maxY - minY + 2 * pad * (content.w / content.h));
      const rel: number[] = [];
      for (let i = 0; i < pts.length; i += 2) rel.push((pts[i] - bx) / bw, (pts[i + 1] - by) / bh);
      const marker = drawModeRef.current === 'marker';
      commit({ ...s, objects: [...s.objects, { id: uid('d'), type: 'draw', x: bx, y: by, w: bw, h: bh, strokes: [rel], color: activeColor, width: marker ? activePenW * 3 : activePenW, marker }] });
      setSelected(null);
      return;
    }
    if (d.kind === 'create') {
      const box = d.box; setLive(null);
      if (!box) return;
      let { x, y, w, h } = box;
      const tap = w < 0.015 && h < 0.015;
      if (tab === 'blur') {
        if (tap) { w = 0.3; h = 0.15; x = clamp(x - 0.15, 0, 0.7); y = clamp(y - 0.075, 0, 0.85); }
        const o: ImgObj = { id: uid('b'), type: blurMode, x, y, w, h, amount: blurAmt };
        commit({ ...s, objects: [...s.objects, o] }); setSelected(o.id);
        return;
      }
      const mode = drawModeRef.current;
      const activeColor = drawColorRef.current;
      const activePenW = penWRef.current;
      if (tap) { w = 0.25; h = mode === 'line' || mode === 'arrow' ? 0.002 : 0.15; }
      let o: ImgObj;
      if (mode === 'rect' || mode === 'ellipse') o = { id: uid('s'), type: mode, x, y, w, h, stroke: activeColor, width: activePenW };
      else {
        const startLeft = d.sx <= x + 1e-9;
        const dir: 0 | 1 = (startLeft === (d.sy <= y + 1e-9)) ? 0 : 1;
        o = { id: uid('l'), type: mode === 'arrow' ? 'arrow' : 'line', x, y, w: Math.max(w, 0.002), h: Math.max(h, 0.002), dir, rev: !startLeft, color: activeColor, width: activePenW };
      }
      commit({ ...s, objects: [...s.objects, o] });
      setSelected(null);
      return;
    }
    if (d.moved) end(); else snap.current = null;
  };

  /* ---------- actions ---------- */
  const removeSel = () => { if (!selected) return; setObjs(list => list.filter(o => o.id !== selected)); setSelected(null); setEditingId(null); };
  const duplicateSel = () => { if (!sel) return; const c = { ...sel, id: uid('c'), x: Math.min(sel.x + 0.03, 0.9), y: Math.min(sel.y + 0.03, 0.9) } as ImgObj; setObjs(l => [...l, c]); setSelected(c.id); };
  const toFront = () => { if (!sel) return; setObjs(l => [...l.filter(o => o.id !== sel.id), sel]); };
  const rotate = (deg: number) => {
    // keep crop meaning: rotate the crop box with the image
    const c = s.crop; let crop = c;
    if (c && !s.angle) crop = deg > 0 ? { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w } : { x: c.y, y: 1 - c.x - c.w, w: c.h, h: c.w };
    else if (c) crop = null;
    const resize = s.resize ? { w: s.resize.h, h: s.resize.w } : null;
    commit({ ...s, rot: normRot(s.rot + deg), crop, resize });
  };
  const flip = (axis: 'h' | 'v') => {
    const c = s.crop;
    const crop = c ? (axis === 'h' ? { ...c, x: 1 - c.x - c.w } : { ...c, y: 1 - c.y - c.h }) : null;
    commit({ ...s, flipH: axis === 'h' ? !s.flipH : s.flipH, flipV: axis === 'v' ? !s.flipV : s.flipV, crop });
  };
  const setRatioChip = (id: string) => {
    setRatio(id);
    const r = CROP_RATIOS.find(x => x.id === id)?.r;
    if (r) commit({ ...s, crop: aspectCrop(geoW.w, geoW.h, r), resize: null });
  };
  const onPickLogo = async (files: FileList | null) => {
    const f = files?.[0]; if (logoInput.current) logoInput.current.value = '';
    if (!f) return;
    try {
      const url = URL.createObjectURL(f);
      const img = await loadImage(url); URL.revokeObjectURL(url);
      const c = scaleTo(img, 1600);
      const src = c.toDataURL('image/png');
      logos.set(src, c);
      const w = 0.28; const h = (w * content.w * (c.height / c.width)) / content.h;
      const o: ImgObj = { id: uid('i'), type: 'image', src, x: 0.97 - w, y: 0.03, w, h: Math.min(h, 0.9), opacity: 1 };
      commit({ ...s, objects: [...s.objects, o] });
      setSelected(o.id);
    } catch { /* ignore bad file */ }
  };

  const objTypeLabel = sel ? ({ text: 'Text', image: 'Logo', draw: 'Drawing', rect: 'Box', ellipse: 'Circle', line: 'Line', arrow: 'Arrow', highlight: 'Highlight', blur: 'Blur box', pixelate: 'Pixel box' } as Record<string, string>)[sel.type] : '';

  /* ---------- panels ---------- */

  const setAdj = (key: keyof Adjust, v: number) => setS(cur => ({ ...cur, adj: { ...cur.adj, [key]: v } }));
  const setWm = (p: Partial<ImgState['watermark']>, record = true) => patch({ watermark: { ...s.watermark, ...p } }, record);
  const setBg = (p: Partial<ImgState['bg']>, record = true) => patch({ bg: { ...s.bg, ...p } }, record);

  const resizeBase = useMemo(() => {
    const r = rotatedSize(full.width, full.height, s.rot);
    const g = s.angle ? straightenSize(r.w, r.h, s.angle) : r;
    return cropRect(g.w, g.h, s.crop);
  }, [full, s.rot, s.angle, s.crop]);
  const curSize = s.resize || { w: resizeBase.w, h: resizeBase.h };
  const setResize = (w: number | null, h: number | null) => {
    let nw = w ?? curSize.w, nh = h ?? curSize.h;
    if (lock && w) nh = resizeDims(resizeBase.w, resizeBase.h, w, null, true).h;
    else if (lock && h) nw = resizeDims(resizeBase.w, resizeBase.h, null, h, true).w;
    nw = clamp(Math.round(nw), 1, 12000); nh = clamp(Math.round(nh), 1, 12000);
    commit({ ...s, resize: nw === resizeBase.w && nh === resizeBase.h ? null : { w: nw, h: nh } });
  };

  const panel = (() => {
    switch (tab) {
      case 'select': return (
        <span className="text-[11px] text-slate-500 shrink-0">{s.objects.length ? 'Tap any text, logo, drawing or box to move, resize or delete it' : 'Nothing added yet. Use Text, Draw, Blur or Logo'}</span>
      );
      case 'crop': return (
        <>
          {CROP_RATIOS.map(r => <Chip key={r.id} active={ratio === r.id} onClick={() => setRatioChip(r.id)}>{r.label}</Chip>)}
          <Sep />
          <Chip onClick={() => { commit({ ...s, crop: null }); setRatio('free'); }} disabled={!s.crop}>Reset</Chip>
          <span className="text-[11px] text-slate-500 shrink-0">Drag the box or its corners</span>
        </>
      );
      case 'rotate': return (
        <>
          <Chip onClick={() => rotate(-90)}><RotateCcw className="w-4 h-4" />Left</Chip>
          <Chip onClick={() => rotate(90)}><RotateCw className="w-4 h-4" />Right</Chip>
          <Chip active={s.flipH} onClick={() => flip('h')}><FlipHorizontal2 className="w-4 h-4" />Flip H</Chip>
          <Chip active={s.flipV} onClick={() => flip('v')}><FlipVertical2 className="w-4 h-4" />Flip V</Chip>
          <Sep />
          <Slider onStart={begin} onEnd={end} label="Straighten" value={s.angle} min={-45} max={45} step={0.5} suffix="°" onChange={v => setS(c => ({ ...c, angle: v, crop: null }))} />
        </>
      );
      case 'resize': return (
        <>
          <label className="flex items-center gap-1.5 shrink-0 text-xs font-semibold text-navy">W
            <input type="number" min={1} max={12000} value={curSize.w} onChange={e => setResize(Number(e.target.value) || 1, null)} className="w-20 h-9 rounded-lg border border-line px-2 text-xs" />
          </label>
          <button type="button" onClick={() => setLock(l => !l)} className={`shrink-0 w-9 h-9 rounded-lg flex items-center justify-center ${lock ? 'bg-navy text-white' : 'border border-line text-navy'}`} aria-label="Lock ratio" title="Keep ratio">{lock ? <Lock className="w-4 h-4" /> : <LockOpen className="w-4 h-4" />}</button>
          <label className="flex items-center gap-1.5 shrink-0 text-xs font-semibold text-navy">H
            <input type="number" min={1} max={12000} value={curSize.h} onChange={e => setResize(null, Number(e.target.value) || 1)} className="w-20 h-9 rounded-lg border border-line px-2 text-xs" />
          </label>
          <Sep />
          {[25, 50, 75].map(p => <Chip key={p} onClick={() => commit({ ...s, resize: { w: Math.max(1, Math.round(resizeBase.w * p / 100)), h: Math.max(1, Math.round(resizeBase.h * p / 100)) } })}>{p}%</Chip>)}
          <Chip onClick={() => commit({ ...s, resize: null })} disabled={!s.resize}>Original</Chip>
          <Sep />
          {SIZE_PRESETS.map(p => (
            <Chip key={p.id} active={s.resize?.w === p.w && s.resize?.h === p.h} onClick={() => {
              const r = p.w / p.h;
              commit({ ...s, crop: aspectCrop(rotatedSize(preview.width, preview.height, s.rot).w, rotatedSize(preview.width, preview.height, s.rot).h, r), angle: s.angle && 0, resize: { w: p.w, h: p.h } });
            }}>{p.label}</Chip>
          ))}
        </>
      );
      case 'adjust': return (
        <>
          <Slider onStart={begin} onEnd={end} label="Brightness" value={s.adj.brightness} min={-100} max={100} onChange={v => setAdj('brightness', v)} />
          <Slider onStart={begin} onEnd={end} label="Contrast" value={s.adj.contrast} min={-100} max={100} onChange={v => setAdj('contrast', v)} />
          <Slider onStart={begin} onEnd={end} label="Saturation" value={s.adj.saturation} min={-100} max={100} onChange={v => setAdj('saturation', v)} />
          <Slider onStart={begin} onEnd={end} label="Warmth" value={s.adj.warmth} min={-100} max={100} onChange={v => setAdj('warmth', v)} />
          <Slider onStart={begin} onEnd={end} label="Exposure" value={s.adj.exposure} min={-100} max={100} onChange={v => setAdj('exposure', v)} />
          <Slider onStart={begin} onEnd={end} label="Highlights" value={s.adj.highlights} min={-100} max={100} onChange={v => setAdj('highlights', v)} />
          <Slider onStart={begin} onEnd={end} label="Shadows" value={s.adj.shadows} min={-100} max={100} onChange={v => setAdj('shadows', v)} />
          <Slider onStart={begin} onEnd={end} label="Sharpen" value={s.adj.sharpen} min={0} max={100} onChange={v => setAdj('sharpen', v)} />
          <Slider onStart={begin} onEnd={end} label="Vignette" value={s.adj.vignette} min={0} max={100} onChange={v => setAdj('vignette', v)} />
          <Slider onStart={begin} onEnd={end} label="Hue" value={s.adj.hue} min={-180} max={180} onChange={v => setAdj('hue', v)} />
          <Chip onClick={() => commit({ ...s, adj: DEFAULT_ADJ })} disabled={Object.values(s.adj).every(v => v === 0)}>Reset</Chip>
        </>
      );
      case 'filters': return (
        <>
          {(Object.keys(FILTERS) as FilterName[]).map(f => (
            <button key={f} type="button" onClick={() => commit({ ...s, filter: f })} className={`shrink-0 w-16 rounded-lg overflow-hidden border-2 ${s.filter === f ? 'border-navy' : 'border-transparent'}`}>
              <span className="block w-16 h-12 bg-surface-muted">{thumbs[f] && <img src={thumbs[f]} alt="" className="w-full h-full object-cover" />}</span>
              <span className="block text-[10px] font-semibold text-navy py-0.5 truncate">{FILTERS[f].label}</span>
            </button>
          ))}
          <Sep />
          {s.filter !== 'none' && <Slider onStart={begin} onEnd={end} label="Strength" value={s.filterStrength} min={0} max={100} suffix="%" onChange={v => setS(c => ({ ...c, filterStrength: v }))} />}
          <Chip active={s.gray} onClick={() => commit({ ...s, gray: !s.gray, bw: null })}>Grayscale</Chip>
          <Chip active={s.bw !== null} onClick={() => commit({ ...s, bw: s.bw === null ? 128 : null, gray: false })}>Black & White</Chip>
          {s.bw !== null && <Slider onStart={begin} onEnd={end} label="Threshold" value={s.bw} min={20} max={235} onChange={v => setS(c => ({ ...c, bw: v }))} />}
        </>
      );
      case 'text': {
        const t = sel?.type === 'text' ? sel : null;
        const upd = (p: Partial<ImgTextObj>) => { if (t) { const n = { ...t, ...p }; patchObj(t.id, { ...p, h: measureTextH(n, content.w, content.h) } as Partial<ImgTextObj>); } };
        return (
          <>
            <Chip onClick={() => {
              const size = 0.07;
              const activeColor = colorRef.current;
              const o: ImgTextObj = { id: uid('t'), type: 'text', x: 0.15, y: 0.42, w: 0.7, h: size * 1.45, text: 'Your text', size, color: activeColor, font: 'sans', align: 'center', bold: true, shadow: activeColor === '#FFFFFF' };
              commit({ ...s, objects: [...s.objects, o] }); setSelected(o.id); setEditingId(o.id);
            }}><Plus className="w-4 h-4" />Add text</Chip>
            <Colors value={t?.color || color} onPick={c => { colorRef.current = c; setColor(c); upd({ color: c }); }} />
            {t && (
              <>
                <Sep />
                <select value={t.font} onChange={e => upd({ font: e.target.value as ImgFont })} className="shrink-0 h-9 rounded-lg border border-line text-xs text-navy px-2 bg-white" aria-label="Font">
                  <option value="sans">Sans</option><option value="serif">Serif</option><option value="mono">Mono</option><option value="hand">Hand</option><option value="impact">Impact</option>
                </select>
                <button type="button" onClick={() => upd({ size: clamp(t.size - 0.01, 0.01, 0.6) })} className="shrink-0 w-9 h-9 rounded-lg border border-line text-navy flex items-center justify-center" aria-label="Smaller"><Minus className="w-4 h-4" /></button>
                <button type="button" onClick={() => upd({ size: clamp(t.size + 0.01, 0.01, 0.6) })} className="shrink-0 w-9 h-9 rounded-lg border border-line text-navy flex items-center justify-center" aria-label="Bigger"><Plus className="w-4 h-4" /></button>
                {([['bold', Bold], ['italic', Italic]] as const).map(([key, Icon]) => (
                  <button key={key} type="button" onClick={() => upd({ [key]: !t[key] } as any)} className={`shrink-0 w-9 h-9 rounded-lg flex items-center justify-center ${t[key] ? 'bg-navy text-white' : 'border border-line text-navy'}`} aria-label={key}><Icon className="w-4 h-4" /></button>
                ))}
                {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([a, Icon]) => (
                  <button key={a} type="button" onClick={() => upd({ align: a })} className={`shrink-0 w-9 h-9 rounded-lg flex items-center justify-center ${t.align === a ? 'bg-navy text-white' : 'border border-line text-navy'}`} aria-label={`Align ${a}`}><Icon className="w-4 h-4" /></button>
                ))}
                <Chip active={!!t.stroke} onClick={() => upd({ stroke: t.stroke ? undefined : (t.color === '#000000' ? '#FFFFFF' : '#000000') })}>Outline</Chip>
                <Chip active={!!t.shadow} onClick={() => upd({ shadow: !t.shadow })}>Shadow</Chip>
                <Chip active={!!t.bg} onClick={() => upd({ bg: t.bg ? undefined : (t.color === '#FFFFFF' ? '#000000' : '#FFFFFF') })}>Background</Chip>
                <Chip onClick={() => setEditingId(t.id)}>Edit text</Chip>
              </>
            )}
            {!t && <span className="text-[11px] text-slate-500 shrink-0">Tap on the image to type</span>}
          </>
        );
      }
      case 'draw': return (
        <>
          {([['pen', 'Pen', PenLine], ['marker', 'Marker', Highlighter], ['rect', 'Box', Square], ['ellipse', 'Circle', Circle], ['arrow', 'Arrow', ArrowUpRight], ['line', 'Line', Minus]] as const).map(([m, label, Icon]) => (
            <Chip key={m} active={drawMode === m} onClick={() => { drawModeRef.current = m; setDrawMode(m); setSelected(null); }}><Icon className="w-4 h-4" />{label}</Chip>
          ))}
          <Sep />
          <Colors value={drawColor} onPick={c => { drawColorRef.current = c; setDrawColor(c); }} />
          <Sep />
          <Slider onStart={begin} onEnd={end} label="Size" value={Math.round(penW * 1000)} min={1} max={40} onChange={v => { penWRef.current = v / 1000; setPenW(v / 1000); }} />
        </>
      );
      case 'blur': {
        const r = sel && (sel.type === 'blur' || sel.type === 'pixelate') ? sel : null;
        return (
          <>
            <Chip active={blurMode === 'blur'} onClick={() => setBlurMode('blur')}><Droplets className="w-4 h-4" />Blur box</Chip>
            <Chip active={blurMode === 'pixelate'} onClick={() => setBlurMode('pixelate')}><Grid3x3 className="w-4 h-4" />Pixelate box</Chip>
            <Slider onStart={begin} onEnd={end} label="Box strength" value={r ? r.amount : blurAmt} min={5} max={100} onChange={v => { setBlurAmt(v); if (r) patchObj(r.id, { amount: v } as any, false); }} />
            <Sep />
            <Slider onStart={begin} onEnd={end} label="Blur all" value={s.blur} min={0} max={100} onChange={v => setS(c => ({ ...c, blur: v }))} />
            <Slider onStart={begin} onEnd={end} label="Pixelate all" value={s.pixelate} min={0} max={100} onChange={v => setS(c => ({ ...c, pixelate: v }))} />
            <span className="text-[11px] text-slate-500 shrink-0">Drag on the image to hide a face, number or address</span>
          </>
        );
      }
      case 'watermark': {
        const wm = s.watermark;
        return (
          <>
            <Chip active={wm.enabled} onClick={() => setWm({ enabled: !wm.enabled })}>{wm.enabled ? 'On' : 'Off'}</Chip>
            <input value={wm.text} onChange={e => setWm({ text: e.target.value.slice(0, 80), enabled: true }, false)} onFocus={begin} onBlur={end} placeholder="Watermark text" className="shrink-0 w-48 h-9 rounded-lg border border-line px-2 text-xs" />
            <Colors value={wm.color} onPick={c => setWm({ color: c, enabled: true })} list={['#FFFFFF', '#000000', '#000080', '#DC2626', '#9CA3AF']} />
            <Sep />
            <Slider onStart={begin} onEnd={end} label="Size" value={wm.size} min={2} max={25} onChange={v => setS(c => ({ ...c, watermark: { ...c.watermark, size: v, enabled: true } }))} />
            <Slider onStart={begin} onEnd={end} label="Opacity" value={Math.round(wm.opacity * 100)} min={5} max={100} suffix="%" onChange={v => setS(c => ({ ...c, watermark: { ...c.watermark, opacity: v / 100, enabled: true } }))} />
            <Slider onStart={begin} onEnd={end} label="Angle" value={wm.angle} min={-90} max={90} suffix="°" onChange={v => setS(c => ({ ...c, watermark: { ...c.watermark, angle: v, enabled: true } }))} />
            <Chip active={wm.tile} onClick={() => setWm({ tile: true, enabled: true })}>Repeat</Chip>
            {(['center', 'tl', 'tr', 'bl', 'br'] as WmPos[]).map(p => (
              <Chip key={p} active={!wm.tile && wm.position === p} onClick={() => setWm({ tile: false, position: p, enabled: true })}>{p === 'center' ? 'Centre' : `${p[0] === 't' ? 'Top' : 'Bottom'} ${p[1] === 'l' ? 'left' : 'right'}`}</Chip>
            ))}
          </>
        );
      }
      case 'logo': {
        const l = sel?.type === 'image' ? sel : null;
        return (
          <>
            <Chip onClick={() => logoInput.current?.click()}><Plus className="w-4 h-4" />Add logo / photo</Chip>
            {l && (
              <>
                <Sep />
                <Slider onStart={begin} onEnd={end} label="Opacity" value={Math.round((l.opacity ?? 1) * 100)} min={5} max={100} suffix="%" onChange={v => { begin(); patchObj(l.id, { opacity: v / 100 } as any, false); }} />
                <Slider onStart={begin} onEnd={end} label="Round" value={l.radius || 0} min={0} max={50} suffix="%" onChange={v => { begin(); patchObj(l.id, { radius: v } as any, false); }} />
                {(['tl', 'tr', 'bl', 'br', 'c'] as const).map(p => (
                  <Chip key={p} onClick={() => patchObj(l.id, { x: p === 'c' ? (1 - l.w) / 2 : p[1] === 'l' ? 0.03 : 0.97 - l.w, y: p === 'c' ? (1 - l.h) / 2 : p[0] === 't' ? 0.03 : 0.97 - l.h })}>{p === 'c' ? 'Centre' : `${p[0] === 't' ? 'Top' : 'Bottom'} ${p[1] === 'l' ? 'left' : 'right'}`}</Chip>
                ))}
              </>
            )}
            {!l && <span className="text-[11px] text-slate-500 shrink-0">PNG logo with transparent background works best</span>}
          </>
        );
      }
      case 'background': {
        const f = s.bg.fill;
        return (
          <>
            <Chip active={s.bg.remove} onClick={() => setBg({ remove: !s.bg.remove })}><Eraser className="w-4 h-4" />Remove background</Chip>
            <Chip active={pickKey} onClick={() => setPickKey(v => !v)}><MousePointer2 className="w-4 h-4" />Pick colour</Chip>
            {s.bg.remove && <Slider onStart={begin} onEnd={end} label="Tolerance" value={s.bg.tolerance} min={2} max={80} onChange={v => setS(c => ({ ...c, bg: { ...c.bg, tolerance: v } }))} />}
            {s.bg.remove && <Slider onStart={begin} onEnd={end} label="Smooth edge" value={s.bg.feather} min={0} max={10} onChange={v => setS(c => ({ ...c, bg: { ...c.bg, feather: v } }))} />}
            <Sep />
            <span className="text-xs font-semibold text-navy shrink-0">New background</span>
            <Chip active={!f} onClick={() => setBg({ fill: null })}>Transparent</Chip>
            <Colors value={f?.kind === 'color' ? f.color : '#FFFFFF'} onPick={c => setBg({ fill: { kind: 'color', color: c } })} list={['#FFFFFF', '#000000', '#1D4ED8', '#DC2626', '#60A5FA', '#E5E7EB']} />
            {[['#60A5FA', '#1D4ED8'], ['#FDE68A', '#F97316'], ['#A7F3D0', '#059669'], ['#F5D0FE', '#7C3AED']].map(([a, b]) => (
              <button key={a} type="button" onClick={() => setBg({ fill: { kind: 'gradient', from: a, to: b, angle: 90 } })} className={`shrink-0 w-7 h-7 rounded-full ${f?.kind === 'gradient' && f.from === a ? 'ring-2 ring-navy ring-offset-2' : ''}`} style={{ background: `linear-gradient(180deg, ${a}, ${b})` }} aria-label="Gradient background" />
            ))}
            <span className="text-[11px] text-slate-500 shrink-0">Works best on plain backgrounds (passport photo, product)</span>
          </>
        );
      }
      case 'border': return (
        <>
          <Slider onStart={begin} onEnd={end} label="Round corners" value={s.radius} min={0} max={50} suffix="%" onChange={v => setS(c => ({ ...c, radius: v }))} />
          <Sep />
          <Slider onStart={begin} onEnd={end} label="Border" value={s.border} min={0} max={20} step={0.5} suffix="%" onChange={v => setS(c => ({ ...c, border: v }))} />
          <Colors value={s.borderColor} onPick={c => patch({ borderColor: c, border: s.border || 2 })} />
          <Sep />
          <Slider onStart={begin} onEnd={end} label="Padding" value={s.padding} min={0} max={30} step={0.5} suffix="%" onChange={v => setS(c => ({ ...c, padding: v }))} />
          <Colors value={s.padColor} onPick={c => patch({ padColor: c, padding: s.padding || 5 })} />
        </>
      );
    }
  })();

  /* ---------- pinch zoom on the canvas (two fingers) ---------- */
  const zoomRef = useRef(zoom); zoomRef.current = zoom;
  useEffect(() => {
    const el = areaRef.current; if (!el) return;
    let start = 0; let startZoom = 1;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      drag.current = null; setLive(null);
      start = dist(e.touches); startZoom = zoomRef.current;
      e.preventDefault();
    };
    const onMoveT = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !start) return;
      e.preventDefault();
      const z = clamp(+(startZoom * (dist(e.touches) / start)).toFixed(2), 0.5, 4);
      if (z !== zoomRef.current) setZoom(z);
    };
    const onEndT = (e: TouchEvent) => { if (e.touches.length < 2) start = 0; };
    el.addEventListener('touchstart', onStart, { passive: false, capture: true });
    el.addEventListener('touchmove', onMoveT, { passive: false, capture: true });
    el.addEventListener('touchend', onEndT, { capture: true });
    el.addEventListener('touchcancel', onEndT, { capture: true });
    return () => {
      el.removeEventListener('touchstart', onStart, { capture: true } as any);
      el.removeEventListener('touchmove', onMoveT, { capture: true } as any);
      el.removeEventListener('touchend', onEndT, { capture: true } as any);
      el.removeEventListener('touchcancel', onEndT, { capture: true } as any);
    };
  }, []);

  /* ---------- text editing box ---------- */
  const editing = s.objects.find(o => o.id === editingId && o.type === 'text') as ImgTextObj | undefined;

  // 44px touch area around each visible dot (easy to grab on mobile)
  const handles = (box: Box, onlyCorners = false, rotate = false) => {
    const list = onlyCorners ? ['tl', 'tr', 'bl', 'br'] : ['tl', 'tr', 'bl', 'br', 't', 'b', 'l', 'r'];
    const dots = list.map(hd => {
      const left = hd.includes('l') ? 0 : hd.includes('r') ? 100 : 50;
      const top = hd.includes('t') ? 0 : hd.includes('b') ? 100 : 50;
      return (
        <span key={hd} onPointerDown={e => onHandleDown(e, hd)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
          className="absolute w-11 h-11 -ml-[22px] -mt-[22px] flex items-center justify-center" style={{ left: `${left}%`, top: `${top}%`, touchAction: 'none', cursor: 'pointer', pointerEvents: 'auto' }}>
          <span className="w-4 h-4 rounded-full bg-white border-2 border-navy shadow pointer-events-none" />
        </span>
      );
    });
    if (rotate) dots.push(
      <span key="rot" onPointerDown={e => onHandleDown(e, 'rot')} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        className="absolute w-11 h-11 -ml-[22px] flex items-center justify-center" style={{ left: '50%', top: -56, touchAction: 'none', cursor: 'grab', pointerEvents: 'auto' }} aria-label="Rotate text" title="Rotate">
        <span className="w-6 h-6 rounded-full bg-white border-2 border-primary shadow pointer-events-none flex items-center justify-center text-[13px] leading-none text-navy">↻</span>
      </span>,
    );
    void box;
    return dots;
  };

  return (
    <div className="w-full flex flex-col rounded-2xl border border-line bg-surface-muted overflow-hidden" role="region" aria-label="Image editor">
      {/* top bar */}
      <div className="flex items-center gap-1.5 px-2 h-12 bg-white border-b border-line shrink-0 min-w-0">
        <button type="button" onClick={() => onClose(s)} className="w-8 h-8 rounded-lg flex items-center justify-center text-navy hover:bg-surface-muted shrink-0" aria-label="Close editor"><X className="w-4 h-4" /></button>
        <div className="min-w-0 flex-1">
          <p className="font-bold text-navy text-xs truncate">{name}</p>
          <p className="text-[10px] text-slate-500 truncate tabular">{fullOut.w} × {fullOut.h} px</p>
        </div>
        <button type="button" onClick={undo} disabled={!past.current.length} className="w-8 h-8 rounded-lg flex items-center justify-center text-navy hover:bg-surface-muted disabled:opacity-40 shrink-0" aria-label="Undo"><Undo2 className="w-4 h-4" /></button>
        <button type="button" onClick={redo} disabled={!future.current.length} className="w-8 h-8 rounded-lg flex items-center justify-center text-navy hover:bg-surface-muted disabled:opacity-40 shrink-0" aria-label="Redo"><Redo2 className="w-4 h-4" /></button>
        <button type="button" onClick={() => onClose(s)} className="btn-primary !min-h-8 !py-1 !px-2.5 text-xs shrink-0"><Check className="w-3.5 h-3.5" /> Done</button>
      </div>

      {/* tabs */}
      <div className="bg-white border-b border-line shrink-0">
        <div className="flex items-center gap-1 px-1.5 py-1 overflow-x-auto no-scrollbar">
          {TABS.map(t => (
            <button key={t.id} type="button" onClick={() => switchTab(t.id)} aria-pressed={tab === t.id} title={t.label}
              className={`shrink-0 flex flex-col items-center justify-center gap-0.5 min-w-[50px] h-11 px-1 rounded-xl text-[10px] font-semibold transition-colors ${tab === t.id ? 'bg-navy text-white' : 'text-navy hover:bg-surface-muted'}`}>
              <t.icon className="w-[18px] h-[18px]" aria-hidden="true" />
              <span className="leading-none">{t.label}</span>
            </button>
          ))}
        </div>
        {/* options row */}
        <div className="flex items-center gap-2 px-3 py-2 border-t border-line overflow-x-auto no-scrollbar min-h-[52px]">
          {panel}
        </div>
        {sel && !isCrop && (
          <div className="flex items-center gap-2 px-3 py-1.5 border-t border-line bg-surface-muted/60">
            <span className="text-xs font-bold text-navy">{objTypeLabel} selected</span>
            <span className="flex-1" />
            <button type="button" onClick={toFront} className="w-8 h-8 rounded-lg text-navy hover:bg-white flex items-center justify-center" aria-label="Bring to front" title="Bring to front"><BringToFront className="w-4 h-4" /></button>
            <button type="button" onClick={duplicateSel} className="w-8 h-8 rounded-lg text-navy hover:bg-white flex items-center justify-center" aria-label="Duplicate" title="Duplicate"><Copy className="w-4 h-4" /></button>
            <button type="button" onClick={removeSel} className="w-8 h-8 rounded-lg text-status-danger hover:bg-status-danger-bg flex items-center justify-center" aria-label="Delete" title="Delete"><Trash2 className="w-4 h-4" /></button>
          </div>
        )}
      </div>

      {/* canvas */}
      <div ref={areaRef} className="relative w-full h-[360px] max-h-[62vh] min-h-[240px] overflow-auto" style={{ touchAction: 'pan-x pan-y' }}>
        <div className="min-h-full min-w-full flex items-center justify-center p-2" style={{ width: cssW + 16 > area.w ? cssW + 16 : undefined, height: cssH + 16 > area.h ? cssH + 16 : undefined }}>
          <div className="relative shadow-lg" style={{ width: cssW, height: cssH, background: 'repeating-conic-gradient(#e5e7eb 0% 25%, #fff 0% 50%) 50% / 16px 16px' }}>
            <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" aria-hidden="true" />
            <div
              ref={overlayRef}
              className="absolute"
              style={{
                left: `${ov.l * 100}%`, top: `${ov.t * 100}%`, width: `${ov.w * 100}%`, height: `${ov.h * 100}%`,
                touchAction: 'none',
                cursor: pickKey ? 'crosshair' : isCrop ? 'move' : tab === 'text' ? 'text' : tab === 'draw' || tab === 'blur' ? 'crosshair' : 'default',
              }}
              onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
            >
              {isCrop && !compare && (
                <>
                  <div className="absolute border-2 border-white pointer-events-none"
                    style={{ left: `${cropBox.x * 100}%`, top: `${cropBox.y * 100}%`, width: `${cropBox.w * 100}%`, height: `${cropBox.h * 100}%`, boxShadow: '0 0 0 9999px rgba(15,23,42,0.55)', outline: '1px solid rgba(0,0,0,0.4)' }}>
                    <div className="absolute inset-0" style={{ backgroundImage: 'linear-gradient(to right, transparent 33.2%, rgba(255,255,255,.6) 33.3%, transparent 33.5%, transparent 66.5%, rgba(255,255,255,.6) 66.6%, transparent 66.8%), linear-gradient(to bottom, transparent 33.2%, rgba(255,255,255,.6) 33.3%, transparent 33.5%, transparent 66.5%, rgba(255,255,255,.6) 66.6%, transparent 66.8%)' }} />
                    {handles(cropBox)}
                  </div>
                </>
              )}
              {!isCrop && !compare && sel && !editing && (
                <div className="absolute border-2 border-dashed border-primary pointer-events-none" style={{ left: `${sel.x * 100}%`, top: `${sel.y * 100}%`, width: `${sel.w * 100}%`, height: `${sel.h * 100}%`, transform: sel.type === 'text' && sel.angle ? `rotate(${sel.angle}deg)` : undefined }}>
                  {handles(sel, sel.type === 'image' || sel.type === 'draw', sel.type === 'text')}
                </div>
              )}
              {!isCrop && tab === 'blur' && !compare && s.objects.filter(o => (o.type === 'blur' || o.type === 'pixelate') && o.id !== selected).map(o => (
                <div key={o.id} className="absolute border border-dashed border-white/80 pointer-events-none" style={{ left: `${o.x * 100}%`, top: `${o.y * 100}%`, width: `${o.w * 100}%`, height: `${o.h * 100}%` }} />
              ))}
              {editing && (
                <textarea
                  autoFocus
                  value={editing.text}
                  placeholder="Type here"
                  onPointerDown={e => e.stopPropagation()}
                  onChange={e => { const text = e.target.value.slice(0, 500); const n = { ...editing, text }; patchObj(editing.id, { text, h: measureTextH(n, content.w, content.h) } as Partial<ImgTextObj>, false); }}
                  onBlur={() => {
                    setEditingId(null);
                    if (!editing.text.trim()) { setObjs(l => l.filter(o => o.id !== editing.id), false); setSelected(null); }
                    past.current.push(s); future.current = []; force(n => n + 1);
                  }}
                  className="absolute resize-none outline-none border-2 border-primary bg-transparent p-0 overflow-hidden"
                  style={{
                    left: `${editing.x * 100}%`, top: `${editing.y * 100}%`, width: `${editing.w * 100}%`, minHeight: `${editing.h * 100}%`,
                    fontFamily: IMG_FONT_CSS[editing.font], fontSize: editing.size * ovCssH, lineHeight: 1.25, color: editing.color,
                    fontWeight: editing.bold ? 700 : 400, fontStyle: editing.italic ? 'italic' : 'normal', textAlign: editing.align,
                    padding: `${editing.size * ovCssH * 0.1}px ${editing.size * ovCssH * 0.15}px`, background: editing.bg || 'rgba(255,255,255,0.15)',
                    WebkitTextStroke: editing.stroke ? `${Math.max(0.5, editing.size * ovCssH * 0.04)}px ${editing.stroke}` : undefined,
                  }}
                />
              )}
              {live?.box && (
                tab === 'draw' && (drawMode === 'line' || drawMode === 'arrow') ? (
                  <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${ovCssW} ${ovCssH}`}>
                    <line x1={(drag.current?.sx ?? 0) * ovCssW} y1={(drag.current?.sy ?? 0) * ovCssH} x2={(live.end?.x ?? 0) * ovCssW} y2={(live.end?.y ?? 0) * ovCssH} stroke={drawColor} strokeWidth={Math.max(1, penW * ovCssW)} strokeLinecap="round" />
                  </svg>
                ) : (
                  <div className="absolute pointer-events-none" style={{
                    left: `${live.box.x * 100}%`, top: `${live.box.y * 100}%`, width: `${live.box.w * 100}%`, height: `${live.box.h * 100}%`,
                    border: tab === 'blur' ? '2px dashed #fff' : `${Math.max(1, penW * ovCssW)}px solid ${drawColor}`,
                    background: tab === 'blur' ? 'rgba(255,255,255,0.25)' : 'transparent',
                    borderRadius: tab === 'draw' && drawMode === 'ellipse' ? '50%' : 0,
                  }} />
                )
              )}
              {live?.points && (
                <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${ovCssW} ${ovCssH}`}>
                  <polyline points={pairs(live.points).map(([x, y]) => `${x * ovCssW},${y * ovCssH}`).join(' ')} fill="none" stroke={drawColor}
                    strokeOpacity={drawMode === 'marker' ? 0.4 : 1} strokeWidth={Math.max(1, (drawMode === 'marker' ? 3 : 1) * penW * ovCssW)} strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </div>
          </div>
        </div>
        {pickKey && <p className="absolute top-3 left-1/2 -translate-x-1/2 badge bg-navy text-white shadow">Tap the background colour to remove</p>}
      </div>

      {/* bottom bar */}
      <div className="flex items-center gap-1.5 px-2 h-11 bg-white border-t border-line shrink-0">
        <button type="button" className="btn-outline !min-h-8 !py-1 !px-2 text-[11px] select-none shrink-0" onPointerDown={() => setCompare(true)} onPointerUp={() => setCompare(false)} onPointerLeave={() => setCompare(false)} aria-label="Hold to see original" title="Hold to see original">
          <Eye className="w-3.5 h-3.5" /><span className="sr-only">Hold: original</span>
        </button>
        <div className="flex-1 flex items-center justify-center gap-0.5 min-w-0">
          <button type="button" onClick={() => setZoom(z => Math.max(0.5, +(z - 0.25).toFixed(2)))} className="w-8 h-8 rounded-lg flex items-center justify-center text-navy hover:bg-surface-muted shrink-0" aria-label="Zoom out"><ZoomOut className="w-4 h-4" /></button>
          <button type="button" onClick={() => setZoom(1)} className="text-[11px] font-bold text-navy tabular w-11 h-8 rounded-lg hover:bg-surface-muted shrink-0">{Math.round(zoom * 100)}%</button>
          <button type="button" onClick={() => setZoom(z => Math.min(4, +(z + 0.25).toFixed(2)))} className="w-8 h-8 rounded-lg flex items-center justify-center text-navy hover:bg-surface-muted shrink-0" aria-label="Zoom in"><ZoomIn className="w-4 h-4" /></button>
        </div>
        <button type="button" className="btn-outline !min-h-8 !py-1 !px-2 text-[11px] shrink-0" onClick={() => { commit({ ...DEFAULT_STATE, watermark: { ...DEFAULT_STATE.watermark } }); setSelected(null); }} aria-label="Reset all" title="Reset all">
          <Paintbrush className="w-3.5 h-3.5" /><span className="sr-only">Reset all</span>
        </button>
      </div>

      <input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={e => void onPickLogo(e.target.files)} />
    </div>
  );
}

function Slider({ label, value, min, max, step = 1, onChange, suffix = '', onStart, onEnd }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; suffix?: string; onStart?: () => void; onEnd?: () => void }) { return (
  <label className="flex items-center gap-3 min-w-[240px] flex-1">
    <span className="text-xs font-semibold text-navy w-20 shrink-0">{label}</span>
    <input type="range" min={min} max={max} step={step} value={value}
      onPointerDown={onStart} onPointerUp={onEnd} onKeyUp={onEnd} onBlur={onEnd}
      onChange={e => { onStart?.(); onChange(Number(e.target.value)); }}
      className="flex-1 accent-[#000080]" />
    <span className="text-[11px] font-bold text-slate-500 tabular w-10 text-right">{Math.round(value * 10) / 10}{suffix}</span>
  </label>
); }
function Chip({ active, onClick, children, disabled }: { active?: boolean; onClick: () => void; children: React.ReactNode; disabled?: boolean }) { return (
  <button type="button" onClick={onClick} disabled={disabled}
    className={`shrink-0 h-9 px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 ${active ? 'bg-navy text-white border-navy' : 'border-line text-navy bg-white hover:bg-surface-muted'}`}>
    {children}
  </button>
); }
function Colors({ value, onPick, list = COLORS }: { value: string; onPick: (c: string) => void; list?: string[] }) { return (
  <div className="flex items-center gap-1.5 shrink-0">
    {list.map(c => (
      <button key={c} type="button" onClick={() => onPick(c)} aria-label={`Colour ${c}`}
        className={`w-7 h-7 rounded-full border ${value.toUpperCase() === c ? 'ring-2 ring-navy ring-offset-2' : ''} ${c === '#FFFFFF' ? 'border-line-strong' : 'border-transparent'}`} style={{ background: c }} />
    ))}
    <label className="w-7 h-7 rounded-full border border-line-strong overflow-hidden relative cursor-pointer" title="Custom colour" style={{ background: 'conic-gradient(red, yellow, lime, aqua, blue, magenta, red)' }}>
      <input type="color" value={value.length === 7 ? value : '#000000'} onChange={e => onPick(e.target.value.toUpperCase())} className="absolute inset-0 opacity-0 cursor-pointer" aria-label="Custom colour" />
    </label>
  </div>
); }
function Sep() { return <span className="w-px h-7 bg-line shrink-0" />; }

function pairs(a: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < a.length; i += 2) out.push([a[i], a[i + 1]]);
  return out;
}
