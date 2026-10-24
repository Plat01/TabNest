// Прототип П-4: логгер tabs.onUpdated (вопрос — приходит ли при history.pushState),
// windows.onFocusChanged (свёртывание окна, переключение приложений), idle с порогом 60 с.

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const browser: any;
declare const chrome: any;

const api: any = (globalThis as any).browser ?? (globalThis as any).chrome;

const LOG_KEY = 'p4:log';
const MAX_LOG = 2000;
const IDLE_THRESHOLD_SEC = 60;

async function plog(ev: string, details: Record<string, unknown> = {}): Promise<void> {
  const entry = { ts: Date.now(), ev, ...details };
  console.log('[p4]', JSON.stringify(entry));
  try {
    const stored = await api.storage.local.get(LOG_KEY);
    const arr: unknown[] = Array.isArray(stored[LOG_KEY]) ? stored[LOG_KEY] : [];
    arr.push(entry);
    if (arr.length > MAX_LOG) arr.splice(0, arr.length - MAX_LOG);
    await api.storage.local.set({ [LOG_KEY]: arr });
  } catch (err) {
    console.error('[p4] ошибка записи лога', err);
  }
}

api.tabs.onUpdated.addListener((tabId: number, changeInfo: any, tab: any) => {
  const change: Record<string, unknown> = {};
  for (const key of ['url', 'title', 'status', 'favIconUrl']) {
    if (key in changeInfo) change[key] = changeInfo[key];
  }
  if (Object.keys(change).length > 0) {
    void plog('tabs.onUpdated', { w: tab?.windowId, t: tabId, change });
  }
});

api.tabs.onActivated.addListener((info: any) => {
  void plog('tabs.onActivated', { w: info.windowId, t: info.tabId });
});

api.windows.onFocusChanged.addListener((windowId: number) => {
  void plog('windows.onFocusChanged', { w: windowId, none: windowId === api.windows.WINDOW_ID_NONE });
});

api.idle.setDetectionInterval(IDLE_THRESHOLD_SEC);
api.idle.onStateChanged.addListener((state: string) => {
  void plog('idle.onStateChanged', { state });
});

void plog('p4.started', { ua: (globalThis as any).navigator?.userAgent, idleThresholdSec: IDLE_THRESHOLD_SEC });
