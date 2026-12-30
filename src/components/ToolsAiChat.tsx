import { useEffect, useRef, useState } from 'react';
import { CornerLeftUp } from 'lucide-react';
import { IconRenderer } from './Icons';
import { showToast } from './Toast';
import { imagesToPdf } from '../utils/imagesToPdf';
import { countPdfPages, renderPdfToImages, type RenderedPage } from '../utils/pdfToImages';
import {
  askIntent, checkPlan, formatAiTest, runAiTest, describePlan, isImageFile, isPdfFile,
  type FileInfo, type IntentResult, type ToolPlan,
} from '../utils/toolsIntent';

/* AI chat on /tools: AI only picks the tool + settings, the real browser tool does the work. */

interface Attached { id: string; file: File; pages?: number }

type Msg =
  | { id: string; role: 'user'; text: string; files: string[] }
  | { id: string; role: 'bot'; text: string; offerButtons?: boolean }
  | { id: string; role: 'plan'; plan: ToolPlan; state: 'ready' | 'running' | 'done' | 'cancelled' }
  | { id: string; role: 'progress'; text: string; done: number; total: number }
  | { id: string; role: 'images'; pages: RenderedPage[]; ext: string; base: string }
  | { id: string; role: 'pdf'; blob: Blob; name: string; pages: number };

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
async function pdfPageCount(blob: Blob): Promise<number> {
  const text = new TextDecoder('latin1').decode(await blob.arrayBuffer());
  return (text.match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
}

const SUGGESTIONS = ['Convert this PDF to images', 'Make a PDF from these photos', 'Only page 2 as PNG'];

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

function PlanEditor({ plan, onChange }: { plan: ToolPlan; onChange: (p: ToolPlan) => void }) {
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
  const a = plan.args;
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
      <Toggle value={a.pageSize} options={[['a4', 'A4'], ['fit', 'Same as image']]} onChange={v => onChange({ ...plan, args: { ...a, pageSize: v } })} />
      <Toggle value={a.order} options={[['as_uploaded', 'Same'], ['reverse', 'Reverse'], ['by_name', 'By name']]} onChange={v => onChange({ ...plan, args: { ...a, order: v } })} />
    </div>
  );
}

export function ToolsAiChat() {
  const [files, setFiles] = useState<Attached[]>([]);
  const [text, setText] = useState('');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [thinking, setThinking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const lastPlan = useRef<ToolPlan | null>(null);
  const history = useRef<string[]>([]);
  const sending = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const urls = useRef<string[]>([]);

  useEffect(() => () => urls.current.forEach(u => URL.revokeObjectURL(u)), []);
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }); }, [msgs, thinking]);

  const push = (m: Msg) => setMsgs(prev => [...prev, m]);
  const patch = (id: string, fn: (m: Msg) => Msg) => setMsgs(prev => prev.map(m => (m.id === id ? fn(m) : m)));

  const addFiles = async (list: File[]) => {
    if (!list.length) return;
    const next: Attached[] = list.map(file => ({ id: uid(), file }));
    setFiles(prev => [...prev, ...next]);
    for (const a of next) {
      if (isPdfFile(a.file)) {
        const pages = await countPdfPages(a.file);
        setFiles(prev => prev.map(x => (x.id === a.id ? { ...x, pages } : x)));
      }
    }
  };

  const infos = (): FileInfo[] => files.map(f => ({ name: f.file.name, type: f.file.type, size: f.file.size, pages: f.pages }));

  const handle = (result: IntentResult) => {
    if (result.kind === 'reply') {
      push({ id: uid(), role: 'bot', text: result.message, offerButtons: result.offerButtons });
      return;
    }
    lastPlan.current = result.plan;
    if (result.note) push({ id: uid(), role: 'bot', text: result.note });
    push({ id: uid(), role: 'plan', plan: result.plan, state: 'ready' });
  };

  const send = async (raw?: string) => {
    const message = (raw ?? text).trim();
    if (thinking || busy || sending.current) return;
    if (!message && !files.length) { inputRef.current?.click(); return; }
    if (message.toLowerCase().replace(/\s+/g, '') === 'ai-test') {
      push({ id: uid(), role: 'user', text: message, files: [] });
      setText('');
      setThinking(true);
      try { push({ id: uid(), role: 'bot', text: formatAiTest(await runAiTest()) }); } finally { setThinking(false); }
      return;
    }
    push({ id: uid(), role: 'user', text: message || 'Convert', files: files.map(f => f.file.name) });
    setText('');
    setThinking(true);
    sending.current = true;
    const said = message || 'Convert this';
    try {
      handle(await askIntent(said, infos(), lastPlan.current, history.current));
    } finally {
      history.current = [...history.current, said].slice(-6);
      sending.current = false;
      setThinking(false);
    }
  };

  const pickTool = (tool: ToolPlan['tool']) => {
    const prev = lastPlan.current?.tool === tool ? lastPlan.current : null; // keep earlier choices
    const plan: ToolPlan = prev ? prev : tool === 'pdf_to_image'
      ? { tool, args: { format: 'jpeg', quality: 'high', pages: 'all', fileIndex: 0 } }
      : { tool, args: { pageSize: 'a4', order: 'as_uploaded' } };
    handle(checkPlan(plan, infos()));
  };

  const run = async (msgId: string, plan: ToolPlan) => {
    const checked = checkPlan(plan, infos());
    if (checked.kind === 'reply') { push({ id: uid(), role: 'bot', text: checked.message }); return; }
    plan = checked.plan;
    lastPlan.current = plan;
    setEditing(null);
    setBusy(true);
    patch(msgId, m => (m.role === 'plan' ? { ...m, plan, state: 'running' } : m));
    const progId = uid();
    try {
      if (plan.tool === 'pdf_to_image') {
        const src = files[plan.args.fileIndex].file;
        push({ id: progId, role: 'progress', text: 'Converting', done: 0, total: 0 });
        const pages = await renderPdfToImages(src, plan.args, (done, total) =>
          patch(progId, m => (m.role === 'progress' ? { ...m, done, total } : m)));
        pages.forEach(p => urls.current.push(p.url));
        setMsgs(prev => prev.filter(m => m.id !== progId));
        push({ id: uid(), role: 'images', pages, ext: plan.args.format === 'png' ? 'png' : 'jpg', base: baseName(src.name) });
        if (pages.some(p => p.blankWarning)) push({ id: uid(), role: 'bot', text: 'Some pages look blank (all white). The PDF may really have blank pages, please check.' });
        showToast(`${pages.length} page${pages.length > 1 ? 's' : ''} converted`);
      } else {
        let imgs = files.filter(f => isImageFile(f.file)).map(f => f.file);
        if (plan.args.order === 'reverse') imgs = [...imgs].reverse();
        if (plan.args.order === 'by_name') imgs = [...imgs].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        push({ id: progId, role: 'progress', text: 'Creating PDF', done: 0, total: imgs.length });
        const blob = await imagesToPdf(imgs, plan.args.pageSize);
        const count = await pdfPageCount(blob);
        setMsgs(prev => prev.filter(m => m.id !== progId));
        const name = imgs.length === 1 ? `${baseName(imgs[0].name)}.pdf` : `images-${imgs.length}-pages.pdf`;
        push({ id: uid(), role: 'pdf', blob, name, pages: count || imgs.length });
        if (count && count !== imgs.length) push({ id: uid(), role: 'bot', text: `The PDF has ${count} pages but you added ${imgs.length} photos. Please try again.` });
        showToast('PDF created');
      }
      patch(msgId, m => (m.role === 'plan' ? { ...m, state: 'done' } : m));
    } catch (e: any) {
      setMsgs(prev => prev.filter(m => m.id !== progId));
      patch(msgId, m => (m.role === 'plan' ? { ...m, state: 'ready' } : m));
      const msg = e?.name === 'PasswordException' ? 'This PDF is password protected.' : (e?.message || 'Something went wrong. Please try again.');
      push({ id: uid(), role: 'bot', text: msg });
    } finally {
      setBusy(false);
    }
  };

  const downloadAll = async (pages: RenderedPage[], base: string, ext: string) => {
    for (const p of pages) {
      downloadBlob(p.blob, `${base}-page-${p.index}.${ext}`);
      await new Promise(r => setTimeout(r, 350));
    }
  };

  const boxClass = drag ? 'border-primary bg-primary/5' : 'border-line bg-white';

  return (
    <div className="max-w-3xl mx-auto w-full space-y-2.5">
    <section
      className={`rounded-2xl border-2 ${boxClass} shadow-sm p-3 sm:p-5 space-y-3 transition w-full`}
      onDragOver={e => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={e => { e.preventDefault(); setDrag(false); addFiles(Array.from(e.dataTransfer.files || [])); }}
      aria-label="AI tools chat"
    >
      {(msgs.length > 0 || thinking) && (
        <div ref={listRef} className="no-scrollbar max-h-[28rem] overflow-y-auto space-y-2.5">
          {msgs.map(m => {
            if (m.role === 'user') return (
              <div key={m.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-br-md bg-navy text-white px-3 py-2 text-sm">
                  {m.files.length > 0 && <p className="text-[11px] opacity-80 break-all mb-0.5">📎 {m.files.join(', ')}</p>}
                  <p className="whitespace-pre-wrap break-words">{m.text}</p>
                </div>
              </div>
            );
            if (m.role === 'bot') return (
              <div key={m.id} className="max-w-[90%] space-y-2">
                <div className="rounded-2xl rounded-bl-md bg-surface-muted border border-line px-3 py-2 text-sm text-navy whitespace-pre-wrap">{m.text}</div>
                {m.offerButtons && (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="btn-outline" onClick={() => pickTool('pdf_to_image')}><IconRenderer name="image" className="w-4 h-4" /> PDF to Image</button>
                    <button type="button" className="btn-outline" onClick={() => pickTool('images_to_pdf')}><IconRenderer name="file-text" className="w-4 h-4" /> Images to PDF</button>
                  </div>
                )}
              </div>
            );
            if (m.role === 'plan') return (
              <div key={m.id} className="max-w-[95%] rounded-2xl border border-line bg-white p-3 shadow-sm">
                <div className="flex flex-wrap items-center gap-1.5">
                  {describePlan(m.plan).map((p, i) => (
                    <span key={i} className={`badge ${i === 0 ? 'bg-navy text-white' : 'bg-primary/10 text-navy border border-line'}`}>{p}</span>
                  ))}
                </div>
                {m.state === 'ready' && editing === m.id && (
                  <PlanEditor plan={m.plan} onChange={plan => { lastPlan.current = plan; patch(m.id, x => (x.role === 'plan' ? { ...x, plan } : x)); }} />
                )}
                {m.state === 'ready' && (
                  <div className="flex gap-2 pt-2.5">
                    <button type="button" className="btn-primary flex-1" disabled={busy} onClick={() => run(m.id, m.plan)}>
                      <IconRenderer name="bolt" className="w-4 h-4" /> Start
                    </button>
                    <button type="button" className="btn-outline" disabled={busy} onClick={() => setEditing(editing === m.id ? null : m.id)}>
                      {editing === m.id ? 'Done' : 'Change'}
                    </button>
                  </div>
                )}
                {m.state === 'running' && <p className="text-xs text-slate-500 pt-2">Working…</p>}
                {m.state === 'done' && <p className="text-xs text-green-700 font-semibold pt-2">✓ Done</p>}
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
                      <div className="aspect-[3/4] bg-surface-muted rounded-xl overflow-hidden flex items-center justify-center">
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
            return (
              <div key={m.id} className="flex items-center gap-2 p-2.5 bg-green-50 rounded-lg border border-green-200 text-sm text-slate-700 min-w-0">
                <span className="text-green-600 font-bold shrink-0">✓</span>
                <span className="flex-1 min-w-0 break-all leading-snug">{m.name} <span className="text-xs text-slate-500">· {m.pages} page{m.pages > 1 ? 's' : ''}</span></span>
                <span className="shrink-0 text-xs font-semibold text-slate-600 tabular">{fmtSize(m.blob.size)}</span>
                <button type="button" onClick={() => downloadBlob(m.blob, m.name)}
                  className="w-9 h-9 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition shrink-0" title="Download">
                  <IconRenderer name="download" className="w-4 h-4" />
                </button>
              </div>
            );
          })}
          {thinking && <p className="text-sm text-slate-500 flex items-center gap-2"><IconRenderer name="refresh" className="w-4 h-4 animate-spin" /> Thinking…</p>}
        </div>
      )}

      {files.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {files.map(f => (
            <span key={f.id} className="inline-flex items-center gap-1.5 max-w-full rounded-full border border-green-500 bg-green-50 pl-2.5 pr-1 py-0.5 text-xs text-green-800">
              <span className="truncate max-w-[12rem]">{f.file.name}</span>
              <span className="text-slate-500 tabular shrink-0">{fmtSize(f.file.size)}{f.pages ? ` · ${f.pages}p` : ''}</span>
              <button type="button" disabled={busy} onClick={() => setFiles(prev => prev.filter(x => x.id !== f.id))}
                className="w-5 h-5 rounded-full flex items-center justify-center hover:bg-green-100" title="Remove">
                <IconRenderer name="x" className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      <form className="flex items-end gap-2" onSubmit={e => { e.preventDefault(); send(); }}>
        <button type="button" onClick={() => inputRef.current?.click()} disabled={busy}
          className="w-11 h-11 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition shrink-0" title="Attach file">
          <IconRenderer name="plus" className="w-5 h-5" />
        </button>
        <textarea
          ref={textRef}
          value={text}
          rows={1}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder="Example: convert this PDF to images"
          className="no-scrollbar flex-1 min-h-11 max-h-40 overflow-y-auto resize-none rounded-xl border border-line px-3 py-2.5 text-sm leading-5 text-navy focus:outline-none focus:border-primary"
          aria-label="Command"
        />
        <button type="submit" disabled={thinking || busy}
          className="w-11 h-11 rounded-full bg-navy text-white flex items-center justify-center disabled:opacity-50 shrink-0" title="Send">
          <IconRenderer name="paper-plane" className="w-4 h-4" />
        </button>
        <input ref={inputRef} type="file" multiple className="hidden"
          onChange={e => { addFiles(Array.from(e.target.files || [])); e.target.value = ''; }} />
      </form>

    </section>
      <div className="flex flex-wrap justify-center gap-1.5 px-1">
        {SUGGESTIONS.map(s => (
          <button key={s} type="button" onClick={() => { setText(s); textRef.current?.focus(); }}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1 text-xs text-navy hover:border-primary hover:bg-primary/5 transition">
            <CornerLeftUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />{s}
          </button>
        ))}
      </div>
    </div>
  );
}
