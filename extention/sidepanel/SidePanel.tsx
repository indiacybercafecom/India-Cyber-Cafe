import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, PanelLeftClose } from 'lucide-react';
import { ToolsAiChat } from '../src/components/ToolsAiChat';
import { IconRenderer } from '../src/components/Icons';
import { ToastContainer } from '../src/components/Toast';
import {
  EXT_TOOL_CATALOG,
  type ExtToolCategory,
  type ExtToolId,
} from '../src/shared/catalog';
import {
  ExtNavProvider,
  consumePendingTool,
  subscribeRemoteChatUpdates,
  useExtNav,
} from '../src/shared/ExtNavContext';
import { ImageToPdf, MergePdf, PdfToImage, SplitPdf } from '../src/pages/Tools';

const CompressPdf = lazy(() => import('../src/pages/tools/CompressPdf'));
const PdfToOffice = lazy(() => import('../src/pages/tools/PdfToOffice'));
const ProtectPdf = lazy(() => import('../src/pages/tools/ProtectPdf'));
const UnlockPdf = lazy(() => import('../src/pages/tools/UnlockPdf'));
const EditPdf = lazy(() => import('../src/pages/tools/EditPdf'));
const EditImage = lazy(() => import('../src/pages/tools/EditImage'));
const ImageConverter = lazy(() => import('../src/pages/tools/ImageConverter'));

function renderToolView(id: ExtToolId) {
  switch (id) {
    case 'pdf-to-image':
      return <PdfToImage />;
    case 'merge-pdf':
      return <MergePdf />;
    case 'split-pdf':
      return <SplitPdf />;
    case 'image-to-pdf':
      return <ImageToPdf />;
    case 'compress-pdf':
      return <CompressPdf />;
    case 'pdf-to-office':
      return <PdfToOffice />;
    case 'protect-pdf':
      return <ProtectPdf />;
    case 'unlock-pdf':
      return <UnlockPdf />;
    case 'edit-pdf':
      return <EditPdf />;
    case 'edit-image':
      return <EditImage />;
    case 'image-converter':
      return <ImageConverter />;
  }
}

function SidePanelContent() {
  const { activeTool, openTool, closeTool } = useExtNav();
  const [category, setCategory] = useState<ExtToolCategory>('pdf');
  const [syncKey, setSyncKey] = useState(0);

  useEffect(() => {
    void consumePendingTool().then(id => {
      if (id) openTool(id);
    });
    return subscribeRemoteChatUpdates(() => {
      setSyncKey(k => k + 1);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const items = EXT_TOOL_CATALOG.filter(item => item.category === category);
  const activeMeta = activeTool ? EXT_TOOL_CATALOG.find(item => item.toolId === activeTool) : null;

  const handleClosePanel = () => {
    // Chrome does not allow side panels to programmatically force-open the toolbar popup.
    // Closing the side panel cleanly returns the user to the browser; tooltip guides clicking the toolbar icon.
    window.close();
  };

  return (
    <div className="min-h-screen w-full bg-surface-page text-ink-strong flex flex-col overflow-x-hidden">
      <header className="sticky top-0 z-30 shrink-0 flex items-center justify-between gap-2 px-3 py-2 bg-white border-b border-line">
        <div className="flex items-center gap-2 min-w-0">
          <img src="../icons/icon-32.png" alt="" className="w-5 h-5 rounded-md shrink-0" />
          <span className="text-sm font-bold text-navy truncate">AI Tools ICC</span>
        </div>
        <button
          type="button"
          onClick={handleClosePanel}
          title="Close side panel (click the extension icon in the toolbar to open the popup)"
          aria-label="Close side panel. Click the extension toolbar icon to open the popup."
          className="w-7 h-7 shrink-0 rounded-lg text-ink-muted hover:text-navy hover:bg-surface-muted flex items-center justify-center transition-colors"
        >
          <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
        </button>
      </header>

      <main className="flex-1 min-w-0 p-2.5 space-y-3">
        {/* Keep chatbot mounted when a tool is open so conversation & file vault never reset */}
        <div className={activeTool ? 'hidden' : 'space-y-3'}>
          <ToolsAiChat key={syncKey} compact />

          <section aria-label="Tools" className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold text-navy">Tools</h2>
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-surface-muted border border-line">
                <button
                  type="button"
                  onClick={() => setCategory('pdf')}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                    category === 'pdf'
                      ? 'bg-white text-navy shadow-sm'
                      : 'text-ink-muted hover:text-navy'
                  }`}
                >
                  PDF ({EXT_TOOL_CATALOG.filter(i => i.category === 'pdf' && !i.comingSoon).length})
                </button>
                <button
                  type="button"
                  onClick={() => setCategory('image')}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                    category === 'image'
                      ? 'bg-white text-navy shadow-sm'
                      : 'text-ink-muted hover:text-navy'
                  }`}
                >
                  Image ({EXT_TOOL_CATALOG.filter(i => i.category === 'image' && !i.comingSoon).length})
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-line bg-white divide-y divide-line overflow-hidden">
              {items.map(item => {
                if (item.comingSoon || !item.toolId) {
                  return (
                    <div
                      key={item.id}
                      aria-disabled="true"
                      className="flex items-center gap-2.5 px-3 py-2.5 opacity-60 cursor-default bg-surface-page/60"
                    >
                      <span className="w-7 h-7 rounded-lg bg-surface-muted text-slate-400 flex items-center justify-center shrink-0">
                        <IconRenderer name={item.icon} className="w-3.5 h-3.5" />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-xs font-semibold text-navy truncate">{item.title}</span>
                        <span className="block text-[11px] text-ink-muted truncate">{item.description}</span>
                      </span>
                      <span className="text-[10px] font-semibold text-amber-700 shrink-0">Soon</span>
                    </div>
                  );
                }

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openTool(item.toolId!)}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left hover:bg-surface-page transition-colors"
                  >
                    <span className="w-7 h-7 rounded-lg bg-primary/15 text-navy flex items-center justify-center shrink-0">
                      <IconRenderer name={item.icon} className="w-3.5 h-3.5" />
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-xs font-semibold text-navy truncate">{item.title}</span>
                      <span className="block text-[11px] text-ink-muted truncate">{item.description}</span>
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {activeTool && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 pb-1.5 border-b border-line">
              <button
                type="button"
                onClick={closeTool}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold text-navy hover:bg-surface-muted transition-colors shrink-0"
                aria-label="Back to chat and tools"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                Back
              </button>
              <span className="text-xs font-semibold text-ink-muted truncate">
                {activeMeta?.title || 'Tool'}
              </span>
            </div>

            <div className="ext-tool-wrap">
              <Suspense
                fallback={
                  <div className="rounded-xl border border-line bg-white p-4 text-center text-xs text-ink-muted">
                    Loading tool…
                  </div>
                }
              >
                {renderToolView(activeTool)}
              </Suspense>
            </div>
          </div>
        )}
      </main>
      <ToastContainer />
    </div>
  );
}

export function SidePanel() {
  return (
    <ExtNavProvider viewMode="sidepanel">
      <SidePanelContent />
    </ExtNavProvider>
  );
}
