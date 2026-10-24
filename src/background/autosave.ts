// Автосохранение (3.1, 3.2; FR-SAV-2..6, 7.1): rolling snapshot привязанных окон,
// черновик по дебаунсу 10 с, принудительный сброс не реже 60 с, финализация версии
// при закрытии окна из снапшота (не из запроса вкладок), защита от пустых перезаписей.
// Фон уничтожаем: контекст окна восстанавливается из хранилища, память — только кэш.

import type { PlatformAdapter } from '../platform/adapter.ts';
import { StorageRepository } from '../core/storage.ts';
import { appendVersion, pruneHistory } from '../core/history.ts';
import { Draft, SessionMeta, Settings, Version } from '../core/types.ts';
import { snapshotWindow, type WindowSnapshot } from './tracker.ts';

interface TrackedWindow {
  windowId: number;
  sessionId: string | null;       // null — несохранённая копия
  pendingCopyOf: string | null;
  snapshot: WindowSnapshot | null;
  dirty: boolean;
  lastWrite: number;
}

export class AutosaveEngine {
  private readonly adapter: PlatformAdapter;
  private readonly repo: StorageRepository;
  private settings: Settings | null = null;
  private readonly windows = new Map<number, TrackedWindow>();
  private readonly debounceTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private started = false;

  constructor(adapter: PlatformAdapter, repo: StorageRepository) {
    this.adapter = adapter;
    this.repo = repo;
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.settings = await this.repo.getSettings();

    this.adapter.onTabCreated((tab) => void this.touchWindow(tab.windowId));
    this.adapter.onTabUpdated((_tabId, windowId) => void this.touchWindow(windowId));
    this.adapter.onTabRemoved((_tabId, windowId, windowClosing) => {
      if (!windowClosing) void this.touchWindow(windowId);
    });
    this.adapter.onTabMoved((_tabId, windowId) => void this.touchWindow(windowId));
    this.adapter.onTabActivated((_tabId, windowId) => void this.touchWindow(windowId));
    this.adapter.onWindowRemoved((windowId) => void this.onWindowRemoved(windowId));

    // Периодический сброс черновика (12.3: 60 с). Интервал живёт, пока жив процесс;
    // после выгрузки черновик остаётся от последнего сброса.
    this.flushTimer = setInterval(() => void this.flushAged(), 15_000);
  }

  stop(): void {
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.flushTimer = null;
    this.started = false;
  }

  // Сброс кэша контекста (после удаления всех данных).
  resetContext(): void {
    this.windows.clear();
    for (const timer of this.debounceTimers.values()) clearTimeout(timer);
    this.debounceTimers.clear();
  }

  async refreshSettings(): Promise<void> {
    this.settings = await this.repo.getSettings();
  }

  // ---------- Контекст ----------

  private async trackedFor(windowId: number): Promise<TrackedWindow | null> {
    const cached = this.windows.get(windowId);
    if (cached) return cached;
    const winmap = await this.repo.getWinmap();
    const binding = winmap[String(windowId)];
    if (!binding) return null;
    if (binding.sessionId) {
      const meta = await this.repo.getSessionMeta(binding.sessionId);
      if (!meta || !meta.autoSave || meta.trashedAt !== null) return null;
    }
    const tracked: TrackedWindow = {
      windowId,
      sessionId: binding.sessionId,
      pendingCopyOf: binding.pendingCopyOf,
      snapshot: null,
      dirty: false,
      lastWrite: 0,
    };
    this.windows.set(windowId, tracked);
    return tracked;
  }

  // Обновление снапшота окна из реального состояния + отметка грязности.
  private async touchWindow(windowId: number): Promise<void> {
    const tracked = await this.trackedFor(windowId);
    if (!tracked) return;
    try {
      tracked.snapshot = await snapshotWindow(this.adapter, windowId);
    } catch {
      return; // окно уже закрыто — финализация придёт через windows.onRemoved
    }
    tracked.dirty = true;
    this.scheduleWrite(tracked);
  }

  private scheduleWrite(tracked: TrackedWindow): void {
    const existing = this.debounceTimers.get(tracked.windowId);
    if (existing) clearTimeout(existing);
    const debounceMs = this.settings?.debounceMs ?? 10_000;
    this.debounceTimers.set(tracked.windowId, setTimeout(() => {
      this.debounceTimers.delete(tracked.windowId);
      void this.writeDraft(tracked, 'debounce');
    }, debounceMs));
  }

  private async flushAged(): Promise<void> {
    const flushMs = this.settings?.flushIntervalMs ?? 60_000;
    for (const tracked of this.windows.values()) {
      if (tracked.dirty && Date.now() - tracked.lastWrite >= flushMs) {
        await this.writeDraft(tracked, 'flush');
      }
    }
  }

  private async writeDraft(tracked: TrackedWindow, reason: string): Promise<void> {
    if (!tracked.dirty || tracked.snapshot === null) return;
    const draft: Draft = {
      sessionId: tracked.sessionId ?? `copy:${tracked.windowId}`,
      updatedAt: Date.now(),
      tabs: tracked.snapshot.tabs,
      groups: tracked.snapshot.groups,
      activeTabIndex: tracked.snapshot.activeTabIndex,
      emptySuspicious: tracked.snapshot.tabs.length === 0,
    };
    if (tracked.sessionId) {
      await this.repo.saveDraft(draft);
      await this.adapter.storage.sessionSet({ [`draft:${tracked.sessionId}`]: draft }).catch(() => undefined);
    } else {
      // Копия: черновик только в памяти процесса и storage.session (7.4) — оригинал не трогается.
      await this.adapter.storage.sessionSet({ [`copy-draft:${tracked.windowId}`]: draft }).catch(() => undefined);
    }
    tracked.dirty = false;
    tracked.lastWrite = Date.now();
    void reason;
  }

  // ---------- Финализация при закрытии окна (3.2, 7.1) ----------

  private async onWindowRemoved(windowId: number): Promise<void> {
    const timer = this.debounceTimers.get(windowId);
    if (timer) {
      clearTimeout(timer);
      this.debounceTimers.delete(windowId);
    }
    const tracked = this.windows.get(windowId) ?? null;
    this.windows.delete(windowId);

    const winmap = await this.repo.getWinmap();
    const binding = winmap[String(windowId)];
    if (!binding) return;

    if (!binding.sessionId) {
      // Несохранённая копия закрывается — ничего не создаём (7.4).
      delete winmap[String(windowId)];
      await this.repo.saveWinmap(winmap);
      return;
    }

    const sessionId = binding.sessionId;
    const meta = await this.repo.getSessionMeta(sessionId);
    if (!meta) {
      delete winmap[String(windowId)];
      await this.repo.saveWinmap(winmap);
      return;
    }

    // Источник — rolling snapshot из памяти, иначе черновик с диска (7.1).
    let snapshot: WindowSnapshot | null = tracked?.snapshot ?? null;
    if (!snapshot) {
      const draft = await this.repo.getDraft(sessionId);
      if (draft) {
        snapshot = { tabs: draft.tabs, groups: draft.groups, activeTabIndex: draft.activeTabIndex };
      }
    }

    if (!snapshot || snapshot.tabs.length === 0) {
      await this.handleEmptyClose(meta, snapshot);
    } else {
      await this.finalizeFromSnapshot(meta, snapshot, 'window-close');
    }

    delete winmap[String(windowId)];
    await this.repo.saveWinmap(winmap);
  }

  // Защита FR-SAV-6: пустой снапшот поверх непустой версии не фиксируется.
  private async handleEmptyClose(meta: SessionMeta, snapshot: WindowSnapshot | null): Promise<void> {
    const current = await this.repo.getVersion(meta.sessionId, meta.currentVersionId);
    if (current && current.tabs.length > 0) {
      if (snapshot === null) {
        // Снапшота нет вовсе (ни в памяти, ни черновика): окно закрыли без изменений
        // после последнего сохранения — закрываем сессию с существующей версией,
        // данные не теряются и пометка «окно стало пустым» не нужна.
        meta.state = 'closed';
        await this.repo.saveSessionMeta(meta);
        const index = await this.repo.getSessionsIndex();
        const pos = index.findIndex((s) => s.sessionId === meta.sessionId);
        if (pos >= 0) {
          index[pos] = { ...index[pos], state: meta.state, updatedAt: meta.updatedAt };
          await this.repo.saveSessionsIndex(index);
        }
        return;
      }
      // Пустой снапшот поверх непустой версии: пометка без фиксации версии (FR-SAV-6).
      await this.repo.saveDraft({
        sessionId: meta.sessionId,
        updatedAt: Date.now(),
        tabs: snapshot.tabs,
        groups: snapshot.groups,
        activeTabIndex: snapshot.activeTabIndex,
        emptySuspicious: true,
      });
      return; // версия не фиксируется; статус покажет UI
    }
    if (snapshot) {
      // прошлой версии нет или она пуста — фиксируем как есть
      await this.finalizeFromSnapshot(meta, snapshot, 'window-close');
    }
  }

  private async finalizeFromSnapshot(
    meta: SessionMeta,
    snapshot: WindowSnapshot,
    trigger: Version['trigger'],
  ): Promise<void> {
    await appendVersion(this.repo, meta, snapshot, trigger);
    meta.state = 'closed';
    await this.repo.saveSessionMeta(meta);
    await this.repo.deleteDraft(meta.sessionId);
    await this.adapter.storage.sessionRemove([`draft:${meta.sessionId}`]).catch(() => undefined);
    const settings = this.settings ?? await this.repo.getSettings();
    await pruneHistory(this.repo, meta.sessionId, settings);
    // индекс
    const index = await this.repo.getSessionsIndex();
    const pos = index.findIndex((s) => s.sessionId === meta.sessionId);
    if (pos >= 0) {
      index[pos] = { ...index[pos], state: meta.state, updatedAt: meta.updatedAt, tabCount: snapshot.tabs.length };
      await this.repo.saveSessionsIndex(index);
    }
  }
}
