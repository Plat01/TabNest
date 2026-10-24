import { describe, expect, it } from 'vitest';
import { StorageRepository, DEFAULT_SETTINGS } from '../src/core/storage.ts';
import { appendVersion, listHistory, pruneHistory } from '../src/core/history.ts';
import { createSessionFromWindow } from '../src/background/tracker.ts';
import { AutosaveEngine } from '../src/background/autosave.ts';
import { reconcileOnStartup } from '../src/background/reconcile.ts';
import type { PlatformAdapter, TabInfo } from '../src/platform/adapter.ts';
import { SessionMeta, TabRecord } from '../src/core/types.ts';

function fakeStorage() {
  const data = new Map<string, unknown>();
  return {
    async get(keys: string[] | null): Promise<Record<string, unknown>> {
      if (keys === null) return Object.fromEntries(data);
      const out: Record<string, unknown> = {};
      for (const k of keys) if (data.has(k)) out[k] = data.get(k);
      return out;
    },
    async set(items: Record<string, unknown>): Promise<void> {
      for (const [k, v] of Object.entries(items)) data.set(k, v);
    },
    async remove(keys: string[]): Promise<void> {
      for (const k of keys) data.delete(k);
    },
  };
}

function tabState(id: number, index: number, url: string, windowId = 1) {
  return { id, index, url, title: url, pinned: false, active: index === 0, groupId: null, windowId };
}

interface FakeOptions {
  tabs?: ReturnType<typeof tabState>[];
  deadWindows?: number[];
  newWindowId?: number;
}

function fakeAdapter(opts: FakeOptions = {}) {
  const tabs: ReturnType<typeof tabState>[] = opts.tabs ? opts.tabs.map((t) => ({ ...t })) : [];
  const listeners = {
    tabCreated: [] as ((t: TabInfo) => void)[],
    tabUpdated: [] as ((tabId: number, windowId: number, change: unknown) => void)[],
    tabRemoved: [] as ((tabId: number, windowId: number, windowClosing: boolean) => void)[],
    tabMoved: [] as (() => void)[],
    tabActivated: [] as (() => void)[],
    windowRemoved: [] as ((windowId: number) => void)[],
  };
  const adapter = {
    name: 'chrome' as const,
    capabilities: { tabGroups: true, containers: false },
    async queryTabs(query: { windowId?: number }) {
      const list = query.windowId !== undefined ? tabs.filter((t) => t.windowId === query.windowId) : tabs;
      return list.map((t) => ({
        id: t.id, windowId: t.windowId, index: t.index, url: t.url, title: t.title, favIconUrl: null,
        pinned: t.pinned, active: t.active, incognito: false, groupId: null, cookieStoreId: null,
      }));
    },
    async queryGroups() { return []; },
    async getAllWindows() {
      const ids = new Set(tabs.map((t) => t.windowId));
      for (const dead of opts.deadWindows ?? []) ids.delete(dead);
      return [...ids].map((id) => ({ id, focused: false, state: 'normal', incognito: false }));
    },
    async getWindow(windowId: number) {
      if (opts.deadWindows?.includes(windowId)) throw new Error(`no window ${windowId}`);
      return { id: windowId, focused: true, state: 'normal', incognito: false };
    },
    async createWindow() { return { id: opts.newWindowId ?? 9, focused: true, state: 'normal', incognito: false }; },
    async focusWindow() { void 0; },
    async closeWindow() { void 0; },
    async createTab(props: { url: string; index?: number; windowId?: number }) {
      const tab = tabState(10_000 + tabs.length, props.index ?? 0, props.url, props.windowId ?? 1);
      tabs.push(tab);
      return {
        id: tab.id, windowId: tab.windowId, index: tab.index, url: tab.url, title: tab.title,
        favIconUrl: null, pinned: false, active: false, incognito: false, groupId: null, cookieStoreId: null,
      };
    },
    async updateTab() { void 0; },
    async removeTabs(tabIds: number[]) {
      for (const id of tabIds) {
        const pos = tabs.findIndex((t) => t.id === id);
        if (pos >= 0) tabs.splice(pos, 1);
      }
    },
    async createGroup() { return 1; },
    async updateGroup() { void 0; },
    getURL(path: string) { return `chrome-extension://test/${path}`; },
    storage: {
      sessionData: new Map<string, unknown>(),
      async sessionGet(keys: string[] | null) {
        const out: Record<string, unknown> = {};
        for (const k of keys ?? this.sessionData.keys()) if (this.sessionData.has(k)) out[k] = this.sessionData.get(k);
        return out;
      },
      async sessionSet(items: Record<string, unknown>) { for (const [k, v] of Object.entries(items)) this.sessionData.set(k, v); },
      async sessionRemove(keys: string[]) { for (const k of keys) this.sessionData.delete(k); },
    },
    onTabCreated(cb: (t: TabInfo) => void) { listeners.tabCreated.push(cb); },
    onTabUpdated(cb: (tabId: number, windowId: number, change: unknown) => void) { listeners.tabUpdated.push(cb); },
    onTabRemoved(cb: (tabId: number, windowId: number, windowClosing: boolean) => void) { listeners.tabRemoved.push(cb); },
    onTabMoved(cb: () => void) { listeners.tabMoved.push(cb); },
    onTabActivated(cb: () => void) { listeners.tabActivated.push(cb); },
    onWindowRemoved(cb: (windowId: number) => void) { listeners.windowRemoved.push(cb); },
  } as unknown as PlatformAdapter & {
    onTabCreated: (cb: (t: TabInfo) => void) => void;
    onWindowRemoved: (cb: (windowId: number) => void) => void;
  };
  return {
    adapter,
    tabs,
    fireTabCreated(tab: { windowId: number }) {
      for (const cb of listeners.tabCreated) cb({ id: null, windowId: tab.windowId, index: 0, url: '', title: '', favIconUrl: null, pinned: false, active: false, incognito: false, groupId: null, cookieStoreId: null });
    },
    fireWindowRemoved(windowId: number) {
      for (const cb of listeners.windowRemoved) cb(windowId);
    },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sessionWith(repo: StorageRepository, name: string): Promise<SessionMeta> {
  const { adapter } = fakeAdapter({ tabs: [tabState(1, 0, 'https://a.example/')] });
  return createSessionFromWindow(adapter, repo, 1, name);
}

describe('appendVersion и список истории (FR-HIS-1..2)', () => {
  it('каждое сохранение — версия с триггером', async () => {
    const repo = new StorageRepository(fakeStorage());
    const meta = await sessionWith(repo, 'История');
    await appendVersion(repo, meta, { tabs: [], groups: [], activeTabIndex: -1 }, 'manual');
    await appendVersion(repo, meta, { tabs: [], groups: [], activeTabIndex: -1 }, 'auto');
    const entries = await listHistory(repo, meta.sessionId);
    expect(entries.length).toBe(3);
    expect(entries.map((e) => e.trigger)).toContain('auto');
    expect(entries.map((e) => e.trigger)).toContain('manual');
  });
});

describe('pruneHistory (FR-HIS-4, К-11)', () => {
  it('не более 20 версий; старейшие автоматические удаляются первыми; текущая не удаляется', async () => {
    const repo = new StorageRepository(fakeStorage());
    const meta = await sessionWith(repo, 'Лимиты');
    // 25 автоматических подряд
    for (let i = 0; i < 25; i++) {
      await appendVersion(repo, meta, { tabs: [], groups: [], activeTabIndex: -1 }, 'auto');
    }
    const deleted = await pruneHistory(repo, meta.sessionId, {
      historyMax: DEFAULT_SETTINGS.historyMax,
      autoBetweenManualMax: DEFAULT_SETTINGS.autoBetweenManualMax,
    });
    expect(deleted.length).toBeGreaterThan(0);
    const remaining = await listHistory(repo, meta.sessionId);
    expect(remaining.length).toBeLessThanOrEqual(DEFAULT_SETTINGS.historyMax);
    // текущая версия не удалена
    const current = await repo.getVersion(meta.sessionId, meta.currentVersionId);
    expect(current).not.toBeNull();
  });

  it('серия авто больше 5 между ручными — лишние старые авто удаляются', async () => {
    const repo = new StorageRepository(fakeStorage());
    const meta = await sessionWith(repo, 'Серии');
    await appendVersion(repo, meta, { tabs: [], groups: [], activeTabIndex: -1 }, 'manual');
    for (let i = 0; i < 8; i++) {
      await appendVersion(repo, meta, { tabs: [], groups: [], activeTabIndex: -1 }, 'auto');
    }
    await pruneHistory(repo, meta.sessionId, {
      historyMax: 50,
      autoBetweenManualMax: 5,
    });
    const entries = await listHistory(repo, meta.sessionId);
    const autoCount = entries.filter((e) => e.trigger === 'auto').length;
    expect(autoCount).toBe(5);
  });
});

describe('AutosaveEngine (3.1, 3.2)', () => {
  it('серия изменений даёт один черновик, финализация при закрытии окна — версия window-close (К-1 механика)', async () => {
    const repo = new StorageRepository(fakeStorage());
    await repo.saveSettings({ ...DEFAULT_SETTINGS, debounceMs: 10 });
    const meta = await sessionWith(repo, 'Автосейв');
    const env = fakeAdapter({ tabs: [tabState(1, 0, 'https://a.example/'), tabState(2, 1, 'https://b.example/')] });

    const engine = new AutosaveEngine(env.adapter as PlatformAdapter, repo);
    await engine.start();

    // серия событий вкладок
    env.fireTabCreated({ windowId: 1 });
    env.tabs.push(tabState(3, 2, 'https://c.example/'));
    env.fireTabCreated({ windowId: 1 });
    await sleep(80); // дебаунс 10 мс

    const draft = await repo.getDraft(meta.sessionId);
    expect(draft).not.toBeNull();
    expect(draft!.tabs.length).toBe(3);

    // закрытие окна: финализация из снапшота
    env.fireWindowRemoved(1);
    await sleep(20);
    const closedMeta = await repo.getSessionMeta(meta.sessionId);
    expect(closedMeta!.state).toBe('closed');
    const version = await repo.getVersion(meta.sessionId, closedMeta!.currentVersionId);
    expect(version!.trigger).toBe('window-close');
    expect(version!.tabs.map((t) => t.url)).toEqual(['https://a.example/', 'https://b.example/', 'https://c.example/']);
    expect(await repo.getDraft(meta.sessionId)).toBeNull();
    // связь снята
    expect(await repo.getWinmap()['1']).toBeUndefined();
  });

  it('пустой снапшот (черновик с нулём вкладок) поверх непустой версии не фиксируется (FR-SAV-6)', async () => {
    const repo = new StorageRepository(fakeStorage());
    await repo.saveSettings({ ...DEFAULT_SETTINGS, debounceMs: 10 });
    const meta = await sessionWith(repo, 'Пустая');
    const firstVersionId = meta.currentVersionId;
    // черновик с пустым окном (окно реально опустело до закрытия)
    await repo.saveDraft({
      sessionId: meta.sessionId, updatedAt: Date.now(), tabs: [], groups: [], activeTabIndex: -1, emptySuspicious: false,
    });

    const env = fakeAdapter({ tabs: [] });
    const engine = new AutosaveEngine(env.adapter as PlatformAdapter, repo);
    await engine.start();
    env.fireWindowRemoved(1);
    await sleep(20);

    expect(await repo.getVersion(meta.sessionId, firstVersionId)).not.toBeNull();
    const draft = await repo.getDraft(meta.sessionId);
    expect(draft!.emptySuspicious).toBe(true);
    const closedMeta = await repo.getSessionMeta(meta.sessionId);
    expect(closedMeta!.currentVersionId).toBe(firstVersionId); // версия не изменилась
  });

  it('нет снапшота и черновика (окно закрыли сразу после сохранения) — сессия закрывается с прежней версией', async () => {
    const repo = new StorageRepository(fakeStorage());
    await repo.saveSettings({ ...DEFAULT_SETTINGS, debounceMs: 10 });
    const meta = await sessionWith(repo, 'Без черновика');
    const firstVersionId = meta.currentVersionId;

    const env = fakeAdapter({ tabs: [] }); // ни памяти, ни черновика
    const engine = new AutosaveEngine(env.adapter as PlatformAdapter, repo);
    await engine.start();
    env.fireWindowRemoved(1);
    await sleep(20);

    const closedMeta = await repo.getSessionMeta(meta.sessionId);
    expect(closedMeta!.state).toBe('closed');
    expect(closedMeta!.currentVersionId).toBe(firstVersionId);
    const draft = await repo.getDraft(meta.sessionId);
    expect(draft).toBeNull();
  });

  it('сессия с выключенным автосохранением не отслеживается (FR-SAV-2)', async () => {
    const repo = new StorageRepository(fakeStorage());
    const meta = await sessionWith(repo, 'Ручная');
    meta.autoSave = false;
    await repo.saveSessionMeta(meta);

    const env = fakeAdapter({ tabs: [tabState(1, 0, 'https://a.example/')] });
    const engine = new AutosaveEngine(env.adapter as PlatformAdapter, repo);
    await engine.start();
    env.fireTabCreated({ windowId: 1 });
    await sleep(60);
    expect(await repo.getDraft(meta.sessionId)).toBeNull();
  });
});

describe('reconcileOnStartup (3.3, FR-SAV-7, К-2/К-3 механика)', () => {
  it('открытые сессии без живых окон — closed-unknown с версией browser-exit; winmap чистится', async () => {
    const repo = new StorageRepository(fakeStorage());
    const meta = await sessionWith(repo, 'Пережившая выход');
    // черновик, оставшийся с прошлого запуска
    await repo.saveDraft({
      sessionId: meta.sessionId,
      updatedAt: Date.now() - 1000,
      tabs: [({ orderIndex: 0, url: 'https://draft.example/', title: '', favIconUrl: null, pinned: false, active: true, groupKey: null, cookieStoreId: null, restricted: false }) as TabRecord],
      groups: [],
      activeTabIndex: 0,
      emptySuspicious: false,
    });
    // окно 1 не живо (deadWindows), живого списка окон нет
    const env = fakeAdapter({ tabs: [], deadWindows: [1] });
    await reconcileOnStartup(env.adapter as PlatformAdapter, repo);

    const after = await repo.getSessionMeta(meta.sessionId);
    expect(after!.state).toBe('closed-unknown');
    const version = await repo.getVersion(meta.sessionId, after!.currentVersionId);
    expect(version!.trigger).toBe('browser-exit');
    expect(version!.tabs[0].url).toBe('https://draft.example/');
    expect(await repo.getWinmap()['1']).toBeUndefined();
    expect(await repo.getDraft(meta.sessionId)).toBeNull();
  });

  it('связи несохранённых копий чистятся, ничего не создаётся', async () => {
    const repo = new StorageRepository(fakeStorage());
    await repo.saveWinmap({ '7': { sessionId: null, pendingCopyOf: 'some-session' } });
    const env = fakeAdapter({ tabs: [], deadWindows: [7] });
    await reconcileOnStartup(env.adapter as PlatformAdapter, repo);
    expect(await repo.getWinmap()['7']).toBeUndefined();
  });
});
