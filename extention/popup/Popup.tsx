import { useEffect, useState } from 'react';
import { PanelRightOpen } from 'lucide-react';
import { ToolsAiChat } from '../src/components/ToolsAiChat';
import { ToastContainer, showToast } from '../src/components/Toast';
import {
  ExtNavProvider,
  openSidePanelFromPopup,
  subscribeRemoteChatUpdates,
} from '../src/shared/ExtNavContext';

export function Popup() {
  const [syncKey, setSyncKey] = useState(0);

  useEffect(() => {
    return subscribeRemoteChatUpdates(() => {
      setSyncKey(k => k + 1);
    });
  }, []);

  const handleOpenSidePanel = async () => {
    const res = await openSidePanelFromPopup();
    if (!res.ok) {
      showToast(res.reason || 'Could not open side panel.', 'error');
    }
  };

  return (
    <ExtNavProvider viewMode="popup">
      <div className="w-[390px] max-h-[580px] bg-surface-page text-ink-strong flex flex-col overflow-hidden">
        <header className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 bg-white border-b border-line">
          <div className="flex items-center gap-2 min-w-0">
            <img src="../icons/icon-32.png" alt="" className="w-5 h-5 rounded-md shrink-0" />
            <span className="text-sm font-bold text-navy truncate">AI Tools ICC</span>
          </div>
          <button
            type="button"
            onClick={handleOpenSidePanel}
            title="Open side panel"
            aria-label="Open side panel"
            className="w-7 h-7 shrink-0 rounded-lg text-ink-muted hover:text-navy hover:bg-surface-muted flex items-center justify-center transition-colors"
          >
            <PanelRightOpen className="w-4 h-4" aria-hidden="true" />
          </button>
        </header>

        <main className="flex-1 min-h-0 flex flex-col overflow-hidden p-2.5">
          <ToolsAiChat key={syncKey} popup />
        </main>
        <ToastContainer />
      </div>
    </ExtNavProvider>
  );
}
