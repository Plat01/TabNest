// Реализация адаптера для Chrome (namespace chrome.*).
import type {
  PlatformAdapter, StoragePort, TabInfo, GroupInfo, WindowInfo,
  CreateTabProps, CreateWindowProps, TabChange,
} from './adapter.ts';
import { notImplemented } from './adapter.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;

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
    cookieStoreId: null,
  };
}

function toGroupInfo(g: any): GroupInfo {
  return { id: g.id, windowId: g.windowId, title: g.title ?? null, color: g.color ?? null, collapsed: !!g.collapsed };
}

class ChromeStorage implements StoragePort {
  async localGet(keys: string[] | null): Promise<Record<string, unknown>> {
    return chrome.storage.local.get(keys);
  }
  async localSet(items: Record<string, unknown>): Promise<void> {
    await chrome.storage.local.set(items);
  }
  async localRemove(keys: string[]): Promise<void> {
    await chrome.storage.local.remove(keys);
  }
  async sessionGet(keys: string[] | null): Promise<Record<string, unknown>> {
    return chrome.storage.session.get(keys);
  }
  async sessionSet(items: Record<string, unknown>): Promise<void> {
    await chrome.storage.session.set(items);
  }
  async sessionRemove(keys: string[]): Promise<void> {
    await chrome.storage.session.remove(keys);
  }
}

export class ChromeAdapter implements PlatformAdapter {
  readonly name = 'chrome' as const;
  readonly capabilities = { tabGroups: true, containers: false };

  readonly storage: StoragePort = new ChromeStorage();

  async getCurrentWindow(): Promise<WindowInfo> {
    return toWindowInfo(await chrome.windows.getCurrent());
  }
  async getAllWindows(): Promise<WindowInfo[]> {
    return (await chrome.windows.getAll()).map(toWindowInfo);
  }
  async getWindow(windowId: number): Promise<WindowInfo> {
    return toWindowInfo(await chrome.windows.get(windowId));
  }
  async createWindow(props: CreateWindowProps): Promise<WindowInfo> {
    const created = await chrome.windows.create({ url: props.url, focused: props.focused });
    return toWindowInfo(created);
  }
  async closeWindow(windowId: number): Promise<void> {
    await chrome.windows.remove(windowId);
  }
  async focusWindow(windowId: number): Promise<void> {
    const w = await chrome.windows.get(windowId);
    if (w.state === 'minimized') await chrome.windows.update(windowId, { state: 'normal' });
    await chrome.windows.update(windowId, { focused: true });
  }
  onWindowRemoved(cb: (windowId: number) => void): void {
    chrome.windows.onRemoved.addListener(cb);
  }
  onWindowFocusChanged(cb: (windowId: number) => void): void {
    chrome.windows.onFocusChanged.addListener(cb);
  }

  async queryTabs(query: { windowId?: number; active?: boolean; lastFocusedWindow?: boolean }): Promise<TabInfo[]> {
    const list = await chrome.tabs.query(query);
    return list.map(toTabInfo);
  }
  async createTab(props: CreateTabProps): Promise<TabInfo> {
    const created = await chrome.tabs.create({
      windowId: props.windowId,
      url: props.url,
      index: props.index,
      active: props.active ?? false,
    });
    return toTabInfo(created);
  }
  async updateTab(tabId: number, props: { active?: boolean; pinned?: boolean; url?: string }): Promise<void> {
    await chrome.tabs.update(tabId, props);
  }
  async moveTab(tabId: number, props: { index: number; windowId?: number }): Promise<void> {
    await chrome.tabs.move(tabId, { index: props.index, windowId: props.windowId });
  }
  async removeTabs(tabIds: number[]): Promise<void> {
    await chrome.tabs.remove(tabIds);
  }
  onTabCreated(cb: (tab: TabInfo) => void): void {
    chrome.tabs.onCreated.addListener((t: any) => cb(toTabInfo(t)));
  }
  onTabUpdated(cb: (tabId: number, windowId: number, change: TabChange) => void): void {
    chrome.tabs.onUpdated.addListener((tabId: number, changeInfo: any, tab: any) => {
      const change: TabChange = {};
      for (const key of ['url', 'title', 'favIconUrl', 'pinned', 'status'] as const) {
        if (key in changeInfo) change[key] = changeInfo[key];
      }
      cb(tabId, tab?.windowId, change);
    });
  }
  onTabRemoved(cb: (tabId: number, windowId: number, windowClosing: boolean) => void): void {
    chrome.tabs.onRemoved.addListener((tabId: number, info: any) => cb(tabId, info.windowId, !!info.isWindowClosing));
  }
  onTabMoved(cb: (tabId: number, windowId: number, fromIndex: number, toIndex: number) => void): void {
    chrome.tabs.onMoved.addListener((tabId: number, info: any) => cb(tabId, info.windowId, info.fromIndex, info.toIndex));
  }
  onTabActivated(cb: (tabId: number, windowId: number) => void): void {
    chrome.tabs.onActivated.addListener((info: any) => cb(info.tabId, info.windowId));
  }

  async queryGroups(windowId: number): Promise<GroupInfo[]> {
    // Разрешение tabGroups добавляется на шаге П-3; до этого — деградация без групп.
    if (!chrome.tabGroups) return [];
    return (await chrome.tabGroups.query({ windowId })).map(toGroupInfo);
  }
  async createGroup(windowId: number, tabIds: number[]): Promise<number> {
    if (!chrome.tabs.group) return notImplemented('chrome.createGroup: нет разрешения tabGroups');
    return chrome.tabs.group({ createProperties: { windowId, tabIds } });
  }
  async addToGroup(groupId: number, tabIds: number[]): Promise<void> {
    if (!chrome.tabs.group) return notImplemented('chrome.addToGroup: нет разрешения tabGroups');
    await chrome.tabs.group({ groupId, tabIds });
  }
  async removeGroup(groupId: number): Promise<void> {
    const tabs = await chrome.tabs.query({ groupId });
    const ids = tabs.map((t: any) => t.id).filter((id: any) => typeof id === 'number');
    if (ids.length > 0) await chrome.tabs.ungroup(ids);
  }
  async updateGroup(groupId: number, props: { title?: string | null; color?: string | null; collapsed?: boolean }): Promise<void> {
    if (!chrome.tabGroups) return notImplemented('chrome.updateGroup: нет разрешения tabGroups');
    await chrome.tabGroups.update(groupId, props);
  }

  async openSidebar(): Promise<void> {
    const window = await chrome.windows.getLastFocused();
    await chrome.sidePanel.open({ windowId: window.id });
  }

  async setIdleThreshold(seconds: number): Promise<void> {
    await chrome.idle.setDetectionInterval(seconds);
  }
  onIdleStateChanged(cb: (state: 'active' | 'idle' | 'locked') => void): void {
    chrome.idle.onStateChanged.addListener(cb);
  }

  async download(url: string, filename: string): Promise<void> {
    await chrome.downloads.download({ url, filename, conflictAction: 'uniquify' });
  }

  getURL(path: string): string {
    return chrome.runtime.getURL(path);
  }

  async sendMessage(message: unknown): Promise<unknown> {
    return chrome.runtime.sendMessage(message);
  }

  onMessage(cb: (message: unknown) => Promise<unknown> | unknown): void {
    chrome.runtime.onMessage.addListener((msg: unknown, _sender: unknown, sendResponse: (r: unknown) => void) => {
      Promise.resolve(cb(msg)).then(sendResponse);
      return true;
    });
  }
}
