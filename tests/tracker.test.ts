import { describe, expect, it } from 'vitest';
import { StorageRepository } from '../src/core/storage.ts';
import {
  createSessionFromWindow, ensureUniqueName, restrictedForUrl, snapshotWindow, updateSessionFromWindow,
} from '../src/background/tracker.ts';
import { restoreSession } from '../src/background/restore.ts';
import type { PlatformAdapter, TabInfo } from '../src/platform/adapter.ts';

// ---------- Фейки ----------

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

interface FakeTabState {
  id: number; index: number; url: string; title: string;
  pinned: boolean; active: boolean; groupId: number | null; windowId: number;
}

function tabState(partial: Partial<FakeTabState> & { id: number; index: number }): FakeTabState {
  return {
    url: 'https://example.com/', title: '', pinned: false, active: false,
    groupId: null, windowId: 1, ...partial,
  };
}

interface FakeAdapterOptions {
  tabs?: FakeTabState[];
  groups?: { id: number; title: string | null; color: string | null; collapsed: boolean }[];
  failUrls?: string[];      // createTab бросает ошибку для этих схем-префиксов
  deadWindows?: number[];   // getWindow бросает ошибку для этих окон
  newWindowId?: number;     // id окна, возвращаемого createWindow
}

function fakeAdapter(options: FakeAdapterOptions = {}) {
  const tabs: FakeTabState[] = options.tabs ? options.tabs.map((t) => ({ ...t })) : [];
  const groups = options.groups ?? [];
  const calls = {
    createdTabs: [] as { url: string; index?: number; cookieStoreId?: string | null }[],
    updatedTabs: [] as { tabId: number; props: Record<string, unknown> }[],
    removedTabs: [] as number[],
    groups: [] as { windowId: number; tabIds: number[]; props?: Record<string, unknown> }[],
    createdWindows: 0,
  };
  let nextTabId = 1000;
  let nextGroupId = 50;
  const newWindowId = options.newWindowId ?? 9;

  const adapter = {
    name: 'chrome',
    capabilities: { tabGroups: true, containers: false },
    async queryTabs(query: { windowId?: number }): Promise<TabInfo[]> {
      const list = query.windowId !== undefined ? tabs.filter((t) => t.windowId === query.windowId) : tabs;
      return list.map((t) => ({
        id: t.id, windowId: t.windowId, index: t.index, url: t.url, title: t.title, favIconUrl: null,
        pinned: t.pinned, active: t.active, incognito: false, groupId: t.groupId, cookieStoreId: null,
      }));
    },
    async queryGroups() {
      return groups.map((g) => ({ id: g.id, windowId: 1, title: g.title, color: g.color, collapsed: g.collapsed }));
    },
    async createWindow() {
      calls.createdWindows += 1;
      return { id: newWindowId, focused: true, state: 'normal', incognito: false };
    },
    async getWindow(windowId: number) {
      if (options.deadWindows?.includes(windowId)) throw new Error(`no window ${windowId}`);
      return { id: windowId, focused: true, state: 'normal', incognito: false };
    },
    async focusWindow() { void 0; },
    async createTab(props: { url: string; index?: number; windowId?: number; cookieStoreId?: string | null }) {
      if (options.failUrls?.some((prefix) => props.url.startsWith(prefix))) {
        throw new Error('запрещённый адрес');
      }
      calls.createdTabs.push({ url: props.url, index: props.index, cookieStoreId: props.cookieStoreId });
      const tab: FakeTabState = {
        id: nextTabId++, index: props.index ?? 0, url: props.url, title: props.url,
        pinned: false, active: false, groupId: null, windowId: props.windowId ?? newWindowId,
      };
      tabs.push(tab);
      return {
        id: tab.id, windowId: tab.windowId, index: tab.index, url: tab.url, title: tab.title,
        favIconUrl: null, pinned: false, active: false, incognito: false, groupId: null, cookieStoreId: null,
      };
    },
    async updateTab(tabId: number, props: { active?: boolean; pinned?: boolean; url?: string }) {
      calls.updatedTabs.push({ tabId, props });
    },
    async removeTabs(tabIds: number[]) {
      calls.removedTabs.push(...tabIds);
      for (const id of tabIds) {
        const pos = tabs.findIndex((t) => t.id === id);
        if (pos >= 0) tabs.splice(pos, 1);
      }
    },
    async createGroup(windowId: number, tabIds: number[]) {
      const groupId = nextGroupId++;
      calls.groups.push({ windowId, tabIds });
      return groupId;
    },
    async updateGroup(_groupId: number, props: Record<string, unknown>) {
      if (calls.groups.length > 0) calls.groups[calls.groups.length - 1].props = props;
    },
    getURL(path: string) { return `chrome-extension://test/${path}`; },
  } as unknown as PlatformAdapter;
  return { adapter, calls, tabs };
}

// ---------- Тесты ----------

describe('restrictedForUrl', () => {
  it('служебные схемы помечаются ограниченными', () => {
    expect(restrictedForUrl('chrome://settings/')).toBe(true);
    expect(restrictedForUrl('about:config')).toBe(true);
    expect(restrictedForUrl('file:///etc/hosts')).toBe(true);
    expect(restrictedForUrl('moz-extension://uuid/popup.html')).toBe(true);
    expect(restrictedForUrl('chrome-extension://id/popup.html')).toBe(true);
  });
  it('обычные сайты не ограничены', () => {
    expect(restrictedForUrl('https://example.com/')).toBe(false);
    expect(restrictedForUrl('http://example.co.uk/a')).toBe(false);
  });
});

describe('ensureUniqueName', () => {
  it('свободное имя возвращается как есть', async () => {
    const repo = new StorageRepository(fakeStorage());
    expect(await ensureUniqueName(repo, 'Работа')).toBe('Работа');
  });
  it('конфликт имени получает числовой суффикс', async () => {
    const repo = new StorageRepository(fakeStorage());
    await createSessionFromWindow(fakeAdapter({ tabs: [tabState({ id: 1, index: 0 })] }).adapter, repo, 1, 'Работа');
    expect(await ensureUniqueName(repo, 'Работа')).toBe('Работа (2)');
    await createSessionFromWindow(fakeAdapter({ tabs: [tabState({ id: 2, index: 0 })] }).adapter, repo, 1, 'Работа');
    expect(await ensureUniqueName(repo, 'Работа')).toBe('Работа (3)');
  });
});

describe('createSessionFromWindow / updateSessionFromWindow', () => {
  it('создание сессии: метаданные, версия, индекс, связь окна', async () => {
    const repo = new StorageRepository(fakeStorage());
    const { adapter } = fakeAdapter({
      tabs: [
        tabState({ id: 1, index: 0, url: 'https://mail.google.com/', title: 'Почта', pinned: true }),
        tabState({ id: 2, index: 1, url: 'https://example.com/', title: 'Пример', active: true, groupId: 7 }),
      ],
      groups: [{ id: 7, title: 'Работа', color: 'blue', collapsed: false }],
    });

    const meta = await createSessionFromWindow(adapter, repo, 1, 'Работа');
    expect(meta.name).toBe('Работа');
    expect(meta.state).toBe('open');
    expect(meta.autoSave).toBe(true);

    const version = await repo.getVersion(meta.sessionId, meta.currentVersionId);
    expect(version).not.toBeNull();
    expect(version!.trigger).toBe('manual');
    expect(version!.tabs.map((t) => t.url)).toEqual(['https://mail.google.com/', 'https://example.com/']);
    expect(version!.tabs[0].pinned).toBe(true);
    expect(version!.tabs[1].groupKey).toBe('g0');
    expect(version!.groups[0]).toMatchObject({ groupKey: 'g0', title: 'Работа', color: 'blue', collapsed: false });
    expect(version!.activeTabIndex).toBe(1);

    const index = await repo.getSessionsIndex();
    expect(index).toHaveLength(1);
    expect(index[0].tabCount).toBe(2);

    const winmap = await repo.getWinmap();
    expect(winmap['1']).toEqual({ sessionId: meta.sessionId, pendingCopyOf: null });
  });

  it('повторное сохранение — вторая версия под тем же именем (FR-SAV-1), имена не дублируются', async () => {
    const repo = new StorageRepository(fakeStorage());
    const first = fakeAdapter({ tabs: [tabState({ id: 1, index: 0 })] });
    const meta = await createSessionFromWindow(first.adapter, repo, 1, 'Проект');
    const firstVersionId = meta.currentVersionId;

    const second = fakeAdapter({ tabs: [tabState({ id: 5, index: 0 }), tabState({ id: 6, index: 1 })] });
    const updated = await updateSessionFromWindow(second.adapter, repo, 1, meta.sessionId, 'manual');
    expect(updated.name).toBe('Проект');
    expect(updated.currentVersionId).not.toBe(firstVersionId);
    expect(await repo.getVersion(meta.sessionId, firstVersionId)).not.toBeNull();
    const secondVersion = await repo.getVersion(meta.sessionId, updated.currentVersionId);
    expect(secondVersion!.tabs).toHaveLength(2);
    const index = await repo.getSessionsIndex();
    expect(index[0].tabCount).toBe(2);
  });

  it('снапшот сортирует вкладки по позиции и помечает активную', async () => {
    const { adapter } = fakeAdapter({
      tabs: [
        tabState({ id: 3, index: 1, url: 'https://b.example/' }),
        tabState({ id: 1, index: 0, url: 'https://a.example/' }),
        tabState({ id: 2, index: 2, url: 'chrome://settings/', active: true }),
      ],
    });
    const snap = await snapshotWindow(adapter, 1);
    expect(snap.tabs.map((t) => t.url)).toEqual(['https://a.example/', 'https://b.example/', 'chrome://settings/']);
    expect(snap.tabs[2].restricted).toBe(true);
    expect(snap.activeTabIndex).toBe(2);
  });
});

describe('restoreSession', () => {
  it('восстановление: порядок, закрепления, группы, активная вкладка, связь', async () => {
    const repo = new StorageRepository(fakeStorage());
    const source = fakeAdapter({
      tabs: [
        tabState({ id: 1, index: 0, url: 'https://a.example/', pinned: true }),
        tabState({ id: 2, index: 1, url: 'https://b.example/', active: true, groupId: 7 }),
        tabState({ id: 3, index: 2, url: 'https://c.example/', groupId: 7 }),
      ],
      groups: [{ id: 7, title: 'Пакет', color: 'red', collapsed: true }],
    });
    const meta = await createSessionFromWindow(source.adapter, repo, 1, 'С восстановлением');

    // Окно 1 после закрытия: связь в winmap устарела, getWindow(1) бросает ошибку.
    const { adapter, calls } = fakeAdapter({
      tabs: [tabState({ id: 900, index: 0, url: 'about:blank', windowId: 9 })],
      deadWindows: [1],
    });
    const windowId = await restoreSession(adapter, repo, meta.sessionId);
    expect(windowId).toBe(9);
    expect(calls.createdWindows).toBe(1);
    expect(calls.createdTabs.map((t) => t.url)).toEqual(['https://a.example/', 'https://b.example/', 'https://c.example/']);
    expect(calls.removedTabs).toContain(900);
    const pinCalls = calls.updatedTabs.filter((u) => u.props.pinned === true);
    expect(pinCalls).toHaveLength(1);
    expect(calls.groups).toHaveLength(1);
    expect(calls.groups[0].tabIds).toHaveLength(2);
    expect(calls.groups[0].props).toEqual({ collapsed: true, title: 'Пакет', color: 'red' });
    const activeCalls = calls.updatedTabs.filter((u) => u.props.active === true);
    expect(activeCalls).toHaveLength(1);
    const winmap = await repo.getWinmap();
    expect(winmap['9']).toEqual({ sessionId: meta.sessionId, pendingCopyOf: null });
    const refreshed = await repo.getSessionMeta(meta.sessionId);
    expect(refreshed!.state).toBe('open');
  });

  it('неоткрываемый адрес заменяется вкладкой-заглушкой (FR-SES-12)', async () => {
    const repo = new StorageRepository(fakeStorage());
    const source = fakeAdapter({ tabs: [tabState({ id: 1, index: 0, url: 'file:///etc/hosts' })] });
    const meta = await createSessionFromWindow(source.adapter, repo, 1, 'С файлом');

    const { adapter, calls } = fakeAdapter({
      tabs: [tabState({ id: 900, index: 0, url: 'about:blank', windowId: 9 })],
      deadWindows: [1],
      failUrls: ['file://'],
    });
    await restoreSession(adapter, repo, meta.sessionId);
    expect(calls.createdTabs.some((t) => t.url.includes('placeholder.html?url='))).toBe(true);
    expect(calls.removedTabs).toContain(900);
  });

  it('уже открытая сессия не восстанавливается повторно', async () => {
    const repo = new StorageRepository(fakeStorage());
    const source = fakeAdapter({ tabs: [tabState({ id: 1, index: 0 })] });
    const meta = await createSessionFromWindow(source.adapter, repo, 1, 'Открыта');
    // Окно 1 живо (deadWindows пуст)
    const { adapter } = fakeAdapter({ tabs: [tabState({ id: 900, index: 0, url: 'about:blank', windowId: 9 })] });
    await expect(restoreSession(adapter, repo, meta.sessionId)).rejects.toThrow('session-already-open');
  });
});
