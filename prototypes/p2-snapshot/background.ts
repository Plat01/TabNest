// Прототип П-2: rolling snapshot одного окна.
// Таблица вкладок в памяти, черновик в storage.local (ключ s:test:draft) по дебаунсу 10 с,
// принудительный сброс не реже 60 с при изменениях, финализация версии при windows.onRemoved.
// Замеряет время пробуждения фона (пауза между событиями) и чтение черновика.

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const browser: any;
declare const chrome: any;

const api: any = (globalThis as any).browser ?? (globalThis as any).chrome;

const DRAFT_KEY = 's:test:draft';
const VERSION_KEY = 's:test:version';
const LOG_KEY = 'p2:log';
const DEBOUNCE_MS = 10_000;
const FLUSH_MS = 60_000;
const MAX_LOG = 2000;

interface SnapTab { id: number | null; index: number; url: string; title: string; pinned: boolean; active: boolean; }

let trackedWindow: number | null = null;
let tabs: Map<number, SnapTab> = new Map();
let dirty = false;
let lastEventTs = Date.now();
let lastWriteTs = 0;
let debounceTimer: any = null;

async function plog(ev: string, details: Record<string, unknown> = {}): Promise<void> {
  const entry = { ts: Date.now(), ev, ...details };
  console.log('[p2]', JSON.stringify(entry));
  try {
    const stored = await api.storage.local.get(LOG_KEY);
    const arr: unknown[] = Array.isArray(stored[LOG_KEY]) ? stored[LOG_KEY] : [];
    arr.push(entry);
    if (arr.length > MAX_LOG) arr.splice(0, arr.length - MAX_LOG);
    await api.storage.local.set({ [LOG_KEY]: arr });
  } catch (err) {
    console.error('[p2] ошибка записи лога', err);
  }
}

function scheduleDebounce(): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => void writeDraft('debounce'), DEBOUNCE_MS);
}

async function writeDraft(reason: string): Promise<void> {
  if (!dirty) return;
  const started = performance.now();
  const draft = {
    sessionId: 'test',
    updatedAt: Date.now(),
    tabs: [...tabs.values()].sort((a, b) => a.index - b.index),
    activeTabIndex: [...tabs.values()].find((tb) => tb.active)?.index ?? -1,
    emptySuspicious: tabs.size === 0,
  };
  await api.storage.local.set({ [DRAFT_KEY]: draft });
  const api2: any = (globalThis as any).browser ?? (globalThis as any).chrome;
  try { await api2.storage.session.set({ 'p2:draft': draft }); } catch { /* session может отсутствовать */ }
  dirty = false;
  lastWriteTs = Date.now();
  await plog('draft.written', { reason, ms: Math.round(performance.now() - started), tabs: draft.tabs.length });
}

// Пробуждение фона: если с прошлого события прошло много времени, считаем событие первым
// после выгрузки и замеряем паузу (верхняя оценка времени простоя) и время чтения черновика.
async function onWakeSuspect(): Promise<void> {
  const gap = Date.now() - lastEventTs;
  if (gap > 25_000) {
    const started = performance.now();
    await api.storage.local.get(DRAFT_KEY);
    await plog('wake', { idleGapMs: gap, draftReadMs: Math.round(performance.now() - started), hadMemory: tabs.size > 0 });
  }
}

async function trackWindow(windowId: number): Promise<void> {
  if (trackedWindow === windowId) return;
  const win = await api.windows.get(windowId);
  if (win.type !== 'normal' || win.incognito) return;
  trackedWindow = windowId;
  tabs = new Map();
  const list = await api.tabs.query({ windowId });
  for (const tb of list) {
    tabs.set(tb.id, { id: tb.id, index: tb.index, url: tb.url ?? '', title: tb.title ?? '', pinned: tb.pinned, active: tb.active });
  }
  dirty = true;
  await plog('track', { w: windowId, tabs: tabs.size });
  scheduleDebounce();
}

function markDirty(): void {
  if (trackedWindow === null) return;
  dirty = true;
  scheduleDebounce();
}

api.tabs.onCreated.addListener(async (tab: any) => {
  lastEventTs = Date.now();
  await onWakeSuspect();
  if (tab.windowId === trackedWindow) {
    tabs.set(tab.id, { id: tab.id, index: tab.index, url: tab.url ?? '', title: tab.title ?? '', pinned: tab.pinned, active: tab.active });
    markDirty();
  }
});

api.tabs.onUpdated.addListener(async (tabId: number, changeInfo: any, tab: any) => {
  lastEventTs = Date.now();
  await onWakeSuspect();
  const rec = tabs.get(tabId);
  if (tab.windowId === trackedWindow && rec) {
    if ('url' in changeInfo) rec.url = changeInfo.url ?? rec.url;
    if ('title' in changeInfo) rec.title = changeInfo.title ?? rec.title;
    if ('pinned' in changeInfo) rec.pinned = changeInfo.pinned;
    markDirty();
  }
});

api.tabs.onMoved.addListener(async (tabId: number, info: any) => {
  lastEventTs = Date.now();
  await onWakeSuspect();
  if (info.windowId === trackedWindow) {
    reindex();
    markDirty();
  }
});

api.tabs.onRemoved.addListener(async (tabId: number, info: any) => {
  lastEventTs = Date.now();
  await onWakeSuspect();
  if (info.windowId === trackedWindow && !info.isWindowClosing) {
    tabs.delete(tabId);
    reindex();
    markDirty();
  }
});

api.tabs.onActivated.addListener(async (info: any) => {
  lastEventTs = Date.now();
  await onWakeSuspect();
  if (info.windowId === trackedWindow) {
    for (const tb of tabs.values()) tb.active = tb.id === info.tabId;
    markDirty();
  }
});

function reindex(): void {
  const sorted = [...tabs.values()].sort((a, b) => a.index - b.index);
  sorted.forEach((tb, i) => { tb.index = i; });
}

api.windows.onFocusChanged.addListener(async (windowId: number) => {
  lastEventTs = Date.now();
  await onWakeSuspect();
  if (windowId !== api.windows.WINDOW_ID_NONE) {
    await trackWindow(windowId);
  }
});

// Финализация при закрытии отслеживаемого окна: источник — снапшот в памяти, не запрос вкладок.
api.windows.onRemoved.addListener(async (windowId: number) => {
  lastEventTs = Date.now();
  await onWakeSuspect();
  if (windowId !== trackedWindow) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  const finalized = {
    finalizedAt: Date.now(),
    trigger: 'window-close',
    tabs: [...tabs.values()].sort((a, b) => a.index - b.index),
    activeTabIndex: [...tabs.values()].find((tb) => tb.active)?.index ?? -1,
  };
  await api.storage.local.set({ [VERSION_KEY]: finalized });
  await plog('finalized', { w: windowId, tabs: finalized.tabs.length });
  trackedWindow = null;
  tabs = new Map();
  dirty = false;
});

// Периодический сброс: интервал живёт, пока жив процесс; при выгрузке черновик
// остаётся от последнего дебаунса — этого достаточно для оценки потери (<= 60 с).
setInterval(() => {
  if (dirty && Date.now() - lastWriteTs >= FLUSH_MS) void writeDraft('flush-60s');
}, 15_000);

void (async () => {
  await plog('p2.started', { ua: (globalThis as any).navigator?.userAgent });
  const focused = await api.windows.getLastFocused();
  if (focused?.id) await trackWindow(focused.id);
})();
