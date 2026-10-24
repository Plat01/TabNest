// Реализация адаптера для Chrome (namespace chrome.*).
import type {
  PlatformAdapter, StoragePort, TabInfo, GroupInfo, WindowInfo,
  CreateTabProps, CreateWindowProps, TabChange,
} from './adapter.ts';
import { notImplemented } from './adapter.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;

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
}

export class ChromeAdapter implements PlatformAdapter {
  readonly name = 'chrome' as const;
  readonly capabilities = { tabGroups: true, containers: false };

  readonly storage: StoragePort = new ChromeStorage();

  getCurrentWindow(): Promise<WindowInfo> { return notImplemented('chrome.getCurrentWindow'); }
  getAllWindows(): Promise<WindowInfo[]> { return notImplemented('chrome.getAllWindows'); }
  getWindow(_windowId: number): Promise<WindowInfo> { return notImplemented('chrome.getWindow'); }
  createWindow(_props: CreateWindowProps): Promise<WindowInfo> { return notImplemented('chrome.createWindow'); }
  closeWindow(_windowId: number): Promise<void> { return notImplemented('chrome.closeWindow'); }
  focusWindow(_windowId: number): Promise<void> { return notImplemented('chrome.focusWindow'); }
  onWindowRemoved(_cb: (windowId: number) => void): void { notImplemented('chrome.onWindowRemoved'); }
  onWindowFocusChanged(_cb: (windowId: number) => void): void { notImplemented('chrome.onWindowFocusChanged'); }

  queryTabs(_query: { windowId?: number }): Promise<TabInfo[]> { return notImplemented('chrome.queryTabs'); }
  createTab(_props: CreateTabProps): Promise<TabInfo> { return notImplemented('chrome.createTab'); }
  updateTab(_tabId: number, _props: { active?: boolean; pinned?: boolean; url?: string }): Promise<void> { return notImplemented('chrome.updateTab'); }
  moveTab(_tabId: number, _props: { index: number; windowId?: number }): Promise<void> { return notImplemented('chrome.moveTab'); }
  removeTabs(_tabIds: number[]): Promise<void> { return notImplemented('chrome.removeTabs'); }
  onTabCreated(_cb: (tab: TabInfo) => void): void { notImplemented('chrome.onTabCreated'); }
  onTabUpdated(_cb: (tabId: number, windowId: number, change: TabChange) => void): void { notImplemented('chrome.onTabUpdated'); }
  onTabRemoved(_cb: (tabId: number, windowId: number, windowClosing: boolean) => void): void { notImplemented('chrome.onTabRemoved'); }
  onTabMoved(_cb: (tabId: number, windowId: number, fromIndex: number, toIndex: number) => void): void { notImplemented('chrome.onTabMoved'); }
  onTabActivated(_cb: (tabId: number, windowId: number) => void): void { notImplemented('chrome.onTabActivated'); }

  queryGroups(_windowId: number): Promise<GroupInfo[]> { return notImplemented('chrome.queryGroups'); }
  createGroup(_windowId: number, _tabIds: number[]): Promise<number> { return notImplemented('chrome.createGroup'); }
  addToGroup(_groupId: number, _tabIds: number[]): Promise<void> { return notImplemented('chrome.addToGroup'); }
  removeGroup(_groupId: number): Promise<void> { return notImplemented('chrome.removeGroup'); }
  updateGroup(_groupId: number, _props: { title?: string | null; color?: string | null; collapsed?: boolean }): Promise<void> { return notImplemented('chrome.updateGroup'); }

  async openSidebar(): Promise<void> {
    const window = await chrome.windows.getLastFocused();
    await chrome.sidePanel.open({ windowId: window.id });
  }

  async setIdleThreshold(seconds: number): Promise<void> {
    await chrome.idle.setDetectionInterval(seconds);
  }
  onIdleStateChanged(_cb: (state: 'active' | 'idle' | 'locked') => void): void { notImplemented('chrome.onIdleStateChanged'); }

  async download(_url: string, _filename: string): Promise<void> { return notImplemented('chrome.download'); }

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
