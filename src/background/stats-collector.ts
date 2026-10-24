// Фоновый сборщик статистики (4.1-4.2): глобально активная вкладка направляет
// интервалы в движок той сессии, с которой связано окно; движки переживают выгрузку
// фона в storage.session, снимки — в s:{sessionId}:stats. Приватные окна игнорируются.

import type { PlatformAdapter } from '../platform/adapter.ts';
import { StorageRepository } from '../core/storage.ts';
import { StatsEngine, SiteStatSnapshot } from '../core/stats.ts';
import { SiteStat } from '../core/types.ts';

const ENGINE_KEY_PREFIX = 'stats-engine:';

export class StatsCollector {
  private readonly adapter: PlatformAdapter;
  private readonly repo: StorageRepository;
  private readonly engines = new Map<string, StatsEngine>();
  private activeSessionId: string | null = null;
  private idleThresholdSec = 60;
  private suppressMs = 5000;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private started = false;

  constructor(adapter: PlatformAdapter, repo: StorageRepository) {
    this.adapter = adapter;
    this.repo = repo;
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    const settings = await this.repo.getSettings();
    this.idleThresholdSec = settings.idleThresholdSec;
    this.suppressMs = settings.suppressMs;
    await this.adapter.setIdleThreshold(this.idleThresholdSec);

    this.adapter.onTabActivated((_tabId, windowId) => void this.onTabActivated(windowId));
    this.adapter.onTabUpdated((_tabId, windowId, change) => {
      if (change.url) void this.onUrlChanged(windowId, change.url);
    });
    this.adapter.onWindowFocusChanged((windowId) => void this.onFocusChanged(windowId));
    this.adapter.onIdleStateChanged((state) => {
      const now = Date.now();
      if (state === 'idle' || state === 'locked') {
        this.activeEngine()?.handle({ type: 'idle', time: now });
      } else {
        this.activeEngine()?.handle({ type: 'active', time: now });
      }
      void this.flushSoon();
    });

    this.flushTimer = setInterval(() => void this.flushAll(), 30_000);
  }

  stop(): void {
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.flushTimer = null;
    this.started = false;
  }

  // Сброс накопленного в памяти (после удаления всех данных).
  resetContext(): void {
    this.engines.clear();
    this.activeSessionId = null;
  }

  // Массовое восстановление вкладок — включить окно подавления переключений (FR-STAT-7).
  noteRestoreBurst(sessionId: string | null): void {
    const now = Date.now();
    if (sessionId) {
      this.engineFor(sessionId).handle({ type: 'restoreBurst', time: now });
    }
    this.activeEngine()?.handle({ type: 'restoreBurst', time: now });
  }

  private activeEngine(): StatsEngine | null {
    return this.activeSessionId ? this.engineFor(this.activeSessionId) : null;
  }

  private engineFor(sessionId: string): StatsEngine {
    let engine = this.engines.get(sessionId);
    if (!engine) {
      engine = new StatsEngine(this.idleThresholdSec, this.suppressMs);
      this.engines.set(sessionId, engine);
    }
    return engine;
  }

  private async sessionOfWindow(windowId: number): Promise<string | null> {
    const winmap = await this.repo.getWinmap();
    return winmap[String(windowId)]?.sessionId ?? null;
  }

  private async isIncognito(windowId: number): Promise<boolean> {
    try {
      const win = await this.adapter.getWindow(windowId);
      return win.incognito;
    } catch {
      return true; // окно исчезло — не учитываем
    }
  }

  private async onTabActivated(windowId: number): Promise<void> {
    if (await this.isIncognito(windowId)) return;
    const tabs = await this.adapter.queryTabs({ windowId });
    const active = tabs.find((t) => t.active) ?? tabs[0];
    if (!active || active.id === null) return;
    const sessionId = await this.sessionOfWindow(windowId);
    const now = Date.now();
    if (sessionId !== this.activeSessionId) {
      // закрыть интервал прежней сессии, переключить накопление
      this.activeEngine()?.handle({ type: 'focusChanged', windowId: null, time: now });
      this.activeSessionId = sessionId;
    }
    if (!sessionId) return;
    this.engineFor(sessionId).handle({ type: 'activated', windowId, tabId: active.id, url: active.url, time: now });
    void this.flushSoon();
  }

  private async onUrlChanged(windowId: number, url: string): Promise<void> {
    if (await this.isIncognito(windowId)) return;
    const sessionId = await this.sessionOfWindow(windowId);
    if (!sessionId) return;
    const tabs = await this.adapter.queryTabs({ windowId });
    const active = tabs.find((t) => t.active);
    if (!active || active.id === null) return;
    this.engineFor(sessionId).handle({ type: 'urlChanged', windowId, tabId: active.id, url, time: Date.now() });
    void this.flushSoon();
  }

  private async onFocusChanged(windowId: number): Promise<void> {
    const now = Date.now();
    if (windowId === this.adapterNoneWindowId()) {
      // браузер потерял фокус целиком (WINDOW_ID_NONE)
      this.activeEngine()?.handle({ type: 'focusChanged', windowId: null, time: now });
      void this.flushSoon();
      return;
    }
    if (await this.isIncognito(windowId)) {
      this.activeEngine()?.handle({ type: 'focusChanged', windowId: null, time: now });
      return;
    }
    // Свёрнутое окно теряет фокус: проверить состояние (гибрид из ТЗ 2.2).
    try {
      const win = await this.adapter.getWindow(windowId);
      if (win.state === 'minimized') {
        this.activeEngine()?.handle({ type: 'focusChanged', windowId: null, time: now });
        void this.flushSoon();
        return;
      }
    } catch {
      return;
    }
    const sessionId = await this.sessionOfWindow(windowId);
    if (sessionId !== this.activeSessionId) {
      this.activeEngine()?.handle({ type: 'focusChanged', windowId: null, time: now });
      this.activeSessionId = sessionId;
    }
    if (sessionId) {
      this.engineFor(sessionId).handle({ type: 'focusChanged', windowId, time: now });
    }
    void this.flushSoon();
  }

  private adapterNoneWindowId(): number {
    const g = globalThis as Record<string, any>;
    const api = g.browser ?? g.chrome;
    return api?.windows?.WINDOW_ID_NONE ?? -1;
  }

  // ---------- Персистентность ----------

  private async flushSoon(): Promise<void> {
    // Дешёвая запись: снимок и состояние пишутся при следующем такте flushAll;
    // интервал 30 с заметно короче порогов начисления.
  }

  async flushAll(): Promise<void> {
    for (const [sessionId, engine] of this.engines) {
      const snapshot = engine.snapshot();
      await this.repo.saveStats(sessionId, this.toSiteStats(snapshot));
      await this.adapter.storage.sessionSet({ [`${ENGINE_KEY_PREFIX}${sessionId}`]: engine.serialize() }).catch(() => undefined);
    }
  }

  private toSiteStats(snapshot: SiteStatSnapshot[]): SiteStat[] {
    return snapshot.map((s) => ({
      siteKey: s.siteKey,
      switches: s.switches,
      activeMs: s.activeMs,
      lastActiveAt: s.lastActiveAt,
      pages: s.pages,
    }));
  }

  // Сброс статистики сессии (FR-STAT-9).
  async resetStats(sessionId: string): Promise<void> {
    this.engineFor(sessionId).reset();
    await this.repo.saveStats(sessionId, []);
    await this.adapter.storage.sessionRemove([`${ENGINE_KEY_PREFIX}${sessionId}`]).catch(() => undefined);
  }

  // Загрузка накопленного при пробуждении фона: статистика читается из хранилища.
  async readStats(sessionId: string): Promise<SiteStat[]> {
    return this.repo.getStats(sessionId);
  }
}
