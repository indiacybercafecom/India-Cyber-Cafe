import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, CornerLeftUp, Download, X } from 'lucide-react';
import { PdfViewerModal } from '../src/components/PdfViewerModal';
import { IconRenderer } from '../src/components/Icons';
import { SEO } from '../src/components/SEO';
import { showToast } from '../src/components/Toast';
import {
  HINTS,
  ILOVE_TOOLS,
  SLASH_COMMANDS,
  SUGGESTIONS,
  baseName,
  clearExtChat,
  createEmptyVault,
  currentActiveIds,
  downloadBlob,
  fmtSize,
  hydrateRecords,
  isImageFile,
  isPdfFile,
  loadExtChat,
  parseLocalMind,
  registerOutputs,
  registerUploads,
  runIloveHealthTest,
  runIloveTask,
  saveExtChat,
  selectTimelineIds,
  stripSlashPrefix,
  uid,
  type ExtDraftFile,
  type ExtImageItem,
  type ExtMsg,
  type ExtVaultState,
} from './iloveMind';

type Viewer =
  | { kind: 'img'; items: ExtImageItem[]; start: number; tempUrl?: string }
  | { kind: 'pdf'; url: string; blob: Blob; name: string };

function ImageViewer({
  items,
  start,
  onClose,
}: {
  items: ExtImageItem[];
  start: number;
  onClose: () => void;
}) {
  const [i, setI] = useState(start);
  const touchX = useRef<number | null>(null);
  const p = items[i];
  const go = (d: number) => setI(v => Math.min(items.length - 1, Math.max(0, v + d)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, []);

  if (!p) return null;
  const ext = (p.name.split('.').pop() || 'IMG').toUpperCase();

  return (
    <div className="fixed inset-0 app-safe-inset z-[3000] flex flex-col bg-black/10 backdrop-blur-md" role="dialog" aria-modal="true">
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 text-navy">
        <button
          type="button"
          onClick={onClose}
          className="w-10 h-10 shrink-0 rounded-full bg-white text-navy shadow-md hover:bg-surface-muted flex items-center justify-center"
          title="Close"
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>
        <p className="min-w-0 max-w-[70%] mx-auto rounded-full bg-white/90 shadow-md px-3 py-1.5 text-center text-sm font-semibold text-navy truncate tabular">
          {p.name}
          {items.length > 1 ? ` · ${i + 1}/${items.length}` : ''}
          <span className="text-slate-500 font-medium"> · {fmtSize(p.blob.size)} · {ext}</span>
        </p>
        <button
          type="button"
          onClick={() => downloadBlob(p.blob, p.name)}
          className="w-10 h-10 shrink-0 rounded-full bg-primary text-navy shadow-md hover:opacity-90 flex items-center justify-center"
          title="Download"
          aria-label="Download"
        >
          <Download className="w-5 h-5" />
        </button>
      </div>
      <div
        className="relative flex-1 min-h-0 flex items-center justify-center p-3"
        onClick={e => {
          if (e.target === e.currentTarget) onClose();
        }}
        onTouchStart={e => {
          touchX.current = e.touches[0].clientX;
        }}
        onTouchEnd={e => {
          if (touchX.current == null) return;
          const dx = e.changedTouches[0].clientX - touchX.current;
          touchX.current = null;
          if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
        }}
      >
        <img src={p.url} alt={p.name} className="max-w-full max-h-full object-contain rounded-xl bg-white shadow-2xl select-none" draggable={false} />
        {items.length > 1 && i > 0 && (
          <button
            type="button"
            onClick={() => go(-1)}
            className="absolute left-2 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white shadow-md hover:bg-surface-muted text-navy flex items-center justify-center"
            aria-label="Previous"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}
        {items.length > 1 && i < items.length - 1 && (
          <button
            type="button"
            onClick={() => go(1)}
            className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white shadow-md hover:bg-surface-muted text-navy flex items-center justify-center"
            aria-label="Next"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * /extention — Same chat UI/UX as /tools, powered solely by /ilovepdf (32 iLoveAPI tools)
 * with a built-in local multilingual mind (zero local browser tools, zero Gemini calls).
 */
export function ExtentionPage() {
  const [draftFiles, setDraftFiles] = useState<ExtDraftFile[]>([]);
  const [text, setText] = useState('');
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const [msgs, setMsgs] = useState<ExtMsg[]>([]);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [hint, setHint] = useState(0);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const vaultRef = useRef<ExtVaultState>(createEmptyVault());
  const runAbortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const slashMirrorRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const createdUrlsRef = useRef<string[]>([]);

  const trackUrl = (blob: Blob) => {
    const u = URL.createObjectURL(blob);
    createdUrlsRef.current.push(u);
    return u;
  };

  const push = (m: ExtMsg) => setMsgs(prev => [...prev, m]);

  // Restore saved chat & vault from IndexedDB
  useEffect(() => {
    let alive = true;
    loadExtChat().then(saved => {
      if (!alive) return;
      if (saved) {
        const v = createEmptyVault();
        for (const r of saved.records || []) {
          if (r?.id && r.file) v.records.set(r.id, r);
        }
        v.originalIds = (saved.originalIds || []).filter(id => v.records.has(id));
        v.timeline = Array.isArray(saved.timeline) ? saved.timeline : [];
        v.cursor = typeof saved.cursor === 'number' ? Math.min(saved.cursor, v.timeline.length - 1) : v.timeline.length - 1;
        vaultRef.current = v;
        setDraftFiles(Array.isArray(saved.draftFiles) ? saved.draftFiles : []);
        setMsgs(
          (saved.msgs || []).map(m => {
            if (m.role === 'images') {
              return {
                ...m,
                items: (m.items || []).map(it => ({ ...it, url: trackUrl(it.blob) })),
              };
            }
            return m;
          }),
        );
      }
      setHydrated(true);
    });
    return () => {
      alive = false;
      createdUrlsRef.current.forEach(u => URL.revokeObjectURL(u));
      createdUrlsRef.current = [];
    };
  }, []);

  // Persist changes to IndexedDB (debounced)
  useEffect(() => {
    if (!hydrated) return;
    const t = setTimeout(() => {
      const v = vaultRef.current;
      saveExtChat({
        msgs,
        draftFiles,
        records: Array.from(v.records.values()),
        originalIds: v.originalIds,
        timeline: v.timeline,
        cursor: v.cursor,
      });
    }, 350);
    return () => clearTimeout(t);
  }, [msgs, draftFiles, hydrated]);

  // Auto-resize textarea
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  // Auto-scroll messages
  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
    }
  }, [msgs.length, busy]);

  // Cycle placeholder hints
  useEffect(() => {
    if (text) return;
    const id = setInterval(() => setHint(h => (h + 1) % HINTS.length), 2500);
    return () => clearInterval(id);
  }, [text]);

  const addFiles = (files: File[]) => {
    if (!files.length) return;
    setDraftFiles(prev => [...prev, ...files.map(file => ({ id: uid(), file }))]);
  };

  const openPdf = (blob: Blob, name: string) => {
    setViewer({ kind: 'pdf', url: URL.createObjectURL(blob), blob, name });
  };

  const openAttached = (file: File) => {
    if (isPdfFile(file)) return openPdf(file, file.name);
    if (isImageFile(file)) {
      const url = URL.createObjectURL(file);
      setViewer({
        kind: 'img',
        start: 0,
        tempUrl: url,
        items: [{ name: file.name, mime: file.type || 'image/png', size: file.size, blob: file, url }],
      });
      return;
    }
    showToast('Preview is available for PDFs and images.');
  };

  const closeViewer = () => {
    if (viewer?.kind === 'pdf') URL.revokeObjectURL(viewer.url);
    if (viewer?.kind === 'img' && viewer.tempUrl) URL.revokeObjectURL(viewer.tempUrl);
    setViewer(null);
  };

  const clearChat = async () => {
    setConfirmClear(false);
    setMsgs([]);
    setDraftFiles([]);
    vaultRef.current = createEmptyVault();
    createdUrlsRef.current.forEach(u => URL.revokeObjectURL(u));
    createdUrlsRef.current = [];
    await clearExtChat();
  };

  const downloadAll = async (items: ExtImageItem[]) => {
    for (const it of items) {
      downloadBlob(it.blob, it.name);
      await new Promise(r => setTimeout(r, 320));
    }
  };

  const cancelRun = () => {
    runAbortRef.current?.abort();
  };

  const send = async () => {
    const raw = text.trim();
    if (busy && raw && /^(cancel|ruko|stop)$/i.test(stripSlashPrefix(raw).body)) {
      push({ id: uid(), role: 'user', text: raw, files: [] });
      setText('');
      cancelRun();
      return;
    }
    if (busy) return;
    if (!raw && !draftFiles.length) {
      inputRef.current?.click();
      return;
    }

    const v = vaultRef.current;
    const draftSnap = draftFiles.slice();
    if (draftSnap.length) {
      setDraftFiles([]);
      registerUploads(v, draftSnap);
    }
    const activeNow = draftSnap.length ? draftSnap.map(d => d.id) : currentActiveIds(v);
    const effectiveText =
      raw || (draftSnap.some(d => isImageFile(d.file)) ? '/ilovepdf compress image' : '/ilovepdf compress pdf');

    push({ id: uid(), role: 'user', text: effectiveText, files: draftSnap.map(d => d.file.name) });
    setText('');
    setSlashDismissed(false);
    setSlashIndex(0);

    const parsed = parseLocalMind(effectiveText, activeNow, v);

    if (parsed.kind === 'help') {
      push({
        id: uid(),
        role: 'bot',
        text:
          'All 32 iLoveAPI tools are ready locally (no Gemini needed). Just attach file(s) and type /ilovepdf + command:\n' +
          '• PDF (20): compress, merge, split 1-3, word to pdf, pdf to jpg, jpg to pdf, ocr hindi, pdf to markdown, extract text, short summary hindi me, translate to hindi, watermark "Text", page number bottom right, rotate 90 right, protect password 1234, unlock password 1234, repair pdf, pdf to pdfa, validate pdfa, html to pdf https://example.com\n' +
          '• Image (11): compress image, resize 800x600, crop x 0 y 0 width 500 height 500, convert to png, rotate image 90 right, watermark "Text", remove background, upscale 4x, blur face, repair image, html to image https://example.com\n' +
          '• Signature (1): sign rahul@gmail.com name Rahul page 1 right bottom\n' +
          '• History: undo, redo, original file use karo, pichli file, ilovepdf-test',
      });
      return;
    }

    if (parsed.kind === 'reply') {
      push({ id: uid(), role: 'bot', text: parsed.message });
      return;
    }

    if (parsed.kind === 'select') {
      selectTimelineIds(v, parsed.fileIds, 'Selected saved file');
      push({ id: uid(), role: 'bot', text: parsed.message });
      return;
    }

    if (parsed.kind === 'undo') {
      if (v.cursor <= 0) {
        push({ id: uid(), role: 'bot', text: 'Nothing earlier to undo.' });
      } else {
        v.cursor -= 1;
        const cur = hydrateRecords(v, currentActiveIds(v)).map(r => r.name).join(', ');
        push({ id: uid(), role: 'bot', text: `Stepped back. Active file: ${cur || 'none'}` });
      }
      return;
    }

    if (parsed.kind === 'redo') {
      if (v.cursor >= v.timeline.length - 1) {
        push({ id: uid(), role: 'bot', text: 'Already at the latest step.' });
      } else {
        v.cursor += 1;
        const cur = hydrateRecords(v, currentActiveIds(v)).map(r => r.name).join(', ');
        push({ id: uid(), role: 'bot', text: `Stepped forward. Active file: ${cur || 'none'}` });
      }
      return;
    }

    if (parsed.kind === 'cancel') {
      push({ id: uid(), role: 'bot', text: 'Nothing is running right now.' });
      return;
    }

    if (parsed.kind === 'test') {
      const progId = uid();
      setBusy(true);
      push({ id: progId, role: 'progress', text: 'Testing iLoveAPI' });
      try {
        const report = await runIloveHealthTest();
        setMsgs(prev => prev.filter(m => m.id !== progId));
        push({ id: uid(), role: 'bot', text: report });
      } catch (e: unknown) {
        setMsgs(prev => prev.filter(m => m.id !== progId));
        push({ id: uid(), role: 'bot', text: `❌ Test error: ${e instanceof Error ? e.message : String(e)}` });
      } finally {
        setBusy(false);
      }
      return;
    }

    const spec = ILOVE_TOOLS[parsed.tool];
    if (!spec) {
      push({ id: uid(), role: 'bot', text: 'Unsupported tool.' });
      return;
    }
    if (spec.allowUrl && !parsed.params.url) {
      push({
        id: uid(),
        role: 'bot',
        text: `iLoveAPI's ${spec.label} needs a live public URL (not an uploaded HTML file). Try: /ilovepdf ${parsed.tool === 'htmlimage' ? 'html to image' : 'html to pdf'} https://example.com`,
      });
      return;
    }
    if (spec.needsPassword && !parsed.params.password) {
      push({ id: uid(), role: 'bot', text: 'Please include a password, e.g. "/ilovepdf protect pdf password 1234".' });
      return;
    }
    if (
      spec.needsEmail &&
      (!parsed.params.signer_email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(parsed.params.signer_email)))
    ) {
      push({ id: uid(), role: 'bot', text: 'Please include signer email, e.g. "/ilovepdf sign rahul@gmail.com name Rahul page 1 right bottom".' });
      return;
    }

    const selectedRecs = spec.allowUrl ? [] : hydrateRecords(v, parsed.fileIds);
    if (!spec.allowUrl && selectedRecs.length < spec.minFiles) {
      push({
        id: uid(),
        role: 'bot',
        text:
          spec.minFiles >= 2
            ? `${spec.label} needs at least ${spec.minFiles} files. Attach more files and try again.`
            : `Attach a file first (tap +) to run ${spec.label}.`,
      });
      return;
    }

    if (parsed.note) {
      push({ id: uid(), role: 'bot', text: parsed.note });
    }

    const progId = uid();
    const controller = new AbortController();
    runAbortRef.current = controller;
    setBusy(true);
    push({ id: progId, role: 'progress', text: `Running ${spec.label}` });

    try {
      const res = await runIloveTask(parsed.tool, parsed.params, selectedRecs, controller.signal);
      setMsgs(prev => prev.filter(m => m.id !== progId));

      if (res.ok === false) {
        push({ id: uid(), role: 'bot', text: res.error });
        return;
      }

      const data = res.data;
      const pdfs = data.outputs.filter(f => f.mime === 'application/pdf' || /\.pdf$/i.test(f.name));
      const imgs = data.outputs.filter(f => f.mime.startsWith('image/'));
      const others = data.outputs.filter(f => !pdfs.includes(f) && !imgs.includes(f));
      const producedForVault: File[] = [];

      for (const p of pdfs) {
        push({ id: uid(), role: 'pdf', blob: p.blob, name: p.name });
        producedForVault.push(new File([p.blob], p.name, { type: 'application/pdf' }));
      }
      if (imgs.length) {
        const items: ExtImageItem[] = imgs.map(it => ({ ...it, url: trackUrl(it.blob) }));
        const ext = (imgs[0].name.split('.').pop() || 'png').toLowerCase();
        push({ id: uid(), role: 'images', items, ext, base: baseName(data.downloadName || imgs[0].name) });
        for (const it of imgs) producedForVault.push(new File([it.blob], it.name, { type: it.mime }));
      }
      for (const o of others) {
        push({ id: uid(), role: 'file', blob: o.blob, name: o.name, meta: fmtSize(o.size || o.blob.size) });
        producedForVault.push(new File([o.blob], o.name, { type: o.mime }));
      }
      if (data.isZip && data.zipBlob) {
        const zipName = data.downloadName || 'output.zip';
        push({
          id: uid(),
          role: 'file',
          blob: data.zipBlob,
          name: zipName,
          meta: data.outputs.length
            ? `ZIP archive · ${data.outputs.length} files · ${fmtSize(data.zipBlob.size)}`
            : `ZIP archive · ${fmtSize(data.zipBlob.size)}`,
        });
        if (!producedForVault.length) {
          producedForVault.push(new File([data.zipBlob], zipName, { type: 'application/zip' }));
        }
      } else if (data.message) {
        push({ id: uid(), role: 'bot', text: data.message });
      } else if (!data.outputs.length) {
        push({ id: uid(), role: 'bot', text: `${spec.label} finished, but no output file was returned.` });
      }

      if (producedForVault.length) {
        registerOutputs(v, producedForVault, selectedRecs.map(r => r.id), spec.label);
      }
      showToast(`${spec.label} done`);
    } catch (e: unknown) {
      setMsgs(prev => prev.filter(m => m.id !== progId));
      const errName = e instanceof Error ? e.name : '';
      const errMsg = e instanceof Error ? e.message : String(e);
      push({ id: uid(), role: 'bot', text: errName === 'AbortError' ? 'Cancelled.' : errMsg || 'Network error. Please try again.' });
    } finally {
      runAbortRef.current = null;
      setBusy(false);
    }
  };

  const boxClass = drag ? 'border-primary bg-primary/5' : 'border-line bg-white';
  const slashMatch = /^\s*(\/[^\s]*)$/.exec(text);
  const slashQuery = slashMatch ? slashMatch[1].toLowerCase() : '';
  const slashMatches =
    slashMatch && !slashDismissed ? SLASH_COMMANDS.filter(c => c.cmd.toLowerCase().startsWith(slashQuery)) : [];
  const slashLead = /^(\s*\/[^\s]+)([\s\S]*)$/.exec(text);
  const activeSlashIdx = slashMatches.length ? Math.min(slashIndex, slashMatches.length - 1) : 0;
  const hasSlashCmd = Boolean(
    slashLead && SLASH_COMMANDS.some(c => c.cmd.toLowerCase() === slashLead[1].trim().toLowerCase()),
  );
  const applySlash = (cmd: string) => {
    setText(`${cmd} `);
    setSlashDismissed(false);
    setSlashIndex(0);
    requestAnimationFrame(() => textRef.current?.focus());
  };

  const seoUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://b.indiacybercafe.com/extention';

  return (
    <div className="space-y-6 sm:space-y-10">
      <SEO
        title="Free Online iLovePDF & Image Tools"
        description="Use 32 online PDF, image and signature tools via /ilovepdf chat. Compress, merge, split, convert, OCR, summarize, translate, remove background and sign."
        keywords="iLovePDF, iLoveIMG, online PDF tools, compress PDF, merge PDF, split PDF, PDF to JPG, remove background, upscale image, PDF OCR, translate PDF, e-sign PDF"
        url={seoUrl}
        ogType="website"
        structuredData={{
          '@context': 'https://schema.org',
          '@type': 'WebApplication',
          name: 'India Cyber Cafe Extention Tools',
          url: seoUrl,
          applicationCategory: 'UtilitiesApplication',
          operatingSystem: 'All',
          description:
            'Use 32 online PDF, image and signature tools via /ilovepdf chat.',
          offers: {
            '@type': 'Offer',
            price: '0',
            priceCurrency: 'INR',
          },
        }}
      />
      <div className="text-center space-y-1 sm:space-y-2 md:space-y-3 px-2 sm:px-4">
        <h1 className="text-xl sm:text-3xl md:text-4xl font-bold text-navy line-clamp-2">Free Online Tools</h1>
        <p className="text-xs sm:text-sm md:text-base text-slate-500">
          All 32 iLoveAPI PDF, Image &amp; Signature tools via /ilovepdf
        </p>
      </div>

      <div className="max-w-3xl mx-auto w-full space-y-2.5">
        <section
          className={`rounded-2xl border-2 ${boxClass} shadow-sm p-3 sm:p-5 space-y-3 transition w-full`}
          onDragOver={e => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={e => {
            e.preventDefault();
            setDrag(false);
            addFiles(Array.from(e.dataTransfer.files || []));
          }}
          aria-label="iLovePDF chat extension"
        >
          {msgs.length > 0 && (
            <div className="flex justify-end -mt-1 mb-1.5">
              {confirmClear ? (
                <div role="alertdialog" aria-label="Clear chat" className="w-full rounded-xl border border-line bg-white p-2.5 shadow-sm flex items-center gap-2">
                  <p className="flex-1 text-sm text-navy">Are you sure you want to clear this chat?</p>
                  <button type="button" className="btn-outline !py-1.5 !px-3 text-sm" onClick={() => setConfirmClear(false)}>
                    Cancel
                  </button>
                  <button type="button" className="btn-primary !py-1.5 !px-3 text-sm" onClick={clearChat}>
                    Yes
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="text-xs font-semibold text-slate-500 hover:text-red-600 px-2 py-1"
                  disabled={busy}
                  onClick={() => setConfirmClear(true)}
                >
                  Clear chat
                </button>
              )}
            </div>
          )}

          {msgs.length > 0 && (
            <div ref={listRef} className="no-scrollbar max-h-[28rem] overflow-y-auto space-y-2.5">
              {msgs.map(m => {
                if (m.role === 'user') {
                  const uSlash = /^(\s*\/[^\s]+)([\s\S]*)$/.exec(m.text);
                  return (
                    <div key={m.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-navy text-white px-3 py-2 text-sm">
                        {m.files.length > 0 && (
                          <p className="text-[11px] opacity-80 break-all mb-0.5">📎 {m.files.join(', ')}</p>
                        )}
                        <p className="whitespace-pre-wrap break-words">
                          {uSlash ? (
                            <>
                              <span className="slash-glow-dark">{uSlash[1]}</span>
                              {uSlash[2]}
                            </>
                          ) : (
                            m.text
                          )}
                        </p>
                      </div>
                    </div>
                  );
                }

                if (m.role === 'bot') {
                  return (
                    <div key={m.id} className="w-fit max-w-[90%] space-y-2">
                      <div className="w-fit max-w-full rounded-2xl rounded-bl-md bg-surface-muted border border-line px-3 py-2 text-sm text-navy whitespace-pre-wrap break-words">
                        {m.text.trim()}
                      </div>
                    </div>
                  );
                }

                if (m.role === 'progress') {
                  return (
                    <div key={m.id} className="flex items-center gap-2 text-sm text-navy">
                      <IconRenderer name="refresh" className="w-4 h-4 animate-spin" />
                      <span>{m.text}…</span>
                      <button
                        type="button"
                        className="text-xs font-semibold text-status-danger hover:underline ml-1"
                        onClick={cancelRun}
                      >
                        Cancel
                      </button>
                    </div>
                  );
                }

                if (m.role === 'images') {
                  return (
                    <div key={m.id} className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-bold text-navy text-sm">
                          {m.items.length} image{m.items.length > 1 ? 's' : ''}{' '}
                          <span className="font-medium text-slate-500 tabular">
                            · {fmtSize(m.items.reduce((t, p) => t + p.blob.size, 0))}
                          </span>
                        </p>
                        {m.items.length > 1 && (
                          <button type="button" className="btn-outline" onClick={() => downloadAll(m.items)}>
                            <IconRenderer name="download" className="w-4 h-4" /> Download All
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {m.items.map((p, idx) => (
                          <div key={`${p.name}-${idx}`} className="rounded-2xl border border-line bg-white p-2 shadow-sm flex flex-col gap-1.5">
                            <div className="flex items-center justify-between gap-2 px-1">
                              <span className="badge bg-surface-muted text-navy border border-line tabular">{fmtSize(p.blob.size)}</span>
                              <span className="text-xs font-semibold text-slate-500 uppercase">
                                {(p.name.split('.').pop() || m.ext).toUpperCase()}
                              </span>
                            </div>
                            <div
                              role="button"
                              tabIndex={0}
                              title="View"
                              onClick={() => setViewer({ kind: 'img', items: m.items, start: idx })}
                              onKeyDown={e => {
                                if (e.key === 'Enter') setViewer({ kind: 'img', items: m.items, start: idx });
                              }}
                              className="aspect-[3/4] bg-surface-muted rounded-xl overflow-hidden flex items-center justify-center cursor-zoom-in"
                            >
                              <img src={p.url} alt={p.name} className="max-w-full max-h-full object-contain" />
                            </div>
                            <div className="flex items-center justify-between gap-2 px-1">
                              <span className="text-xs font-semibold text-slate-500 truncate">
                                {m.items.length > 1 ? `Page ${idx + 1}` : p.name}
                              </span>
                              <button
                                type="button"
                                onClick={() => downloadBlob(p.blob, p.name)}
                                className="w-9 h-9 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition shrink-0"
                                title="Download"
                              >
                                <IconRenderer name="download" className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                }

                if (m.role === 'file') {
                  return (
                    <div key={m.id} className="flex items-center gap-3 p-3 bg-green-50 rounded-xl border border-green-200 text-sm min-w-0">
                      <span className="w-10 h-10 rounded-xl bg-white border border-green-200 text-navy flex items-center justify-center shrink-0">
                        <IconRenderer name="file-text" className="w-5 h-5" />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block font-semibold text-navy truncate">{m.name}</span>
                        <span className="block text-xs text-slate-500 tabular mt-0.5">
                          <span className="text-green-600 font-bold">✓</span> {m.meta}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => downloadBlob(m.blob, m.name)}
                        className="w-10 h-10 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition shrink-0"
                        title="Download"
                        aria-label="Download"
                      >
                        <IconRenderer name="download" className="w-4 h-4" />
                      </button>
                    </div>
                  );
                }

                return (
                  <div key={m.id} className="flex items-center gap-3 p-3 bg-green-50 rounded-xl border border-green-200 text-sm min-w-0">
                    <span className="w-10 h-10 rounded-xl bg-white border border-green-200 text-navy flex items-center justify-center shrink-0">
                      <IconRenderer name="file-text" className="w-5 h-5" />
                    </span>
                    <span
                      role="button"
                      tabIndex={0}
                      title="View PDF"
                      onClick={() => openPdf(m.blob, m.name)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') openPdf(m.blob, m.name);
                      }}
                      className="flex-1 min-w-0 cursor-pointer"
                    >
                      <span className="block font-semibold text-navy truncate">{m.name}</span>
                      <span className="block text-xs text-slate-500 tabular mt-0.5">
                        <span className="text-green-600 font-bold">✓</span> PDF · {fmtSize(m.blob.size)}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => downloadBlob(m.blob, m.name)}
                      className="w-10 h-10 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition shrink-0"
                      title="Download"
                      aria-label="Download"
                    >
                      <IconRenderer name="download" className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {draftFiles.length > 0 && (
            <div className="no-scrollbar flex flex-nowrap gap-1.5 overflow-x-auto overscroll-x-contain w-full min-w-0 pb-0.5" style={{ WebkitOverflowScrolling: 'touch' }}>
              {draftFiles.map(f => (
                <span key={f.id} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-green-500 bg-green-50 pl-2.5 pr-1 py-0.5 text-xs text-green-800">
                  <span
                    role="button"
                    tabIndex={0}
                    title="View"
                    onClick={() => openAttached(f.file)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') openAttached(f.file);
                    }}
                    className="truncate max-w-[9rem] cursor-pointer"
                  >
                    {f.file.name}
                  </span>
                  <span className="text-slate-500 tabular shrink-0">{fmtSize(f.file.size)}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setDraftFiles(prev => prev.filter(x => x.id !== f.id))}
                    className="w-5 h-5 rounded-full flex items-center justify-center hover:bg-green-100"
                    title="Remove"
                  >
                    <IconRenderer name="x" className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <form
            className={`relative flex items-end rounded-2xl border bg-white transition-colors ${hasSlashCmd ? 'border-emerald-500' : 'border-line focus-within:border-primary'}`}
            onSubmit={e => {
              e.preventDefault();
              send();
            }}
          >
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

            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={busy}
              className="relative z-10 ml-1.5 mb-1.5 w-8 h-8 shrink-0 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition"
              title="Attach file"
              aria-label="Attach file"
            >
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
                onChange={e => {
                  setText(e.target.value);
                  setSlashDismissed(false);
                  setSlashIndex(0);
                }}
                onKeyDown={e => {
                  if (slashMatches.length > 0) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setSlashIndex(i => (i + 1) % slashMatches.length);
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setSlashIndex(i => (i - 1 + slashMatches.length) % slashMatches.length);
                      return;
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setSlashDismissed(true);
                      return;
                    }
                    if (e.key === 'Tab') {
                      e.preventDefault();
                      applySlash(slashMatches[activeSlashIdx].cmd);
                      return;
                    }
                    if (e.key === 'Enter' && !e.shiftKey && slashQuery !== slashMatches[activeSlashIdx].cmd.toLowerCase()) {
                      e.preventDefault();
                      applySlash(slashMatches[activeSlashIdx].cmd);
                      return;
                    }
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder=""
                className={`relative no-scrollbar block w-full min-h-11 max-h-40 overflow-y-auto resize-none rounded-2xl bg-transparent pl-1.5 pr-1.5 py-2.5 text-sm leading-6 focus:outline-none ${slashLead ? 'text-transparent caret-navy selection:bg-emerald-200/60 selection:text-transparent' : 'text-navy'}`}
                aria-label="Command"
              />
            </div>

            {!text && (
              <span aria-hidden="true" className="pointer-events-none absolute left-11 right-11 top-0 h-11 overflow-hidden text-sm leading-6 text-slate-400">
                <span key={hint} className="tools-hint absolute inset-x-0 top-2.5 truncate">
                  {HINTS[hint]}
                </span>
              </span>
            )}

            <style>{`@keyframes toolsHintIn{0%{transform:translateY(100%);opacity:0}15%,85%{transform:translateY(0);opacity:1}100%{transform:translateY(-100%);opacity:0}}.tools-hint{animation:toolsHintIn 2.5s cubic-bezier(.22,1,.36,1) both}.slash-glow{color:#059669;font-weight:700}.slash-glow-input{color:#059669;text-shadow:0.4px 0 0 #059669,-0.4px 0 0 #059669}.slash-glow-dark{color:#6ee7b7;font-weight:700}@media (prefers-reduced-motion:reduce){.tools-hint{animation:none}}`}</style>

            <button
              type="submit"
              disabled={busy && !/^(cancel|ruko|stop)$/i.test(stripSlashPrefix(text.trim()).body)}
              className="relative z-10 mr-1.5 mb-1.5 w-8 h-8 shrink-0 rounded-full bg-navy text-white flex items-center justify-center disabled:opacity-50"
              title="Send"
              aria-label="Send"
            >
              <IconRenderer name="paper-plane" className="w-3.5 h-3.5" />
            </button>

            <input
              ref={inputRef}
              type="file"
              multiple
              className="hidden"
              onChange={e => {
                addFiles(Array.from(e.target.files || []));
                e.target.value = '';
              }}
            />
          </form>
        </section>

        <div className="no-scrollbar overflow-x-auto overscroll-x-contain w-full min-w-0 px-1 pb-0.5" style={{ WebkitOverflowScrolling: 'touch' }}>
          <div className="flex flex-nowrap w-max mx-auto gap-1.5">
            {SUGGESTIONS.map(s => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setText(s);
                  textRef.current?.focus();
                }}
                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1 text-xs text-navy hover:border-primary hover:bg-primary/5 transition"
              >
                <CornerLeftUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {s}
              </button>
            ))}
          </div>
        </div>

        {viewer &&
          createPortal(
            <>
              {viewer.kind === 'img' && <ImageViewer items={viewer.items} start={viewer.start} onClose={closeViewer} />}
              {viewer.kind === 'pdf' && (
                <PdfViewerModal
                  title={viewer.name}
                  sourceUrl={viewer.url}
                  onDownload={() => downloadBlob(viewer.blob, viewer.name)}
                  onClose={closeViewer}
                />
              )}
            </>,
            document.body,
          )}
      </div>
    </div>
  );
}

export default ExtentionPage;
