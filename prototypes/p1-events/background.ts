// Прототип П-1: логгер всех событий tabs и windows в консоль и storage.local (ключ p1:log).
// Самодостаточен, не импортирует основной код TabNest.

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const browser: any;
declare const chrome: any;

const api: any = (globalThis as any).browser ?? (globalThis as any).chrome;

const LOG_KEY = 'p1:log';
const MAX_ENTRIES = 3000;

async function log(ev: string, details: Record<string, unknown>): Promise<void> {
  const entry = { ts: Date.now(), ev, ...details };
  console.log('[p1]', JSON.stringify(entry));
  try {
    const stored = await api.storage.local.get(LOG_KEY);
    const arr: unknown[] = Array.isArray(stored[LOG_KEY]) ? stored[LOG_KEY] : [];
    arr.push(entry);
    if (arr.length > MAX_ENTRIES) arr.splice(0, arr.length - MAX_ENTRIES);
    await api.storage.local.set({ [LOG_KEY]: arr });
  } catch (err) {
    console.error('[p1] ошибка записи лога', err);
  }
}

api.tabs.onCreated.addListener((tab: any) => {
  void log('tabs.onCreated', { w: tab.windowId, t: tab.id, index: tab.index, url: tab.url });
});

api.tabs.onUpdated.addListener((tabId: number, changeInfo: any, tab: any) => {
  const change: Record<string, unknown> = {};
  for (const key of ['url', 'title', 'pinned', 'status', 'audible', 'mutedInfo']) {
    if (key in changeInfo) change[key] = changeInfo[key];
  }
  if (Object.keys(change).length > 0) {
    void log('tabs.onUpdated', { w: tab?.windowId, t: tabId, change });
  }
});

api.tabs.onMoved.addListener((tabId: number, info: any) => {
  void log('tabs.onMoved', { w: info.windowId, t: tabId, fromIndex: info.fromIndex, toIndex: info.toIndex });
});

api.tabs.onRemoved.addListener((tabId: number, info: any) => {
  void log('tabs.onRemoved', { w: info.windowId, t: tabId, isWindowClosing: info.isWindowClosing });
});

api.tabs.onActivated.addListener((info: any) => {
  void log('tabs.onActivated', { w: info.windowId, t: info.tabId, previous: info.previousTabId });
});

api.windows.onCreated.addListener((win: any) => {
  void log('windows.onCreated', { w: win.id, incognito: win.incognito, type: win.type });
});

api.windows.onFocusChanged.addListener((windowId: number) => {
  void log('windows.onFocusChanged', { w: windowId, none: windowId === api.windows.WINDOW_ID_NONE });
});

api.windows.onRemoved.addListener((windowId: number) => {
  void log('windows.onRemoved', { w: windowId });
});

void log('p1.started', { ua: (globalThis as any).navigator?.userAgent });
