import { describe, expect, it } from 'vitest';
import { StorageRepository } from '../src/core/storage.ts';
import { createSessionFromWindow } from '../src/background/tracker.ts';
import { restoreSessionCopy, saveCopyAsSession, copySuggestedName } from '../src/background/copies.ts';
import { cleanupTrash, purgeSession, restoreFromTrash, trashSession } from '../src/background/trash.ts';
import type { PlatformAdapter } from '../src/platform/adapter.ts';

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

function fakeAdapter(opts: { tabs?: ReturnType<typeof tabState>[]; newWindowId?: number } = {}) {
  const tabs: ReturnType<typeof tabState>[] = opts.tabs ? opts.tabs.map((t) => ({ ...t })) : [];
  let nextTabId = 5000;
  const adapter = {
    name: 'chrome',
    capabilities: { tabGroups: true, containers: false },
    async queryTabs(query: { windowId?: number }) {
      const list = query.windowId !== undefined ? tabs.filter((t) => t.windowId === query.windowId) : tabs;
      return list.map((t) => ({
        id: t.id, windowId: t.windowId, index: t.index, url: t.url, title: t.title, favIconUrl: null,
        pinned: t.pinned, active: t.active, incognito: false, groupId: null, cookieStoreId: null,
      }));
    },
    async queryGroups() { return []; },
    async createWindow() { return { id: opts.newWindowId ?? 9, focused: true, state: 'normal', incognito: false }; },
    async getWindow(windowId: number) { return { id: windowId, focused: true, state: 'normal', incognito: false }; },
    async focusWindow() { void 0; },
    async createTab(props: { url: string; index?: number; windowId?: number }) {
      const tab = tabState(nextTabId++, props.index ?? 0, props.url, props.windowId ?? 9);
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
    getURL(path: string) { return `chrome-extension://test/${path}`; },
  } as unknown as PlatformAdapter;
  return { adapter, tabs };
}

describe('копии сессий (К-5, FR-SES-6..7)', () => {
  it('сохранение копии не изменяет ни одну версию и метаданные оригинала', async () => {
    const repo = new StorageRepository(fakeStorage());
    const source = fakeAdapter({ tabs: [tabState(1, 0, 'https://a.example/'), tabState(2, 1, 'https://b.example/')] });
    const original = await createSessionFromWindow(source.adapter, repo, 1, 'Оригинал');
    const originalVersion = await repo.getVersion(original.sessionId, original.currentVersionId);
    const originalMetaSnapshot = { ...original };

    // открыть копию в новом окне
    const copier = fakeAdapter({ newWindowId: 77 });
    const copyWindowId = await restoreSessionCopy(copier.adapter, repo, original.sessionId);
    expect(copyWindowId).toBe(77);
    const winmap = await repo.getWinmap();
    expect(winmap['77']).toEqual({ sessionId: null, pendingCopyOf: original.sessionId });

    // сохранить копию под предложенным именем
    const saved = await saveCopyAsSession(copier.adapter, repo, 77, original.sessionId, 'Оригинал — копия (2026-10-24 10:00)');
    expect(saved.sessionId).not.toBe(original.sessionId);
    expect(saved.pendingCopyOf).toBe(original.sessionId);

    // оригинал не изменился: метаданные и версии
    const afterMeta = await repo.getSessionMeta(original.sessionId);
    expect(afterMeta).toMatchObject({
      sessionId: originalMetaSnapshot.sessionId,
      name: originalMetaSnapshot.name,
      currentVersionId: originalMetaSnapshot.currentVersionId,
      updatedAt: originalMetaSnapshot.updatedAt,
    });
    const afterVersion = await repo.getVersion(original.sessionId, original.currentVersionId);
    expect(afterVersion).toEqual(originalVersion);
    // связь копии перезаписана на собственную сессию
    const winmapAfter = await repo.getWinmap();
    expect(winmapAfter['77']).toEqual({ sessionId: saved.sessionId, pendingCopyOf: null });
  });

  it('предложение имени копии: «{оригинал} — копия (ГГГГ-ММ-ДД ЧЧ:ММ)» с суффиксом при совпадении', async () => {
    const repo = new StorageRepository(fakeStorage());
    const source = fakeAdapter({ tabs: [tabState(1, 0, 'https://a.example/')] });
    const original = await createSessionFromWindow(source.adapter, repo, 1, 'Проект');
    const suggested = await copySuggestedName(repo, original);
    expect(suggested).toMatch(/^Проект — копия \(\d{4}-\d{2}-\d{2} \d{2}:\d{2}\)$/);
    // занять предложенное имя — следующий вариант получает суффикс (2)
    const copier = fakeAdapter({ newWindowId: 78 });
    await restoreSessionCopy(copier.adapter, repo, original.sessionId);
    const first = await saveCopyAsSession(copier.adapter, repo, 78, original.sessionId, suggested);
    expect(first.name).toBe(suggested);
    const copier2 = fakeAdapter({ newWindowId: 79 });
    await restoreSessionCopy(copier2.adapter, repo, original.sessionId);
    const secondSuggested = await copySuggestedName(repo, original);
    expect(secondSuggested).toBe(`${suggested} (2)`);
  });
});

describe('корзина (FR-SES-10, FR-PRI-2)', () => {
  it('удаление в корзину снимает привязку окна; восстановление возвращает', async () => {
    const repo = new StorageRepository(fakeStorage());
    const source = fakeAdapter({ tabs: [tabState(1, 0, 'https://a.example/')] });
    const meta = await createSessionFromWindow(source.adapter, repo, 1, 'Сессия');
    await trashSession(repo, meta.sessionId);
    let stored = await repo.getSessionMeta(meta.sessionId);
    expect(stored!.trashedAt).not.toBeNull();
    expect(await repo.getWinmap()['1']).toBeUndefined();
    await restoreFromTrash(repo, meta.sessionId);
    stored = await repo.getSessionMeta(meta.sessionId);
    expect(stored!.trashedAt).toBeNull();
  });

  it('окончательное удаление убирает все ключи и запись индекса', async () => {
    const repo = new StorageRepository(fakeStorage());
    const source = fakeAdapter({ tabs: [tabState(1, 0, 'https://a.example/')] });
    const meta = await createSessionFromWindow(source.adapter, repo, 1, 'Сессия');
    await purgeSession(repo, meta.sessionId);
    expect(await repo.getSessionMeta(meta.sessionId)).toBeNull();
    expect(await repo.getSessionsIndex()).toHaveLength(0);
    const versionIds = await repo.listVersionIds(meta.sessionId);
    expect(versionIds).toHaveLength(0);
  });

  it('автоочистка удаляет записи старше срока (30 дней)', async () => {
    const repo = new StorageRepository(fakeStorage());
    const source = fakeAdapter({ tabs: [tabState(1, 0, 'https://a.example/')] });
    const oldSession = await createSessionFromWindow(source.adapter, repo, 1, 'Старая');
    const freshSession = await createSessionFromWindow(source.adapter, repo, 1, 'Свежая');
    await trashSession(repo, oldSession.sessionId);
    await trashSession(repo, freshSession.sessionId);
    // подменить дату старой записи на 31 день назад
    const oldMeta = await repo.getSessionMeta(oldSession.sessionId);
    oldMeta!.trashedAt = Date.now() - 31 * 24 * 60 * 60 * 1000;
    await repo.saveSessionMeta(oldMeta!);
    const purged = await cleanupTrash(repo, 30);
    expect(purged).toEqual([oldSession.sessionId]);
    expect(await repo.getSessionMeta(oldSession.sessionId)).toBeNull();
    expect(await repo.getSessionMeta(freshSession.sessionId)).not.toBeNull();
  });
});
