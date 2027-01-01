import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, CheckSquare, Copy, FilePlus2, FileOutput, Hash, Info, Maximize2, PanelTop, PenSquare, Plus,
  Redo2, RotateCcw, RotateCw, Square, Stamp, Trash2, Undo2, ArrowDownUp, X,
} from 'lucide-react';
import { IconRenderer } from '../../components/Icons';
import { showToast } from '../../components/Toast';
import { PdfViewerModal } from '../../components/PdfViewerModal';
import { getToolSeoPage } from '../../utils/seoContent';
import { takePendingEditFile } from '../../utils/tools/editPdfHandoff';
import {
  A4, DEFAULT_OPTIONS, displaySize, normRot, reorderPages, uid,
  type EditObj, type EditOptions, type NumberFormat, type NumberPosition, type PageItem,
} from '../../utils/tools/editPdfModel';
import {
  DropZone, PageHeader, PrivacyNote, ToolBreadcrumbs, ToolSeoMeta, baseName, downloadBlob, formatSize,
} from '../Tools';

const PdfCanvasEditor = lazy(() => import('../../components/tools/PdfCanvasEditor'));
const engine = () => import('../../utils/tools/editPdf');

const MAX_BYTES = 100 * 1024 * 1024;
const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
const isImage = (f: File) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif)$/i.test(f.name);

interface LoadedDoc { name: string; bytes: ArrayBuffer; pdf: any }
interface Result { blob: Blob; name: string; pages: number }

type Panel = 'numbers' | 'watermark' | 'headerFooter' | 'meta' | null;

export default function EditPdf() {
  const [docs, setDocs] = useState<LoadedDoc[]>([]);
  const [pages, setPages] = useState<PageItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [opts, setOpts] = useState<EditOptions>(DEFAULT_OPTIONS);
  const [panel, setPanel] = useState<Panel>(null);
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [editorAt, setEditorAt] = useState<number | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const past = useRef<PageItem[][]>([]);
  const future = useRef<PageItem[][]>([]);
  const [, force] = useState(0);
  const addInput = useRef<HTMLInputElement>(null);
  const mainName = docs[0]?.name || 'document.pdf';

  const seoPage = getToolSeoPage('/tools/pdf/edit-pdf')!;

  /* ---------- history ---------- */
  const commit = (next: PageItem[]) => {
    past.current.push(pages);
    if (past.current.length > 60) past.current.shift();
    future.current = [];
    setPages(next);
    setResult(null);
  };
  const undo = () => { const p = past.current.pop(); if (!p) return; future.current.push(pages); setPages(p); setResult(null); force(n => n + 1); };
  const redo = () => { const n = future.current.pop(); if (!n) return; past.current.push(pages); setPages(n); setResult(null); force(x => x + 1); };

  /* ---------- loading ---------- */
  const loadPdfFile = async (file: File, docIndex: number): Promise<{ doc: LoadedDoc; items: PageItem[] }> => {
    if (file.size > MAX_BYTES) throw new Error(`${file.name}: PDF is too big. Max 100 MB.`);
    setLoading(l => l || 'Opening PDF...');
    const { readPdfPages, loadPdfLib } = await engine();
    let bytes = await file.arrayBuffer();
    try {
      await loadPdfLib(bytes.slice(0)); // validates + encryption check
    } catch (err: any) {
      if (!/password/i.test(err?.message || '')) throw err;
      bytes = await unlockForEdit(file);
    }
    const { pdf, pages: info } = await readPdfPages(bytes, file.name);
    const items: PageItem[] = info.map((p, i) => ({
      key: uid('p'), src: { kind: 'pdf', doc: docIndex, index: i }, w: p.w, h: p.h,
      baseRotation: normRot(p.rotation), rotation: 0, objects: [],
    }));
    return { doc: { name: file.name, bytes, pdf }, items };
  };

  const imagePage = async (file: File): Promise<PageItem> => {
    const { fileToImageDataUrl } = await engine();
    const { src, w, h } = await fileToImageDataUrl(file, 2600);
    const land = w > h;
    return { key: uid('p'), src: { kind: 'image', src }, w: land ? A4[1] : A4[0], h: land ? A4[0] : A4[1], baseRotation: 0, rotation: 0, objects: [] };
  };

  const startWith = async (files: File[]) => {
    const pdf = files.find(isPdf);
    if (!pdf) { showToast('Please choose a PDF file', 'error'); return; }
    setError(''); setResult(null); setLoading('Opening PDF...');
    try {
      const { doc, items } = await loadPdfFile(pdf, 0);
      docs.forEach(d => { try { d.pdf?.destroy?.(); } catch { /* ignore */ } });
      setDocs([doc]);
      setThumbs({});
      past.current = []; future.current = [];
      setSelected(new Set());
      setOpts(o => ({ ...o, meta: { ...o.meta, title: '' } }));
      setPages(items);
      // extra files dropped together are appended
      const rest = files.filter(f => f !== pdf && (isPdf(f) || isImage(f)));
      if (rest.length) await appendFiles(rest, [doc], items, true);
    } catch (e: any) {
      setError(e?.message || 'This PDF could not be opened.');
    } finally {
      setLoading('');
    }
  };

  const appendFiles = async (files: File[], baseDocs = docs, basePages = pages, silentHistory = false, insertAt?: number) => {
    const valid = files.filter(f => isPdf(f) || isImage(f));
    if (!valid.length) { showToast('Choose PDF or image files', 'error'); return; }
    setLoading('Adding pages...');
    const newDocs = [...baseDocs];
    const added: PageItem[] = [];
    try {
      for (const f of valid) {
        if (isPdf(f)) {
          const { doc, items } = await loadPdfFile(f, newDocs.length);
          newDocs.push(doc);
          added.push(...items);
        } else {
          added.push(await imagePage(f));
        }
      }
      setDocs(newDocs);
      const at = insertAt ?? basePages.length;
      const next = [...basePages.slice(0, at), ...added, ...basePages.slice(at)];
      if (silentHistory) setPages(next); else commit(next);
      showToast(`${added.length} page${added.length === 1 ? '' : 's'} added`);
    } catch (e: any) {
      showToast(e?.message || 'Could not add this file', 'error');
    } finally {
      setLoading('');
    }
  };

  /* ---------- PDF handed over from the /tools chat ---------- */
  useEffect(() => {
    const f = takePendingEditFile();
    if (f) void startWith([f]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- thumbnails (sequential, base rotation only) ---------- */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const todo = pages.filter(p => p.src.kind === 'pdf' && !thumbs[thumbKey(p)]);
      if (!todo.length) return;
      const { renderPdfPage } = await engine();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const done = new Set<string>();
      for (const p of todo) {
        if (cancelled) return;
        const k = thumbKey(p);
        if (done.has(k) || thumbs[k]) continue;
        done.add(k);
        const src = p.src as { kind: 'pdf'; doc: number; index: number };
        const d = docs[src.doc];
        if (!d) continue;
        try {
          const { canvas } = await renderPdfPage(d.pdf, src.index, p.baseRotation, 170, dpr);
          const url = canvas.toDataURL('image/jpeg', 0.75);
          if (!cancelled) setThumbs(t => ({ ...t, [k]: url }));
        } catch { /* skip */ }
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages, docs]);

  /* ---------- page operations ---------- */
  const selKeys = selected.size ? selected : null;
  const targetKeys = (key?: string) => (key ? new Set([key]) : selKeys);

  const rotate = (deg: number, key?: string) => {
    const t = targetKeys(key) || new Set(pages.map(p => p.key));
    commit(pages.map(p => (t.has(p.key) ? { ...p, rotation: normRot(p.rotation + deg) } : p)));
  };
  const remove = (key?: string) => {
    const t = targetKeys(key);
    if (!t) return;
    const next = pages.filter(p => !t.has(p.key));
    if (!next.length) { showToast('A PDF needs at least one page', 'error'); return; }
    commit(next);
    setSelected(new Set([...selected].filter(k => !t.has(k))));
    showToast(`${t.size} page${t.size === 1 ? '' : 's'} deleted`);
  };
  const duplicate = (key?: string) => {
    const t = targetKeys(key);
    if (!t) return;
    const next: PageItem[] = [];
    pages.forEach(p => { next.push(p); if (t.has(p.key)) next.push({ ...p, key: uid('p'), objects: p.objects.map(o => ({ ...o, id: uid('c') })) }); });
    commit(next);
  };
  const insertBlank = (afterIndex: number) => {
    const ref = pages[Math.max(0, Math.min(afterIndex, pages.length - 1))];
    const d = ref ? displaySize(ref) : { w: A4[0], h: A4[1] };
    const blank: PageItem = { key: uid('p'), src: { kind: 'blank' }, w: d.w, h: d.h, baseRotation: 0, rotation: 0, objects: [] };
    const next = [...pages]; next.splice(afterIndex + 1, 0, blank);
    commit(next);
  };
  const move = (i: number, d: number) => commit(reorderPages(pages, i, i + d));
  const reverse = () => commit([...pages].reverse());
  const toggle = (key: string) => setSelected(s => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const allSelected = selected.size === pages.length && pages.length > 0;

  /* ---------- export ---------- */
  const build = async (only?: Set<string>): Promise<Result | null> => {
    const list = only ? pages.filter(p => only.has(p.key)) : pages;
    if (!list.length) return null;
    setBusy({ done: 0, total: list.length });
    setError('');
    try {
      const { buildEditedPdf } = await engine();
      const bytes = await buildEditedPdf(docs, list, opts, (done, total) => setBusy({ done, total }));
      const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
      return { blob, name: `${baseName(mainName)}-${only ? 'pages' : 'edited'}.pdf`, pages: list.length };
    } catch (e: any) {
      setError(e?.message || 'Could not save this PDF.');
      return null;
    } finally {
      setBusy(null);
    }
  };
  const save = async () => {
    const r = await build();
    if (r) { setResult(r); showToast('Edited PDF ready'); }
  };
  const extract = async () => {
    if (!selKeys) return;
    const r = await build(selKeys);
    if (r) { downloadBlob(r.blob, r.name); showToast(`${r.pages} page${r.pages === 1 ? '' : 's'} saved as new PDF`); }
  };

  const openPreview = () => {
    if (!result) return;
    setPreviewUrl(prev => { if (prev) URL.revokeObjectURL(prev); return URL.createObjectURL(result.blob); });
  };
  const closePreview = () => setPreviewUrl(prev => { if (prev) URL.revokeObjectURL(prev); return null; });

  const reset = () => {
    docs.forEach(d => { try { d.pdf?.destroy?.(); } catch { /* ignore */ } });
    setDocs([]); setPages([]); setThumbs({}); setSelected(new Set()); setResult(null); setError('');
    past.current = []; future.current = [];
    setOpts(DEFAULT_OPTIONS);
  };

  const editCount = useMemo(() => pages.reduce((n, p) => n + p.objects.length, 0), [pages]);
  const extrasOn = [opts.numbers.enabled && 'Page numbers', opts.watermark.enabled && 'Watermark', (opts.headerFooter.header || opts.headerFooter.footer) && 'Header/Footer'].filter(Boolean) as string[];

  const setN = (p: Partial<EditOptions['numbers']>) => { setOpts(o => ({ ...o, numbers: { ...o.numbers, ...p } })); setResult(null); };
  const setW = (p: Partial<EditOptions['watermark']>) => { setOpts(o => ({ ...o, watermark: { ...o.watermark, ...p } })); setResult(null); };
  const setHF = (p: Partial<EditOptions['headerFooter']>) => { setOpts(o => ({ ...o, headerFooter: { ...o.headerFooter, ...p } })); setResult(null); };
  const setM = (p: Partial<EditOptions['meta']>) => { setOpts(o => ({ ...o, meta: { ...o.meta, ...p } })); setResult(null); };

  const loaded = pages.length > 0;

  return (
    <div className="space-y-6 sm:space-y-8 max-w-5xl mx-auto">
      <ToolSeoMeta page={seoPage} />
      <ToolBreadcrumbs page={seoPage} />
      <PageHeader title={seoPage.heading} subtitle={seoPage.subtitle} />

      {!loaded && (
        <DropZone
          accept="application/pdf,.pdf"
          multiple
          label={loading || 'Click to upload PDF / PDF अपलोड करें'}
          hint="Max 100 MB. Tap to select or drag and drop"
          onFiles={f => void startWith(f)}
        />
      )}
      {!loaded && error && <p className="text-sm text-status-danger text-center">{error}{/password/i.test(error) && <> <a href="/tools/pdf/unlock-pdf" className="underline font-semibold text-navy">Unlock PDF</a></>}</p>}

      {loaded && (
        <>
          {/* file bar */}
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-white p-3 sm:p-4 shadow-sm">
            <span className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0"><IconRenderer name="file-text" className="w-5 h-5 text-navy" /></span>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-navy text-sm truncate">{mainName}</p>
              <p className="text-xs text-slate-500 tabular">
                {pages.length} page{pages.length === 1 ? '' : 's'}{editCount ? ` · ${editCount} edit${editCount === 1 ? '' : 's'}` : ''}{extrasOn.length ? ` · ${extrasOn.join(', ')}` : ''}
              </p>
            </div>
            <div className="flex gap-2 w-full sm:w-auto">
              <button type="button" onClick={() => setEditorAt(0)} className="btn-primary min-h-10 px-4 flex-1 sm:flex-none">
                <Maximize2 className="w-4 h-4" /> Open editor
              </button>
              <button type="button" onClick={reset} className="btn-outline min-h-10 px-4">
                <X className="w-4 h-4" /> Close
              </button>
            </div>
          </div>

          {/* page toolbar */}
          <div className="sticky top-[calc(3.75rem+env(safe-area-inset-top))] sm:top-[calc(4.25rem+env(safe-area-inset-top))] z-20 rounded-2xl border border-line bg-white/95 backdrop-blur shadow-sm">
            <div className="flex items-center gap-1 p-1.5 overflow-x-auto no-scrollbar">
              <ToolbarBtn icon={allSelected ? CheckSquare : Square} label={allSelected ? 'Clear' : 'Select all'} onClick={() => setSelected(allSelected ? new Set() : new Set(pages.map(p => p.key)))} />
              <Divider />
              <ToolbarBtn icon={RotateCcw} label="Left" onClick={() => rotate(-90)} />
              <ToolbarBtn icon={RotateCw} label="Right" onClick={() => rotate(90)} />
              <ToolbarBtn icon={Trash2} label="Delete" onClick={() => remove()} disabled={!selKeys} danger />
              <ToolbarBtn icon={Copy} label="Duplicate" onClick={() => duplicate()} disabled={!selKeys} />
              <ToolbarBtn icon={FileOutput} label="Extract" onClick={() => void extract()} disabled={!selKeys || !!busy} />
              <ToolbarBtn icon={ArrowDownUp} label="Reverse" onClick={reverse} disabled={pages.length < 2} />
              <Divider />
              <ToolbarBtn icon={FilePlus2} label="Add file" onClick={() => addInput.current?.click()} />
              <ToolbarBtn icon={Plus} label="Blank" onClick={() => insertBlank(pages.length - 1)} />
              <Divider />
              <ToolbarBtn icon={Hash} label="Numbers" onClick={() => setPanel(panel === 'numbers' ? null : 'numbers')} active={panel === 'numbers' || opts.numbers.enabled} />
              <ToolbarBtn icon={Stamp} label="Watermark" onClick={() => setPanel(panel === 'watermark' ? null : 'watermark')} active={panel === 'watermark' || opts.watermark.enabled} />
              <ToolbarBtn icon={PanelTop} label="Header" onClick={() => setPanel(panel === 'headerFooter' ? null : 'headerFooter')} active={panel === 'headerFooter' || !!(opts.headerFooter.header || opts.headerFooter.footer)} />
              <ToolbarBtn icon={Info} label="Info" onClick={() => setPanel(panel === 'meta' ? null : 'meta')} active={panel === 'meta'} />
              <Divider />
              <ToolbarBtn icon={Undo2} label="Undo" onClick={undo} disabled={!past.current.length} />
              <ToolbarBtn icon={Redo2} label="Redo" onClick={redo} disabled={!future.current.length} />
            </div>
            {selected.size > 0 && (
              <p className="px-3 pb-2 text-xs text-slate-500">{selected.size} selected · Rotate, Delete, Duplicate and Extract work on selected pages</p>
            )}
          </div>

          {/* settings panels */}
          {panel === 'numbers' && (
            <SettingsCard title="Page numbers" onClose={() => setPanel(null)}>
              <Switch checked={opts.numbers.enabled} onChange={v => setN({ enabled: v })} label="Add page numbers" />
              <div className={`grid grid-cols-1 sm:grid-cols-2 gap-4 ${opts.numbers.enabled ? '' : 'opacity-50 pointer-events-none'}`}>
                <Field label="Position">
                  <div className="grid grid-cols-3 gap-1.5 w-full max-w-[220px]">
                    {(['tl', 'tc', 'tr', 'bl', 'bc', 'br'] as NumberPosition[]).map(pos => (
                      <button key={pos} type="button" onClick={() => setN({ position: pos })} aria-label={`Position ${pos}`}
                        className={`h-9 rounded-lg border text-[11px] font-semibold ${opts.numbers.position === pos ? 'bg-navy text-white border-navy' : 'border-line text-navy hover:bg-surface-muted'}`}>
                        {pos[0] === 't' ? 'Top' : 'Bottom'} {pos[1] === 'l' ? 'L' : pos[1] === 'c' ? 'C' : 'R'}
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label="Format">
                  <select value={opts.numbers.format} onChange={e => setN({ format: e.target.value as NumberFormat })} className="input-field">
                    <option value="n">1, 2, 3</option>
                    <option value="page_n">Page 1</option>
                    <option value="n_of_total">1 / 10</option>
                    <option value="page_n_of_total">Page 1 of 10</option>
                    <option value="dash">- 1 -</option>
                  </select>
                </Field>
                <Field label="Start from">
                  <input type="number" min={0} value={opts.numbers.start} onChange={e => setN({ start: Math.max(0, Number(e.target.value) || 0) })} className="input-field" />
                </Field>
                <Field label={`Size · ${opts.numbers.size} pt`}>
                  <input type="range" min={6} max={28} value={opts.numbers.size} onChange={e => setN({ size: Number(e.target.value) })} className="w-full accent-[#000080]" />
                </Field>
                <Field label="Colour">
                  <ColorRow value={opts.numbers.color} onChange={c => setN({ color: c })} />
                </Field>
                <Field label={`Margin · ${opts.numbers.margin} pt`}>
                  <input type="range" min={8} max={72} value={opts.numbers.margin} onChange={e => setN({ margin: Number(e.target.value) })} className="w-full accent-[#000080]" />
                </Field>
              </div>
              <div className={opts.numbers.enabled ? '' : 'opacity-50 pointer-events-none'}>
                <Switch checked={opts.numbers.skipFirst} onChange={v => setN({ skipFirst: v })} label="Skip first page (cover)" />
              </div>
            </SettingsCard>
          )}
          {panel === 'watermark' && (
            <SettingsCard title="Watermark" onClose={() => setPanel(null)}>
              <Switch checked={opts.watermark.enabled} onChange={v => setW({ enabled: v })} label="Add text watermark on every page" />
              <div className={`grid grid-cols-1 sm:grid-cols-2 gap-4 ${opts.watermark.enabled ? '' : 'opacity-50 pointer-events-none'}`}>
                <Field label="Text">
                  <input value={opts.watermark.text} onChange={e => setW({ text: e.target.value.slice(0, 80) })} className="input-field" placeholder="CONFIDENTIAL" />
                </Field>
                <Field label="Colour"><ColorRow value={opts.watermark.color} onChange={c => setW({ color: c })} /></Field>
                <Field label={`Size · ${opts.watermark.size} pt`}>
                  <input type="range" min={16} max={140} value={opts.watermark.size} onChange={e => setW({ size: Number(e.target.value) })} className="w-full accent-[#000080]" />
                </Field>
                <Field label={`Opacity · ${Math.round(opts.watermark.opacity * 100)}%`}>
                  <input type="range" min={5} max={80} value={Math.round(opts.watermark.opacity * 100)} onChange={e => setW({ opacity: Number(e.target.value) / 100 })} className="w-full accent-[#000080]" />
                </Field>
                <Field label="Angle">
                  <div className="flex gap-1.5">
                    {[0, 45, -45, 90].map(a => (
                      <button key={a} type="button" onClick={() => setW({ angle: a })} className={`h-9 px-3 rounded-lg border text-xs font-semibold ${opts.watermark.angle === a ? 'bg-navy text-white border-navy' : 'border-line text-navy hover:bg-surface-muted'}`}>{a}°</button>
                    ))}
                  </div>
                </Field>
              </div>
            </SettingsCard>
          )}
          {panel === 'headerFooter' && (
            <SettingsCard title="Header & footer" onClose={() => setPanel(null)}>
              <p className="text-xs text-slate-500">Use {'{n}'} for page number and {'{total}'} for total pages. Leave empty to skip.</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Header text"><input value={opts.headerFooter.header} onChange={e => setHF({ header: e.target.value.slice(0, 120) })} className="input-field" placeholder="e.g. India Cyber Cafe" /></Field>
                <Field label="Footer text"><input value={opts.headerFooter.footer} onChange={e => setHF({ footer: e.target.value.slice(0, 120) })} className="input-field" placeholder="e.g. Page {n} of {total}" /></Field>
                <Field label="Align">
                  <div className="flex gap-1.5">
                    {(['left', 'center', 'right'] as const).map(a => (
                      <button key={a} type="button" onClick={() => setHF({ align: a })} className={`h-9 px-3 rounded-lg border text-xs font-semibold capitalize ${opts.headerFooter.align === a ? 'bg-navy text-white border-navy' : 'border-line text-navy hover:bg-surface-muted'}`}>{a}</button>
                    ))}
                  </div>
                </Field>
                <Field label={`Size · ${opts.headerFooter.size} pt`}>
                  <input type="range" min={6} max={24} value={opts.headerFooter.size} onChange={e => setHF({ size: Number(e.target.value) })} className="w-full accent-[#000080]" />
                </Field>
                <Field label="Colour"><ColorRow value={opts.headerFooter.color} onChange={c => setHF({ color: c })} /></Field>
              </div>
            </SettingsCard>
          )}
          {panel === 'meta' && (
            <SettingsCard title="Document info" onClose={() => setPanel(null)}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Title"><input value={opts.meta.title} onChange={e => setM({ title: e.target.value.slice(0, 200) })} className="input-field" placeholder={baseName(mainName)} /></Field>
                <Field label="Author"><input value={opts.meta.author} onChange={e => setM({ author: e.target.value.slice(0, 120) })} className="input-field" /></Field>
                <Field label="Subject"><input value={opts.meta.subject} onChange={e => setM({ subject: e.target.value.slice(0, 200) })} className="input-field" /></Field>
                <Field label="Keywords (comma separated)"><input value={opts.meta.keywords} onChange={e => setM({ keywords: e.target.value.slice(0, 300) })} className="input-field" /></Field>
              </div>
            </SettingsCard>
          )}

          {loading && <p className="text-sm text-slate-500 text-center">{loading}</p>}

          {/* page grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
            {pages.map((p, i) => (
              <PageCard
                key={p.key}
                page={p}
                index={i}
                count={pages.length}
                thumb={p.src.kind === 'pdf' ? thumbs[thumbKey(p)] : p.src.kind === 'image' ? p.src.src : undefined}
                selected={selected.has(p.key)}
                numberText={numberPreview(opts, i, pages.length)}
                opts={opts}
                dragging={dragKey === p.key}
                onToggle={() => toggle(p.key)}
                onRotate={d => rotate(d, p.key)}
                onDelete={() => remove(p.key)}
                onDuplicate={() => duplicate(p.key)}
                onEdit={() => setEditorAt(i)}
                onMove={d => move(i, d)}
                onBlankAfter={() => insertBlank(i)}
                onDragStart={() => setDragKey(p.key)}
                onDragEnd={() => setDragKey(null)}
                onDropHere={() => { if (dragKey && dragKey !== p.key) { const from = pages.findIndex(x => x.key === dragKey); commit(reorderPages(pages, from, i)); } setDragKey(null); }}
              />
            ))}
            <button
              type="button"
              onClick={() => addInput.current?.click()}
              className="rounded-2xl border-2 border-dashed border-line-strong hover:border-primary hover:bg-primary/5 flex flex-col items-center justify-center gap-2 min-h-[180px] text-navy transition-colors"
            >
              <span className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center"><Plus className="w-5 h-5" /></span>
              <span className="text-sm font-semibold">Add PDF / images</span>
            </button>
          </div>

          {/* save */}
          <div className="rounded-2xl border border-line bg-white p-4 sm:p-6 shadow-sm space-y-3">
            <button type="button" className="btn-primary w-full" disabled={!!busy} onClick={() => void save()}>
              <IconRenderer name={busy ? 'refresh' : 'save'} className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
              {busy ? `Saving PDF... ${busy.total ? `${busy.done}/${busy.total}` : ''}` : 'Save edited PDF'}
            </button>
            {error && <p className="text-sm text-status-danger text-center">{error}</p>}
          </div>

          {result && !busy && (
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-green-50 rounded-2xl border border-green-200 text-sm" role="status">
              <div className="flex items-start gap-2.5 min-w-0">
                <span className="text-green-600 font-bold text-lg leading-none mt-0.5 shrink-0">✓</span>
                <div className="min-w-0">
                  <p className="font-bold text-navy break-all">{result.name}</p>
                  <p className="text-xs text-slate-600 tabular mt-0.5">{result.pages} page{result.pages === 1 ? '' : 's'} · {formatSize(result.blob.size)}</p>
                </div>
              </div>
              <div className="flex gap-2 w-full sm:w-auto">
                <button type="button" className="btn-outline flex-1 sm:flex-none" onClick={openPreview}>
                  <IconRenderer name="eye" className="w-4 h-4" /> Preview
                </button>
                <button type="button" className="btn-primary flex-1 sm:flex-none" onClick={() => downloadBlob(result.blob, result.name)}>
                  <IconRenderer name="download" className="w-4 h-4" /> Download
                </button>
              </div>
            </div>
          )}
        </>
      )}

      <input
        ref={addInput}
        type="file"
        multiple
        accept="application/pdf,.pdf,image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={e => { const f = Array.from(e.target.files || []); e.target.value = ''; if (f.length) void appendFiles(f); }}
      />

      {editorAt !== null && (
        <Suspense fallback={<div className="fixed inset-0 z-[1100] bg-white/80 flex items-center justify-center text-sm text-slate-500">Opening editor...</div>}>
          <PdfCanvasEditor
            pages={pages}
            docs={docs}
            startIndex={editorAt}
            onClose={next => {
              setEditorAt(null);
              const changed = next.some((p, i) => p.objects !== pages[i]?.objects);
              if (changed) commit(next);
            }}
          />
        </Suspense>
      )}

      {previewUrl && result && (
        <PdfViewerModal
          title={result.name}
          sourceUrl={previewUrl}
          downloadUrl={previewUrl}
          onDownload={() => downloadBlob(result.blob, result.name)}
          onClose={closePreview}
        />
      )}

      <PrivacyNote />
    </div>
  );
}

/** Password-protected PDF: ask the password (on device), then open an unlocked copy for editing. */
async function unlockForEdit(file: File): Promise<ArrayBuffer> {
  const { askPassword } = await import('../../utils/pdfPassword');
  const { unlockPdfFile } = await import('../../utils/tools/unlockPdf');
  let wrong = false;
  for (;;) {
    const pw = await askPassword(file.name, wrong);
    if (pw === null) throw new Error('This PDF is password protected. Enter the password to edit it.');
    try {
      const res = await unlockPdfFile(file, pw);
      showToast('PDF unlocked for editing');
      return await res.blob.arrayBuffer();
    } catch (e: any) {
      if (/wrong password|enter the pdf password/i.test(e?.message || '')) { wrong = true; continue; }
      throw e;
    }
  }
}

const thumbKey = (p: PageItem) => (p.src.kind === 'pdf' ? `${p.src.doc}:${p.src.index}` : p.key);

function numberPreview(opts: EditOptions, i: number, count: number): { text: string; pos: NumberPosition } | null {
  if (!opts.numbers.enabled) return null;
  if (opts.numbers.skipFirst && i === 0) return null;
  const start = opts.numbers.start;
  const n = start + (opts.numbers.skipFirst ? i - 1 : i);
  const total = start + (opts.numbers.skipFirst ? count - 2 : count - 1);
  const f = opts.numbers.format;
  const text = f === 'page_n' ? `Page ${n}` : f === 'n_of_total' ? `${n} / ${total}` : f === 'page_n_of_total' ? `Page ${n} of ${total}` : f === 'dash' ? `- ${n} -` : String(n);
  return { text, pos: opts.numbers.position };
}

/* ---------------- small UI parts ---------------- */
function ToolbarBtn({ icon: Icon, label, onClick, disabled, danger, active }: { icon: any; label: string; onClick: () => void; disabled?: boolean; danger?: boolean; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      className={`shrink-0 flex flex-col items-center justify-center gap-0.5 min-w-[58px] h-12 px-2 rounded-xl text-[11px] font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${active ? 'bg-primary/15 text-navy' : danger ? 'text-status-danger hover:bg-status-danger-bg' : 'text-navy hover:bg-surface-muted'}`}
    >
      <Icon className="w-[18px] h-[18px]" aria-hidden="true" />
      <span className="leading-none whitespace-nowrap">{label}</span>
    </button>
  );
}
const Divider = () => <span className="w-px h-8 bg-line shrink-0 mx-0.5" aria-hidden="true" />;

function SettingsCard({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-white p-4 sm:p-6 shadow-sm space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-navy text-base">{title}</h2>
        <button type="button" onClick={onClose} className="w-9 h-9 rounded-lg flex items-center justify-center text-navy hover:bg-surface-muted" aria-label="Close settings"><X className="w-5 h-5" /></button>
      </div>
      {children}
    </div>
  );
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <span className="block text-xs font-bold text-slate-500 mb-1.5">{label}</span>
      {children}
    </div>
  );
}
function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex items-center gap-3 cursor-pointer select-none">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${checked ? 'bg-navy' : 'bg-line-strong'}`}
      >
        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : ''}`} />
      </button>
      <span className="text-sm font-semibold text-navy">{label}</span>
    </label>
  );
}
function ColorRow({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const list = ['#000000', '#333333', '#000080', '#DC2626', '#15803D', '#E87516', '#7C3AED'];
  return (
    <div className="flex items-center gap-2 flex-wrap">
      {list.map(c => (
        <button key={c} type="button" onClick={() => onChange(c)} className={`w-7 h-7 rounded-full ${value.toUpperCase() === c ? 'ring-2 ring-navy ring-offset-2' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} />
      ))}
      <label className="w-7 h-7 rounded-full border border-line-strong overflow-hidden relative cursor-pointer" style={{ background: 'conic-gradient(red, yellow, lime, aqua, blue, magenta, red)' }} title="Custom colour">
        <input type="color" value={value} onChange={e => onChange(e.target.value.toUpperCase())} className="absolute inset-0 opacity-0 cursor-pointer" aria-label="Custom colour" />
      </label>
    </div>
  );
}

function PageCard({ page, index, count, thumb, selected, numberText, opts, dragging, onToggle, onRotate, onDelete, onDuplicate, onEdit, onMove, onBlankAfter, onDragStart, onDragEnd, onDropHere }: {
  page: PageItem; index: number; count: number; thumb?: string; selected: boolean; numberText: { text: string; pos: NumberPosition } | null; opts: EditOptions; dragging: boolean;
  onToggle: () => void; onRotate: (d: number) => void; onDelete: () => void; onDuplicate: () => void; onEdit: () => void;
  onMove: (d: number) => void; onBlankAfter: () => void; onDragStart: () => void; onDragEnd: () => void; onDropHere: () => void;
}) {
  const disp = displaySize(page);
  const userRot = page.rotation;
  const innerW = userRot % 180 ? (disp.h / disp.w) * 100 : 100;
  const [over, setOver] = useState(false);
  const np = numberText;
  return (
    <div
      draggable
      onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', page.key); } catch { /* ignore */ } onDragStart(); }}
      onDragEnd={onDragEnd}
      onDragOver={e => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); onDropHere(); }}
      className={`group relative rounded-2xl border bg-white p-2 shadow-sm transition-colors ${selected ? 'border-navy ring-2 ring-navy/20' : over ? 'border-primary' : 'border-line hover:border-line-strong'} ${dragging ? 'opacity-40' : ''}`}
    >
      <button
        type="button"
        onClick={onEdit}
        className="relative block w-full overflow-hidden rounded-lg bg-surface-muted border border-line"
        style={{ aspectRatio: `${disp.w} / ${disp.h}` }}
        aria-label={`Edit page ${index + 1}`}
      >
        {page.src.kind === 'blank' ? (
          <span className="absolute inset-0 bg-white" />
        ) : thumb ? (
          <img
            src={thumb}
            alt=""
            draggable={false}
            className="absolute top-1/2 left-1/2 max-w-none bg-white"
            style={{ width: `${innerW}%`, transform: `translate(-50%, -50%) rotate(${userRot}deg)`, objectFit: 'contain', ...(page.src.kind === 'image' ? { aspectRatio: `${page.w} / ${page.h}` } : {}) }}
          />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-[11px] text-slate-400">Loading...</span>
        )}
        <ThumbOverlay page={page} opts={opts} index={index} count={count} />
        {np && (
          <span className={`absolute text-[9px] font-semibold text-slate-700 bg-white/80 px-1 rounded ${np.pos[0] === 't' ? 'top-1' : 'bottom-1'} ${np.pos[1] === 'l' ? 'left-1' : np.pos[1] === 'r' ? 'right-1' : 'left-1/2 -translate-x-1/2'}`}>{np.text}</span>
        )}
        {page.objects.length > 0 && (
          <span className="absolute top-1.5 right-1.5 badge bg-navy text-white"><PenSquare className="w-3 h-3 mr-1" />{page.objects.length}</span>
        )}
        <span className="absolute inset-0 flex items-center justify-center bg-navy/0 group-hover:bg-navy/10 transition-colors">
          <span className="opacity-0 group-hover:opacity-100 transition-opacity badge bg-white text-navy shadow"><PenSquare className="w-3 h-3 mr-1" /> Edit</span>
        </span>
      </button>
      <label className="absolute top-3.5 left-3.5 w-6 h-6 rounded-md bg-white/95 border border-line-strong shadow-sm flex items-center justify-center cursor-pointer">
        <input type="checkbox" checked={selected} onChange={onToggle} className="w-4 h-4 accent-[#000080]" aria-label={`Select page ${index + 1}`} />
      </label>
      <div className="flex items-center justify-between pt-2 px-0.5">
        <span className="text-xs font-bold text-navy tabular">{index + 1}</span>
        <div className="flex items-center gap-0.5">
          <IconBtn label="Rotate left" onClick={() => onRotate(-90)}><RotateCcw className="w-3.5 h-3.5" /></IconBtn>
          <IconBtn label="Rotate right" onClick={() => onRotate(90)}><RotateCw className="w-3.5 h-3.5" /></IconBtn>
          <IconBtn label="Delete page" onClick={onDelete} danger><Trash2 className="w-3.5 h-3.5" /></IconBtn>
        </div>
      </div>
      <div className="flex items-center justify-between px-0.5">
        <div className="flex items-center gap-0.5">
          <IconBtn label="Move left" onClick={() => onMove(-1)} disabled={index === 0}><ArrowLeft className="w-3.5 h-3.5" /></IconBtn>
          <IconBtn label="Move right" onClick={() => onMove(1)} disabled={index === count - 1}><ArrowRight className="w-3.5 h-3.5" /></IconBtn>
        </div>
        <div className="flex items-center gap-0.5">
          <IconBtn label="Duplicate page" onClick={onDuplicate}><Copy className="w-3.5 h-3.5" /></IconBtn>
          <IconBtn label="Blank page after" onClick={onBlankAfter}><Plus className="w-3.5 h-3.5" /></IconBtn>
        </div>
      </div>
    </div>
  );
}
/**
 * Live preview of the page's edits on its thumbnail: same normalised display
 * coordinates as the canvas editor, drawn as one scalable SVG.
 */
const FONT_PREVIEW: Record<string, string> = {
  sans: 'Poppins, "Noto Sans", "Noto Sans Devanagari", Arial, sans-serif',
  serif: '"Times New Roman", "Noto Serif", Georgia, serif',
  mono: '"Courier New", monospace',
  hand: '"Segoe Script", "Bradley Hand", "Comic Sans MS", cursive',
};
function ThumbOverlay({ page, opts, index, count }: { page: PageItem; opts: EditOptions; index: number; count: number }) {
  const d = displaySize(page);
  const W = d.w; const H = d.h;
  const wm = opts.watermark;
  const hf = opts.headerFooter;
  const hfText = (t: string) => t.replace(/\{n\}/g, String(index + 1)).replace(/\{total\}/g, String(count)).trim();
  const header = hfText(hf.header); const footer = hfText(hf.footer);
  if (!page.objects.length && !(wm.enabled && wm.text.trim()) && !header && !footer) return null;
  const anchor = hf.align === 'left' ? 'start' : hf.align === 'right' ? 'end' : 'middle';
  const hx = hf.align === 'left' ? 18 : hf.align === 'right' ? W - 18 : W / 2;
  return (
    <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      {page.objects.map(o => <ThumbObj key={o.id} o={o} W={W} H={H} />)}
      {header && <text x={hx} y={18 + hf.size} fontSize={hf.size} fill={hf.color} textAnchor={anchor} fontFamily={FONT_PREVIEW.sans}>{header}</text>}
      {footer && <text x={hx} y={H - 18 - hf.size * 0.3} fontSize={hf.size} fill={hf.color} textAnchor={anchor} fontFamily={FONT_PREVIEW.sans}>{footer}</text>}
      {wm.enabled && wm.text.trim() && (
        <text x={W / 2} y={H / 2} fontSize={wm.size} fontWeight={700} fill={wm.color} fillOpacity={wm.opacity} textAnchor="middle" dominantBaseline="middle"
          fontFamily={FONT_PREVIEW.sans} transform={`rotate(${-wm.angle} ${W / 2} ${H / 2})`}>{wm.text.trim()}</text>
      )}
    </svg>
  );
}
function ThumbObj({ o, W, H }: { o: EditObj; W: number; H: number }) {
  const x = o.x * W; const y = o.y * H; const w = Math.max(0.5, o.w * W); const h = Math.max(0.5, o.h * H);
  switch (o.type) {
    case 'whiteout': return <rect x={x} y={y} width={w} height={h} fill={o.color || '#fff'} />;
    case 'highlight': return <rect x={x} y={y} width={w} height={h} fill={o.color} fillOpacity={0.45} style={{ mixBlendMode: 'multiply' }} />;
    case 'rect': return <rect x={x} y={y} width={w} height={h} fill={o.fill || 'none'} stroke={o.stroke} strokeWidth={Math.max(0.5, o.width * W)} />;
    case 'ellipse': return <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} fill={o.fill || 'none'} stroke={o.stroke} strokeWidth={Math.max(0.5, o.width * W)} />;
    case 'image': return <image href={o.src} x={x} y={y} width={w} height={h} preserveAspectRatio="none" opacity={o.opacity ?? 1} />;
    case 'draw': return (
      <g>
        {o.strokes.map((s, i) => {
          const pts: string[] = [];
          for (let k = 0; k + 1 < s.length; k += 2) pts.push(`${x + s[k] * w},${y + s[k + 1] * h}`);
          return <polyline key={i} points={pts.join(' ')} fill="none" stroke={o.color} strokeWidth={Math.max(0.5, o.width * W)} strokeLinecap="round" strokeLinejoin="round" />;
        })}
      </g>
    );
    case 'line': {
      const a = { x, y: o.dir === 0 ? y : y + h }; const b = { x: x + w, y: o.dir === 0 ? y + h : y };
      const [p1, p2] = o.rev ? [b, a] : [a, b];
      const sw = Math.max(0.5, o.width * W); const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x); const L = sw * 4;
      return (
        <g>
          <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={o.color} strokeWidth={sw} strokeLinecap="round" />
          {o.arrow && <polygon fill={o.color} points={`${p2.x},${p2.y} ${p2.x - L * Math.cos(ang - 0.45)},${p2.y - L * Math.sin(ang - 0.45)} ${p2.x - L * Math.cos(ang + 0.45)},${p2.y - L * Math.sin(ang + 0.45)}`} />}
        </g>
      );
    }
    case 'text': {
      const fs = o.size * H;
      return (
        <foreignObject x={x} y={y} width={w} height={Math.max(h, fs * 1.3)}>
          <div style={{
            fontFamily: FONT_PREVIEW[o.font] || FONT_PREVIEW.sans, fontSize: fs, lineHeight: 1.25, color: o.color,
            fontWeight: o.bold ? 700 : 400, fontStyle: o.italic ? 'italic' : 'normal', textDecoration: o.underline ? 'underline' : 'none',
            textAlign: o.align, padding: `0 ${fs * 0.15}px`, background: o.bg || 'transparent', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
          }}>{o.text}</div>
        </foreignObject>
      );
    }
    default: return null;
  }
}

function IconBtn({ label, onClick, children, danger, disabled }: { label: string; onClick: () => void; children: React.ReactNode; danger?: boolean; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={label} aria-label={label}
      className={`w-7 h-7 rounded-lg flex items-center justify-center disabled:opacity-30 ${danger ? 'text-status-danger hover:bg-status-danger-bg' : 'text-navy hover:bg-surface-muted'}`}>
      {children}
    </button>
  );
}

