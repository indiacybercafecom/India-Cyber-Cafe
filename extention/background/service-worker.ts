/**
 * Minimal MV3 background service worker for AI Tools ICC.
 * Keeps the toolbar icon opening the Popup by default, while allowing
 * the Popup header icon to call chrome.sidePanel.open() on user click.
 */
declare const chrome: any;

try {
  if (typeof chrome !== 'undefined' && chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: false })
      .catch(() => {
        /* ignore on older Chrome versions */
      });
  }
} catch {
  /* ignore */
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    try {
      chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: false }).catch(() => {});
    } catch {
      /* ignore */
    }
  });
}
