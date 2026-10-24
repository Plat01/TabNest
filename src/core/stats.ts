// Движок статистики (4.5, FR-STAT-2..7; 4.1): переключения, активный просмотр,
// бездействие, подавление после массового восстановления. Браузеро-независимый:
// события подаёт фоновый сборщик, состояние сериализуемо (переживает выгрузку фона).

import { pageKeyForUrl, siteKeyForUrl } from './psl.ts';

export type StatEvent =
  | { type: 'activated'; windowId: number; tabId: number; url: string; time: number }
  | { type: 'focusChanged'; windowId: number | null; time: number }   // null = WINDOW_ID_NONE
  | { type: 'windowState'; windowId: number; state: string; time: number }
  | { type: 'urlChanged'; windowId: number; tabId: number; url: string; time: number }
  | { type: 'idle'; time: number }
  | { type: 'active'; time: number }
  | { type: 'restoreBurst'; time: number };

interface ActiveTab {
  windowId: number;
  tabId: number;
  siteKey: string;
  pageKey: string;
}

interface EngineState {
  activeTab: ActiveTab | null;
  intervalStart: number | null;
  windowFocused: boolean;
  focusedWindowId: number | null;
  suppressedUntil: number;
}

export interface PageAgg { url: string; switches: number; activeMs: number; lastActiveAt: number }
export interface SiteAgg { switches: number; activeMs: number; lastActiveAt: number; pages: Map<string, PageAgg> }

const SPECIAL = siteKeyForUrl('about:blank')!.key;

// Очки сайта: переключения + активные минуты / 5 (4.6).
export function scoreOf(switches: number, activeMs: number): number {
  return switches + activeMs / 60_000 / 5;
}

export class StatsEngine {
  state: EngineState;
  readonly sites = new Map<string, SiteAgg>();

  constructor(
    private readonly idleThresholdSec: number,
    private readonly suppressMs: number,
    state?: EngineState,
  ) {
    this.state = state ?? {
      activeTab: null,
      intervalStart: null,
      windowFocused: false,
      focusedWindowId: null,
      suppressedUntil: 0,
    };
  }

  // ---------- Сериализация (фон уничтожаем) ----------

  serialize(): { state: EngineState; sites: [string, { switches: number; activeMs: number; lastActiveAt: number; pages: [string, PageAgg][] }][] } {
    return {
      state: this.state,
      sites: [...this.sites.entries()].map(([key, agg]) => [
        key,
        { switches: agg.switches, activeMs: agg.activeMs, lastActiveAt: agg.lastActiveAt, pages: [...agg.pages.entries()] },
      ]),
    };
  }

  static deserialize(data: ReturnType<StatsEngine['serialize']>, idleThresholdSec: number, suppressMs: number): StatsEngine {
    const engine = new StatsEngine(idleThresholdSec, suppressMs, data.state);
    for (const [key, agg] of data.sites) {
      engine.sites.set(key, { switches: agg.switches, activeMs: agg.activeMs, lastActiveAt: agg.lastActiveAt, pages: new Map(agg.pages) });
    }
    return engine;
  }

  // ---------- Обработка событий ----------

  handle(event: StatEvent): void {
    switch (event.type) {
      case 'activated':
        this.onActivated(event.windowId, event.tabId, event.url, event.time);
        break;
      case 'focusChanged':
        this.onFocusChanged(event.windowId, event.time);
        break;
      case 'windowState':
        this.onWindowState(event.windowId, event.state, event.time);
        break;
      case 'urlChanged':
        this.onUrlChanged(event.windowId, event.tabId, event.url, event.time);
        break;
      case 'idle':
        this.onIdle(event.time);
        break;
      case 'active':
        this.onResume(event.time);
        break;
      case 'restoreBurst':
        this.state.suppressedUntil = event.time + this.suppressMs;
        break;
    }
  }

  // Определение «переключения» (4.5): окно в фокусе; была другая глобально активная
  // вкладка; не бездействие; не окно подавления после массового восстановления.
  private onActivated(windowId: number, tabId: number, url: string, time: number): void {
    const keys = this.sitePageKeys(url);
    const prev = this.state.activeTab;
    const suppressed = time < this.state.suppressedUntil;
    if (this.state.focusedWindowId === windowId && prev !== null && !suppressed) {
      if (prev.tabId !== tabId || prev.windowId !== windowId) {
        // Переключение засчитывается сайту (и странице), на который переключились (4.5).
        const agg = this.siteAgg(keys.siteKey);
        agg.switches += 1;
        agg.lastActiveAt = Math.max(agg.lastActiveAt, time);
        const page = agg.pages.get(keys.pageKey);
        if (page) page.switches += 1;
        else agg.pages.set(keys.pageKey, { url: keys.pageKey, switches: 1, activeMs: 0, lastActiveAt: time });
      }
    }
    this.closeInterval(time);
    this.state.activeTab = { windowId, tabId, siteKey: keys.siteKey, pageKey: keys.pageKey };
    this.state.windowFocused = true;
    this.state.focusedWindowId = windowId;
    this.resumeInterval(time);
  }

  private onFocusChanged(windowId: number | null, time: number): void {
    if (windowId === null) {
      // Браузер потерял фокус целиком.
      this.closeInterval(time);
      this.state.windowFocused = false;
      this.state.focusedWindowId = null;
      return;
    }
    this.state.focusedWindowId = windowId;
    this.state.windowFocused = true;
    // Возврат фокуса: интервал возобновляется, если активная вкладка в этом окне.
    if (this.state.activeTab?.windowId === windowId) {
      this.resumeInterval(time);
    } else {
      this.closeInterval(time);
    }
  }

  private onWindowState(windowId: number, state: string, time: number): void {
    if (state === 'minimized' && this.state.activeTab?.windowId === windowId) {
      // Свёрнутое окно не считается активным просмотром (FR-STAT-5).
      this.closeInterval(time);
      this.state.windowFocused = false;
    } else if (state !== 'minimized' && this.state.activeTab?.windowId === windowId && this.state.focusedWindowId === windowId) {
      this.state.windowFocused = true;
      this.resumeInterval(time);
    }
  }

  // Смена адреса внутри вкладки без перезагрузки (в т.ч. pushState) закрывает
  // интервал старой страницы и открывает новой (FR-STAT-6; механика — после П-4).
  private onUrlChanged(windowId: number, tabId: number, url: string, time: number): void {
    const active = this.state.activeTab;
    if (!active || active.windowId !== windowId || active.tabId !== tabId) return;
    const keys = this.sitePageKeys(url);
    this.closeInterval(time);
    this.state.activeTab = { windowId, tabId, siteKey: keys.siteKey, pageKey: keys.pageKey };
    this.resumeInterval(time);
  }

  // Порог бездействия: время между последней активностью и наступлением idle не
  // засчитывается [У] — интервал закрывается на idleThreshold раньше момента события.
  private onIdle(time: number): void {
    this.closeInterval(time - this.idleThresholdSec * 1000);
  }

  private onResume(time: number): void {
    if (this.state.activeTab && this.state.windowFocused) {
      this.resumeInterval(time);
    }
  }

  // ---------- Интервалы и накопление ----------

  private closeInterval(time: number): void {
    const start = this.state.intervalStart;
    this.state.intervalStart = null;
    if (start === null) return;
    const ms = time - start;
    if (ms <= 0) return;
    const active = this.state.activeTab;
    if (!active) return;
    this.addActiveMs(active.siteKey, active.pageKey, ms, time);
  }

  private resumeInterval(time: number): void {
    if (this.state.intervalStart === null) {
      this.state.intervalStart = time;
    }
  }

  private siteAgg(siteKey: string): SiteAgg {
    let agg = this.sites.get(siteKey);
    if (!agg) {
      agg = { switches: 0, activeMs: 0, lastActiveAt: 0, pages: new Map() };
      this.sites.set(siteKey, agg);
    }
    return agg;
  }

  private addActiveMs(siteKey: string, pageKey: string, ms: number, time: number): void {
    const agg = this.siteAgg(siteKey);
    agg.activeMs += ms;
    agg.lastActiveAt = Math.max(agg.lastActiveAt, time);
    let page = agg.pages.get(pageKey);
    if (!page) {
      page = { url: pageKey, switches: 0, activeMs: 0, lastActiveAt: time };
      agg.pages.set(pageKey, page);
    }
    page.activeMs += ms;
    page.lastActiveAt = Math.max(page.lastActiveAt, time);
  }

  private sitePageKeys(url: string): { siteKey: string; pageKey: string } {
    const site = siteKeyForUrl(url);
    if (!site) return { siteKey: SPECIAL, pageKey: 'unknown' };
    const page = pageKeyForUrl(url) ?? url;
    return { siteKey: site.key, pageKey: page };
  }

  // ---------- Снимок (усечение топ-50/50 с агрегатом «прочие») ----------

  snapshot(sitesLimit = 50, pagesLimit = 50): SiteStatSnapshot[] {
    const entries = [...this.sites.entries()];
    // сортировка по очкам (4.6)
    entries.sort((a, b) => scoreOf(b[1].switches, b[1].activeMs) - scoreOf(a[1].switches, a[1].activeMs));
    return entries.slice(0, sitesLimit).map(([siteKey, agg]) => {
      const pages = [...agg.pages.entries()].map(([url, page]) => ({ url, ...page }));
      pages.sort((a, b) => scoreOf(b.switches, b.activeMs) - scoreOf(a.switches, a.activeMs));
      const rest = pages.slice(pagesLimit - 1);
      const otherAgg = rest.reduce(
        (acc, p) => ({ switches: acc.switches + p.switches, activeMs: acc.activeMs + p.activeMs, last: Math.max(acc.last, p.lastActiveAt) }),
        { switches: 0, activeMs: 0, last: 0 },
      );
      const hasOther = otherAgg.switches > 0 || otherAgg.activeMs > 0;
      const kept = hasOther ? pages.slice(0, pagesLimit - 1) : pages.slice(0, pagesLimit);
      return {
        siteKey,
        switches: agg.switches,
        activeMs: agg.activeMs,
        lastActiveAt: agg.lastActiveAt,
        pages: hasOther
          ? [...kept, { url: 'прочие', switches: otherAgg.switches, activeMs: otherAgg.activeMs, lastActiveAt: otherAgg.last }]
          : kept,
      };
    });
  }

  reset(): void {
    this.sites.clear();
  }
}

export interface SiteStatSnapshot {
  siteKey: string;
  switches: number;
  activeMs: number;
  lastActiveAt: number;
  pages: { url: string; switches: number; activeMs: number; lastActiveAt: number }[];
}
