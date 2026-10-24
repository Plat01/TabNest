// Реализация адаптера для Firefox (namespace browser.*).
import type {
  PlatformAdapter, StoragePort, TabInfo, GroupInfo, WindowInfo,
  CreateTabProps, CreateWindowProps, TabChange,
} from './adapter.ts';
import { notImplemented } from './adapter.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const browser: any;

function toWindowInfo(w: any): WindowInfo {
  return { id: w.id, focused: !!w.focused, state: w.state, incognito: !!w.incognito };
}

function toTabInfo(t: any): TabInfo {
  return {
    id: typeof t.id === 'number' ? t.id : null,
    windowId: t.windowId,
    index: t.index,
    url: t.url ?? t.pendingUrl ?? '',
    title: t.title ?? '',
    favIconUrl: t.favIconUrl ?? null,
    pinned: !!t.pinned,
    active: !!t.active,
    incognito: !!t.incognito,
    groupId: typeof t.groupId === 'number' && t.groupId !== -1 ? t.groupId : null,
    cookieStoreId: typeof t.cookieStoreId === 'string' ? t.cookieStoreId : null,
  };
}

function toGroupInfo(g: any): GroupInfo {
  return { id: g.id, windowId: g.windowId, title: g.title ?? null, color: g.color ?? null, collapsed: !!g.collapsed };
}

class FirefoxStorage implements StoragePort {
  async localGet(keys: string[] | null): Promise<Record<string, unknown>> {
    return browser.storage.local.get(keys);
  }
  async localSet(items: Record<string, unknown>): Promise<void> {
    await browser.storage.local.set(items);
  }
  async localRemove(keys: string[]): Promise<void> {
    await browser.storage.local.remove(keys);
  }
  async sessionGet(keys: string[] | null): Promise<Record<string, unknown>> {
    return browser.storage.session.get(keys);
  }
  async sessionSet(items: Record<string, unknown>): Promise<void> {
    await browser.storage.session.set(items);
  }
  async sessionRemove(keys: string[]): Promise<void> {
    await browser.storage.session.remove(keys);
  }
}

export class FirefoxAdapter implements PlatformAdapter {
  readonly name = 'firefox' as const;
  readonly capabilities = { tabGroups: true, containers: true };

  readonly storage: StoragePort = new FirefoxStorage();

  async getCurrentWindow(): Promise<WindowInfo> {
    return toWindowInfo(await browser.windows.getCurrent());
  }
  async getAllWindows(): Promise<WindowInfo[]> {
    return (await browser.windows.getAll()).map(toWindowInfo);
  }
  async getWindow(windowId: number): Promise<WindowInfo> {
    return toWindowInfo(await browser.windows.get(windowId));
  }
  async createWindow(props: CreateWindowProps): Promise<WindowInfo> {
    const created = await browser.windows.create({ url: props.url, focused: props.focused });
    return toWindowInfo(created);
  }
  async closeWindow(windowId: number): Promise<void> {
    await browser.windows.remove(windowId);
  }
  async focusWindow(windowId: number): Promise<void> {
    const w = await browser.windows.get(windowId);
    if (w.state === 'minimized') await browser.windows.update(windowId, { state: 'normal' });
    await browser.windows.update(windowId, { focused: true });
  }
  onWindowRemoved(cb: (windowId: number) => void): void {
    browser.windows.onRemoved.addListener(cb);
  }
  onWindowFocusChanged(cb: (windowId: number) => void): void {
    browser.windows.onFocusChanged.addListener(cb);
  }

  async queryTabs(query: { windowId?: number; active?: boolean; lastFocusedWindow?: boolean }): Promise<TabInfo[]> {
    const list = await browser.tabs.query(query);
    return list.map(toTabInfo);
  }
  async createTab(props: CreateTabProps): Promise<TabInfo> {
    const created = await browser.tabs.create({
      windowId: props.windowId,
      url: props.url,
      index: props.index,
      active: props.active ?? false,
      ...(props.cookieStoreId !== undefined && props.cookieStoreId !== null ? { cookieStoreId: props.cookieStoreId } : {}),
    });
    return toTabInfo(created);
  }
  async updateTab(tabId: number, props: { active?: boolean; pinned?: boolean; url?: string }): Promise<void> {
    await browser.tabs.update(tabId, props);
  }
  async moveTab(tabId: number, props: { index: number; windowId?: number }): Promise<void> {
    await browser.tabs.move(tabId, { index: props.index, windowId: props.windowId });
  }
  async removeTabs(tabIds: number[]): Promise<void> {
    await browser.tabs.remove(tabIds);
  }
  onTabCreated(cb: (tab: TabInfo) => void): void {
    browser.tabs.onCreated.addListener((t: any) => cb(toTabInfo(t)));
  }
  onTabUpdated(cb: (tabId: number, windowId: number, change: TabChange) => void): void {
    browser.tabs.onUpdated.addListener((tabId: number, changeInfo: any, tab: any) => {
      const change: TabChange = {};
      for (const key of ['url', 'title', 'favIconUrl', 'pinned', 'status'] as const) {
        if (key in changeInfo) change[key] = changeInfo[key];
      }
      cb(tabId, tab?.windowId, change);
    });
  }
  onTabRemoved(cb: (tabId: number, windowId: number, windowClosing: boolean) => void): void {
    browser.tabs.onRemoved.addListener((tabId: number, info: any) => cb(tabId, info.windowId, !!info.isWindowClosing));
  }
  onTabMoved(cb: (tabId: number, windowId: number, fromIndex: number, toIndex: number) => void): void {
    browser.tabs.onMoved.addListener((tabId: number, info: any) => cb(tabId, info.windowId, info.fromIndex, info.toIndex));
  }
  onTabActivated(cb: (tabId: number, windowId: number) => void): void {
    browser.tabs.onActivated.addListener((info: any) => cb(info.tabId, info.windowId));
  }

  async queryGroups(windowId: number): Promise<GroupInfo[]> {
    // Разрешение tabGroups добавляется на шаге П-3; до этого — деградация без групп.
    if (!browser.tabGroups) return [];
    return (await browser.tabGroups.query({ windowId })).map(toGroupInfo);
  }
  async createGroup(windowId: number, tabIds: number[]): Promise<number> {
    if (!browser.tabs.group) return notImplemented('firefox.createGroup: нет разрешения tabGroups');
    return browser.tabs.group({ createProperties: { windowId, tabIds } });
  }
  async addToGroup(groupId: number, tabIds: number[]): Promise<void> {
    if (!browser.tabs.group) return notImplemented('firefox.addToGroup: нет разрешения tabGroups');
    await browser.tabs.group({ groupId, tabIds });
  }
  async removeGroup(groupId: number): Promise<void> {
    const tabs = await browser.tabs.query({ groupId });
    const ids = tabs.map((t: any) => t.id).filter((id: any) => typeof id === 'number');
    if (ids.length > 0) await browser.tabs.ungroup(ids);
  }
  async updateGroup(groupId: number, props: { title?: string | null; color?: string | null; collapsed?: boolean }): Promise<void> {
    if (!browser.tabGroups) return notImplemented('firefox.updateGroup: нет разрешения tabGroups');
    await browser.tabGroups.update(groupId, props);
  }

  async openSidebar(): Promise<void> {
    await browser.sidebarAction.open();
  }

  async setIdleThreshold(seconds: number): Promise<void> {
    await browser.idle.setDetectionInterval(seconds);
  }
  onIdleStateChanged(cb: (state: 'active' | 'idle' | 'locked') => void): void {
    browser.idle.onStateChanged.addListener(cb);
  }

  async download(url: string, filename: string): Promise<void> {
    await browser.downloads.download({ url, filename, conflictAction: 'uniquify' });
  }

  getURL(path: string): string {
    return browser.runtime.getURL(path);
  }

  async sendMessage(message: unknown): Promise<unknown> {
    return browser.runtime.sendMessage(message);
  }

  onMessage(cb: (message: unknown) => Promise<unknown> | unknown): void {
    browser.runtime.onMessage.addListener((msg: unknown) => cb(msg));
  }
}
