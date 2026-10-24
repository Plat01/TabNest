import { describe, expect, it } from 'vitest';
import { StorageRepository } from '../src/core/storage.ts';
import { createSessionFromWindow } from '../src/background/tracker.ts';
import { applyImport, buildExport, importPreview, parseExport } from '../src/core/transfer.ts';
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

function fakeAdapter() {
  const tabs = [
    { id: 1, index: 0, url: 'https://a.example/', title: 'А', pinned: false, active: true, groupId: null, windowId: 1 },
  ];
  return {
    name: 'chrome' as const,
    capabilities: { tabGroups: true, containers: false },
    async queryTabs() {
      return tabs.map((t) => ({
        id: t.id, windowId: t.windowId, index: t.index, url: t.url, title: t.title, favIconUrl: null,
        pinned: t.pinned, active: t.active, incognito: false, groupId: null, cookieStoreId: null,
      }));
    },
    async queryGroups() { return []; },
  } as unknown as PlatformAdapter;
}

describe('экспорт и импорт (FR-XCH, К-10 механика)', () => {
  it('экспорт содержит формат 1, метаданные без state/trashedAt, текущую версию и статистику', async () => {
    const repo = new StorageRepository(fakeStorage());
    const meta = await createSessionFromWindow(fakeAdapter(), repo, 1, 'Перенос');
    await repo.saveStats(meta.sessionId, [{ siteKey: 'example.com', switches: 2, activeMs: 60_000, lastActiveAt: 1, pages: [] }]);

    const file = await buildExport(repo, 'chrome', [meta.sessionId], { includeHistory: false, includeStats: true });
    expect(file.formatVersion).toBe(1);
    expect(file.sourceBrowser).toBe('chrome');
    expect(file.sessions).toHaveLength(1);
    const session = file.sessions[0];
    expect(session.meta).not.toHaveProperty('state');
    expect(session.meta).not.toHaveProperty('trashedAt');
    expect(session.meta).not.toHaveProperty('pendingCopyOf');
    expect(session.currentVersion.tabs[0].url).toBe('https://a.example/');
    expect(session.stats).toHaveLength(1);
    expect(session.history).toBeNull();

    // сериализация и обратный разбор
    const parsed = parseExport(JSON.stringify(file));
    expect(parsed.sessions[0].meta.sessionId).toBe(meta.sessionId);
  });

  it('импорт как новая: сессия появляется закрытой с теми же идентификаторами', async () => {
    const repo = new StorageRepository(fakeStorage());
    const sourceRepo = new StorageRepository(fakeStorage());
    const meta = await createSessionFromWindow(fakeAdapter(), sourceRepo, 1, 'Из Chrome');
    const file = await buildExport(sourceRepo, 'chrome', [meta.sessionId], { includeHistory: false, includeStats: false });

    const preview = await importPreview(repo, file);
    expect(preview[0].exists).toBe(false);
    expect(preview[0].nameConflict).toBe(false);

    const result = await applyImport(repo, file, [{ sessionId: meta.sessionId, action: 'add' }], { closeOpenWindow: async () => undefined });
    expect(result.added).toBe(1);
    const imported = await repo.getSessionMeta(meta.sessionId);
    expect(imported!.state).toBe('closed');
    const version = await repo.getVersion(meta.sessionId, imported!.currentVersionId);
    expect(version!.tabs[0].url).toBe('https://a.example/');
  });

  it('совпадающее имя при импорте получает суффикс источника (FR-XCH-3)', async () => {
    const repo = new StorageRepository(fakeStorage());
    const sourceRepo = new StorageRepository(fakeStorage());
    const meta = await createSessionFromWindow(fakeAdapter(), sourceRepo, 1, 'Работа');
    const file = await buildExport(sourceRepo, 'chrome', [meta.sessionId], { includeHistory: false, includeStats: false });

    // в приёмнике уже есть сессия с тем же именем, но другим sessionId
    const local = await createSessionFromWindow(fakeAdapter(), repo, 1, 'Работа');
    void local;

    const preview = await importPreview(repo, file);
    expect(preview[0].nameConflict).toBe(true);
    expect(preview[0].suggestedName).toBe('Работа (из Chrome)');

    const result = await applyImport(repo, file, [{ sessionId: meta.sessionId, action: 'add', name: preview[0].suggestedName }], { closeOpenWindow: async () => undefined });
    expect(result.added).toBe(1);
    const index = await repo.getSessionsIndex();
    const names = index.map((s) => s.name).sort();
    expect(names).toEqual(['Работа', 'Работа (из Chrome)']);
  });

  it('замена по идентификатору перезаписывает версию, не создавая двойников', async () => {
    const repo = new StorageRepository(fakeStorage());
    const sourceRepo = new StorageRepository(fakeStorage());
    const meta = await createSessionFromWindow(fakeAdapter(), sourceRepo, 1, 'Для замены');
    // изменение в источнике и повторный экспорт
    const file1 = await buildExport(sourceRepo, 'chrome', [meta.sessionId], { includeHistory: false, includeStats: false });
    await applyImport(repo, file1, [{ sessionId: meta.sessionId, action: 'add' }], { closeOpenWindow: async () => undefined });

    const beforeVersions = await repo.listVersionIds(meta.sessionId);
    const file2 = await buildExport(sourceRepo, 'chrome', [meta.sessionId], { includeHistory: false, includeStats: false });
    const result = await applyImport(repo, file2, [{ sessionId: meta.sessionId, action: 'replace' }], { closeOpenWindow: async () => undefined });
    expect(result.replaced).toBe(1);
    const afterVersions = await repo.listVersionIds(meta.sessionId);
    // версии заменены, а не добавлены
    expect(afterVersions.length).toBeLessThanOrEqual(beforeVersions.length);
  });
});
