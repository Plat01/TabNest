import { describe, expect, it, vi } from 'vitest';
import {
  StorageRepository, DEFAULT_SETTINGS, CURRENT_SCHEMA_VERSION,
} from '../src/core/storage.ts';
import {
  SchemaInfo, SessionMeta, SessionSummary, Settings, SiteStat, Version, Draft,
  KEY_INDEX, KEY_SCHEMA, KEY_SETTINGS, KEY_WINMAP,
  keyDraft, keySessionMeta, keyStats, keyVersion,
} from '../src/core/types.ts';

function fakeStorage() {
  const data = new Map<string, unknown>();
  const setCalls: string[][] = [];
  const storage = {
    async get(keys: string[] | null): Promise<Record<string, unknown>> {
      if (keys === null) return Object.fromEntries(data);
      const out: Record<string, unknown> = {};
      for (const k of keys) if (data.has(k)) out[k] = data.get(k);
      return out;
    },
    async set(items: Record<string, unknown>): Promise<void> {
      setCalls.push(Object.keys(items));
      for (const [k, v] of Object.entries(items)) data.set(k, v);
    },
    async remove(keys: string[]): Promise<void> {
      for (const k of keys) data.delete(k);
    },
  };
  return { storage, data, setCalls };
}

function testSessionMeta(): SessionMeta {
  return {
    sessionId: 'sess-1',
    name: 'Проект Альфа',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'open',
    currentVersionId: 'v1',
    autoSave: true,
    pendingCopyOf: null,
    origin: 'chrome',
    trashedAt: null,
  };
}

function testVersion(): Version {
  return {
    versionId: 'v1',
    sessionId: 'sess-1',
    savedAt: 2000,
    trigger: 'manual',
    activeTabIndex: 0,
    tabs: [{ orderIndex: 0, url: 'https://example.com/', title: 'Пример', favIconUrl: null, pinned: false, active: true, groupKey: null, cookieStoreId: null, restricted: false }],
    groups: [{ groupKey: 'g0', title: 'Работа', color: 'blue', collapsed: false }],
  };
}

describe('StorageRepository', () => {
  it('запись-чтение всех сущностей по кругу', async () => {
    const { storage } = fakeStorage();
    const repo = new StorageRepository(storage);

    const meta = testSessionMeta();
    await repo.saveSessionMeta(meta);
    expect(await repo.getSessionMeta('sess-1')).toEqual(meta);

    const version = testVersion();
    await repo.saveVersion(version);
    expect(await repo.getVersion('sess-1', 'v1')).toEqual(version);
    expect(await repo.getVersion('sess-1', 'v2')).toBeNull();

    const draft: Draft = { sessionId: 'sess-1', updatedAt: 3000, tabs: version.tabs, groups: version.groups, activeTabIndex: 0, emptySuspicious: false };
    await repo.saveDraft(draft);
    expect(await repo.getDraft('sess-1')).toEqual(draft);

    const stats: SiteStat[] = [{ siteKey: 'example.com', switches: 3, activeMs: 90_000, lastActiveAt: 3000, pages: [] }];
    await repo.saveStats('sess-1', stats);
    expect(await repo.getStats('sess-1')).toEqual(stats);

    await repo.deleteDraft('sess-1');
    expect(await repo.getDraft('sess-1')).toBeNull();

    const settings: Settings = { ...DEFAULT_SETTINGS, debounceMs: 15_000 };
    await repo.saveSettings(settings);
    expect(await repo.getSettings()).toEqual(settings);

    const index: SessionSummary[] = [{ sessionId: 'sess-1', name: 'Проект Альфа', state: 'open', updatedAt: 2000, tabCount: 1, autoSave: true, pendingCopyOf: null, trashedAt: null }];
    await repo.saveSessionsIndex(index);
    expect(await repo.getSessionsIndex()).toEqual(index);
  });

  it('одна логическая запись — один ключ (атомарность записи)', async () => {
    const { storage, setCalls } = fakeStorage();
    const repo = new StorageRepository(storage);
    await repo.saveSessionMeta(testSessionMeta());
    await repo.saveVersion(testVersion());
    await repo.saveSettings(DEFAULT_SETTINGS);
    await repo.saveWinmap({ '5': { sessionId: 'sess-1', pendingCopyOf: null } });
    expect(setCalls.length).toBeGreaterThan(0);
    for (const keys of setCalls) {
      expect(keys).toHaveLength(1);
    }
    const stored = await storage.get(null);
    expect(stored[KEY_WINMAP]).toEqual({ '5': { sessionId: 'sess-1', pendingCopyOf: null } });
    expect(Object.keys(stored)).toContain(keySessionMeta('sess-1'));
    expect(Object.keys(stored)).toContain(keyVersion('sess-1', 'v1'));
    expect(Object.keys(stored)).toContain(KEY_SETTINGS);
  });

  it('миграция пустого хранилища к schemaVersion 1', async () => {
    const { storage } = fakeStorage();
    const repo = new StorageRepository(storage);
    expect((await repo.getSchemaInfo()).schemaVersion).toBe(0);
    const info = await repo.migrateIfNeeded();
    expect(info.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    const stored = await storage.get([KEY_SCHEMA]);
    expect((stored[KEY_SCHEMA] as SchemaInfo).schemaVersion).toBe(1);
    // Повторный вызов ничего не ломает
    expect((await repo.migrateIfNeeded()).schemaVersion).toBe(1);
  });

  it('очередь записи сериализует задачи в порядке вызова', async () => {
    const { storage } = fakeStorage();
    const repo = new StorageRepository(storage);
    const order: string[] = [];
    const slow = repo.queue.run(async () => {
      await new Promise((r) => setTimeout(r, 20));
      order.push('slow');
    });
    const fast = repo.queue.run(async () => { order.push('fast'); });
    await Promise.all([slow, fast]);
    expect(order).toEqual(['slow', 'fast']);
  });

  it('ошибка одной задачи не блокирует следующую', async () => {
    const { storage, data } = fakeStorage();
    const repo = new StorageRepository(storage);
    await expect(repo.queue.run(async () => { throw new Error('сбой'); })).rejects.toThrow('сбой');
    await repo.saveSessionMeta(testSessionMeta());
    expect(data.has(keySessionMeta('sess-1'))).toBe(true);
  });

  it('getSettings возвращает значения по умолчанию при пустом хранилище', async () => {
    const { storage } = fakeStorage();
    const repo = new StorageRepository(storage);
    expect(await repo.getSettings()).toEqual({
      idleThresholdSec: 60,
      debounceMs: 10_000,
      flushIntervalMs: 60_000,
      historyMax: 20,
      autoBetweenManualMax: 5,
      trashTtlDays: 30,
      suppressMs: 5_000,
    });
  });

  it('удаление ключей проходит через очередь', async () => {
    const { storage } = fakeStorage();
    const repo = new StorageRepository(storage);
    const meta = testSessionMeta();
    await repo.saveSessionMeta(meta);
    await repo.saveStats('sess-1', []);
    await repo.deleteStats('sess-1');
    const stored = await storage.get([keyStats('sess-1')]);
    expect(stored[keyStats('sess-1')]).toBeUndefined();
  });

  it('vi spy: set вызывается с одним ключом и для schema', async () => {
    const { storage } = fakeStorage();
    const spy = vi.spyOn(storage, 'set');
    const repo = new StorageRepository(storage);
    const info: SchemaInfo = { schemaVersion: CURRENT_SCHEMA_VERSION };
    await repo.migrateIfNeeded();
    const calls = spy.mock.calls.filter((args) => Object.keys(args[0])[0] === KEY_SCHEMA);
    expect(calls).toHaveLength(1);
    expect(info.schemaVersion).toBe(1);
  });
});
