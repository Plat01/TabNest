// Репозиторий поверх storage.local: ключи 5.3, одна логическая запись — один ключ,
// все записи через последовательный исполнитель; миграции схемы от sys:schema (7.3).

import {
  Draft, GroupRecord, PageStat, SchemaInfo, SessionMeta, SessionSummary, Settings, SiteStat,
  TabRecord, Version, WindowBinding,
  KEY_INDEX, KEY_SCHEMA, KEY_SETTINGS, KEY_WINMAP,
  keyDraft, keySessionMeta, keyStats, keyVersion,
} from './types.ts';
import { WriteQueue } from './queue.ts';

// Ядро не знает о browser.*; сюда передаётся минимальный порт хранилища из адаптера.
export interface KeyValueStorage {
  get(keys: string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

export const CURRENT_SCHEMA_VERSION = 1;

// Значения по умолчанию Settings из 12.3 (утверждены заказчиком 2026-10-24).
export const DEFAULT_SETTINGS: Settings = {
  idleThresholdSec: 60,
  debounceMs: 10_000,
  flushIntervalMs: 60_000,
  historyMax: 20,
  autoBetweenManualMax: 5,
  trashTtlDays: 30,
  suppressMs: 5_000,
};

export class StorageRepository {
  private readonly storage: KeyValueStorage;
  private readonly queue = new WriteQueue();

  constructor(storage: KeyValueStorage) {
    this.storage = storage;
  }

  // ---------- Служебные ----------

  async getSchemaInfo(): Promise<SchemaInfo> {
    const stored = await this.storage.get([KEY_SCHEMA]);
    const info = stored[KEY_SCHEMA] as SchemaInfo | undefined;
    return info && typeof info.schemaVersion === 'number' ? info : { schemaVersion: 0 };
  }

  async getSettings(): Promise<Settings> {
    const stored = await this.storage.get([KEY_SETTINGS]);
    const value = stored[KEY_SETTINGS] as Partial<Settings> | undefined;
    return { ...DEFAULT_SETTINGS, ...(value ?? {}) };
  }

  saveSettings(settings: Settings): Promise<void> {
    return this.queue.run(() => this.storage.set({ [KEY_SETTINGS]: settings }));
  }

  async getWinmap(): Promise<WindowBinding> {
    const stored = await this.storage.get([KEY_WINMAP]);
    const value = stored[KEY_WINMAP] as WindowBinding | undefined;
    return value ?? {};
  }

  saveWinmap(winmap: WindowBinding): Promise<void> {
    return this.queue.run(() => this.storage.set({ [KEY_WINMAP]: winmap }));
  }

  async getAll(): Promise<Record<string, unknown>> {
    return this.storage.get(null);
  }

  removeKeys(keys: string[]): Promise<void> {
    return this.queue.run(() => this.storage.remove(keys));
  }

  // Идентификаторы всех версий сессии (перечислением ключей; идентификаторы фиксированной длины,
  // коллизий префиксов между сессиями нет).
  async listVersionIds(sessionId: string): Promise<string[]> {
    const all = await this.storage.get(null);
    const prefix = `s:${sessionId}:v:`;
    return Object.keys(all)
      .filter((k) => k.startsWith(prefix))
      .map((k) => k.slice(prefix.length));
  }

  // Полное удаление сессии: метаданные, версии, черновик, статистика.
  async purgeSession(sessionId: string): Promise<void> {
    const all = await this.storage.get(null);
    const exact = `s:${sessionId}`;
    const keys = Object.keys(all).filter((k) => k === exact || k.startsWith(`${exact}:`));
    await this.queue.run(() => this.storage.remove(keys));
  }

  // ---------- Индекс сессий ----------

  async getSessionsIndex(): Promise<SessionSummary[]> {
    const stored = await this.storage.get([KEY_INDEX]);
    const value = stored[KEY_INDEX] as SessionSummary[] | undefined;
    return Array.isArray(value) ? value : [];
  }

  saveSessionsIndex(index: SessionSummary[]): Promise<void> {
    return this.queue.run(() => this.storage.set({ [KEY_INDEX]: index }));
  }

  // ---------- Сессии ----------

  async getSessionMeta(sessionId: string): Promise<SessionMeta | null> {
    const stored = await this.storage.get([keySessionMeta(sessionId)]);
    const value = stored[keySessionMeta(sessionId)] as SessionMeta | undefined;
    return value ?? null;
  }

  saveSessionMeta(meta: SessionMeta): Promise<void> {
    return this.queue.run(() => this.storage.set({ [keySessionMeta(meta.sessionId)]: meta }));
  }

  // ---------- Версии ----------

  async getVersion(sessionId: string, versionId: string): Promise<Version | null> {
    const key = keyVersion(sessionId, versionId);
    const stored = await this.storage.get([key]);
    return (stored[key] as Version | undefined) ?? null;
  }

  saveVersion(version: Version): Promise<void> {
    return this.queue.run(() => this.storage.set({ [keyVersion(version.sessionId, version.versionId)]: version }));
  }

  deleteVersion(sessionId: string, versionId: string): Promise<void> {
    return this.queue.run(() => this.storage.remove([keyVersion(sessionId, versionId)]));
  }

  async getVersions(sessionId: string): Promise<Version[]> {
    // Читает только ключи версий этой сессии; для списка версий нужен индекс версий.
    const meta = await this.getSessionMeta(sessionId);
    if (!meta) return [];
    const current = await this.getVersion(sessionId, meta.currentVersionId);
    return current ? [current] : [];
  }

  // ---------- Черновик ----------

  async getDraft(sessionId: string): Promise<Draft | null> {
    const key = keyDraft(sessionId);
    const stored = await this.storage.get([key]);
    return (stored[key] as Draft | undefined) ?? null;
  }

  saveDraft(draft: Draft): Promise<void> {
    return this.queue.run(() => this.storage.set({ [keyDraft(draft.sessionId)]: draft }));
  }

  deleteDraft(sessionId: string): Promise<void> {
    return this.queue.run(() => this.storage.remove([keyDraft(sessionId)]));
  }

  // ---------- Статистика ----------

  async getStats(sessionId: string): Promise<SiteStat[]> {
    const key = keyStats(sessionId);
    const stored = await this.storage.get([key]);
    const value = stored[key] as SiteStat[] | undefined;
    return Array.isArray(value) ? value : [];
  }

  saveStats(sessionId: string, stats: SiteStat[]): Promise<void> {
    return this.queue.run(() => this.storage.set({ [keyStats(sessionId)]: stats }));
  }

  deleteStats(sessionId: string): Promise<void> {
    return this.queue.run(() => this.storage.remove([keyStats(sessionId)]));
  }

  // ---------- Миграции схемы (7.3) ----------

  // Преобразование на месте; версия схемы бэкапится одним ключом на один запуск
  // (бэкап выполняет вызывающий код в фоне при реальных миграциях).
  async migrateIfNeeded(): Promise<SchemaInfo> {
    const info = await this.getSchemaInfo();
    if (info.schemaVersion === CURRENT_SCHEMA_VERSION) {
      return info;
    }
    if (info.schemaVersion === 0) {
      // Пустое хранилище или хранилище без sys:schema — инициализация.
      const created: SchemaInfo = { schemaVersion: CURRENT_SCHEMA_VERSION };
      await this.queue.run(() => this.storage.set({ [KEY_SCHEMA]: created }));
      return created;
    }
    // Миграции версий > 1 появятся при изменениях схемы.
    throw new Error(`tabnest: неизвестная версия схемы ${info.schemaVersion}`);
  }
}

// Вспомогательная нормализация вкладки/группы для записи (используется трекером).
export function makeTabRecord(partial: Partial<TabRecord> & { orderIndex: number; url: string }): TabRecord {
  return {
    title: '',
    favIconUrl: null,
    pinned: false,
    active: false,
    groupKey: null,
    cookieStoreId: null,
    restricted: false,
    ...partial,
  };
}

export function makeGroupRecord(groupKey: string, partial: Partial<GroupRecord> = {}): GroupRecord {
  return {
    title: null,
    color: null,
    collapsed: false,
    ...partial,
    groupKey,
  };
}

// Пересчёт агрегатов страницы при слиянии статистики.
export function mergePageStat(existing: PageStat | undefined, url: string, switches: number, activeMs: number, now: number): PageStat {
  if (!existing) return { url, switches, activeMs, lastActiveAt: now };
  return {
    url,
    switches: existing.switches + switches,
    activeMs: existing.activeMs + activeMs,
    lastActiveAt: Math.max(existing.lastActiveAt, now),
  };
}
