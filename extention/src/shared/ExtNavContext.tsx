import { createContext, useContext, useState, type ReactNode } from 'react';
import type { ExtToolId } from './catalog';

declare const chrome: any;

export interface ExtNavValue {
  viewMode: 'popup' | 'sidepanel';
  activeTool: ExtToolId | null;
  openTool: (id: ExtToolId) => void;
  closeTool: () => void;
}

const ExtNavContext = createContext<ExtNavValue>({
  viewMode: 'popup',
  activeTool: null,
  openTool: () => {},
  closeTool: () => {},
});

export const CHAT_SYNC_CHANNEL = 'icc-ext-chat-sync';
export const PENDING_TOOL_STORAGE_KEY = 'icc_ext_pending_tool';
const INSTANCE_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function broadcastChatUpdated(): void {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(CHAT_SYNC_CHANNEL);
      ch.postMessage({ type: 'updated', source: INSTANCE_ID, at: Date.now() });
      ch.close();
    }
  } catch {
    /* ignore */
  }
}

export function subscribeRemoteChatUpdates(onUpdate: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const ch = new BroadcastChannel(CHAT_SYNC_CHANNEL);
  const handler = (ev: MessageEvent) => {
    const data = ev?.data;
    if (data?.type === 'updated' && data?.source !== INSTANCE_ID) {
      onUpdate();
    }
  };
  ch.addEventListener('message', handler);
  return () => {
    ch.removeEventListener('message', handler);
    ch.close();
  };
}

export async function consumePendingTool(): Promise<ExtToolId | null> {
  try {
    if (!chrome?.storage?.local?.get) return null;
    const res = await chrome.storage.local.get(PENDING_TOOL_STORAGE_KEY);
    const id = res?.[PENDING_TOOL_STORAGE_KEY] as ExtToolId | undefined;
    if (id) {
      await chrome.storage.local.remove(PENDING_TOOL_STORAGE_KEY);
      return id;
    }
  } catch {
    /* ignore */
  }
  return null;
}

export async function openSidePanelFromPopup(pendingTool?: ExtToolId): Promise<{ ok: boolean; reason?: string }> {
  try {
    if (pendingTool) {
      await chrome?.storage?.local?.set?.({ [PENDING_TOOL_STORAGE_KEY]: pendingTool });
    }
    if (typeof chrome === 'undefined' || !chrome.sidePanel?.open) {
      return { ok: false, reason: 'Side panel API is not available in this browser.' };
    }
    let windowId: number | undefined;
    if (chrome.windows?.getCurrent) {
      const win = await chrome.windows.getCurrent();
      windowId = win?.id;
    }
    if (typeof windowId === 'number') {
      await chrome.sidePanel.open({ windowId });
    } else if (chrome.tabs?.query) {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tabs?.[0]?.windowId !== undefined) {
        await chrome.sidePanel.open({ windowId: tabs[0].windowId });
      }
    }
    window.close();
    return { ok: true };
  } catch (e: unknown) {
    return { ok: false, reason: e instanceof Error ? e.message : 'Could not open side panel.' };
  }
}

export function ExtNavProvider({
  viewMode,
  initialTool = null,
  onToolChange,
  children,
}: {
  viewMode: 'popup' | 'sidepanel';
  initialTool?: ExtToolId | null;
  onToolChange?: (id: ExtToolId | null) => void;
  children: ReactNode;
}) {
  const [activeTool, setActiveTool] = useState<ExtToolId | null>(initialTool);

  const openTool = (id: ExtToolId) => {
    if (viewMode === 'popup') {
      void openSidePanelFromPopup(id);
      return;
    }
    setActiveTool(id);
    onToolChange?.(id);
  };

  const closeTool = () => {
    setActiveTool(null);
    onToolChange?.(null);
  };

  return (
    <ExtNavContext.Provider value={{ viewMode, activeTool, openTool, closeTool }}>
      {children}
    </ExtNavContext.Provider>
  );
}

export function useExtNav() {
  return useContext(ExtNavContext);
}
