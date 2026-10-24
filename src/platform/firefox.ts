// Реализация адаптера для Firefox (namespace browser.*).
import type {
  PlatformAdapter, StoragePort, TabInfo, GroupInfo, WindowInfo,
  CreateTabProps, CreateWindowProps, TabChange,
} from './adapter.ts';
import { notImplemented } from './adapter.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const browser: any;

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
}

export class FirefoxAdapter implements PlatformAdapter {
  readonly name = 'firefox' as const;
  readonly capabilities = { tabGroups: true, containers: true };

  readonly storage: StoragePort = new FirefoxStorage();

  getCurrentWindow(): Promise<WindowInfo> { return notImplemented('firefox.getCurrentWindow'); }
  getAllWindows(): Promise<WindowInfo[]> { return notImplemented('firefox.getAllWindows'); }
  getWindow(_windowId: number): Promise<WindowInfo> { return notImplemented('firefox.getWindow'); }
  createWindow(_props: CreateWindowProps): Promise<WindowInfo> { return notImplemented('firefox.createWindow'); }
  closeWindow(_windowId: number): Promise<void> { return notImplemented('firefox.closeWindow'); }
  focusWindow(_windowId: number): Promise<void> { return notImplemented('firefox.focusWindow'); }
  onWindowRemoved(_cb: (windowId: number) => void): void { notImplemented('firefox.onWindowRemoved'); }
  onWindowFocusChanged(_cb: (windowId: number) => void): void { notImplemented('firefox.onWindowFocusChanged'); }

  queryTabs(_query: { windowId?: number }): Promise<TabInfo[]> { return notImplemented('firefox.queryTabs'); }
  createTab(_props: CreateTabProps): Promise<TabInfo> { return notImplemented('firefox.createTab'); }
  updateTab(_tabId: number, _props: { active?: boolean; pinned?: boolean; url?: string }): Promise<void> { return notImplemented('firefox.updateTab'); }
  moveTab(_tabId: number, _props: { index: number; windowId?: number }): Promise<void> { return notImplemented('firefox.moveTab'); }
  removeTabs(_tabIds: number[]): Promise<void> { return notImplemented('firefox.removeTabs'); }
  onTabCreated(_cb: (tab: TabInfo) => void): void { notImplemented('firefox.onTabCreated'); }
  onTabUpdated(_cb: (tabId: number, windowId: number, change: TabChange) => void): void { notImplemented('firefox.onTabUpdated'); }
  onTabRemoved(_cb: (tabId: number, windowId: number, windowClosing: boolean) => void): void { notImplemented('firefox.onTabRemoved'); }
  onTabMoved(_cb: (tabId: number, windowId: number, fromIndex: number, toIndex: number) => void): void { notImplemented('firefox.onTabMoved'); }
  onTabActivated(_cb: (tabId: number, windowId: number) => void): void { notImplemented('firefox.onTabActivated'); }

  queryGroups(_windowId: number): Promise<GroupInfo[]> { return notImplemented('firefox.queryGroups'); }
  createGroup(_windowId: number, _tabIds: number[]): Promise<number> { return notImplemented('firefox.createGroup'); }
  addToGroup(_groupId: number, _tabIds: number[]): Promise<void> { return notImplemented('firefox.addToGroup'); }
  removeGroup(_groupId: number): Promise<void> { return notImplemented('firefox.removeGroup'); }
  updateGroup(_groupId: number, _props: { title?: string | null; color?: string | null; collapsed?: boolean }): Promise<void> { return notImplemented('firefox.updateGroup'); }

  async openSidebar(): Promise<void> {
    await browser.sidebarAction.open();
  }

  async setIdleThreshold(seconds: number): Promise<void> {
    await browser.idle.setDetectionInterval(seconds);
  }
  onIdleStateChanged(_cb: (state: 'active' | 'idle' | 'locked') => void): void { notImplemented('firefox.onIdleStateChanged'); }

  async download(_url: string, _filename: string): Promise<void> { return notImplemented('firefox.download'); }

  async sendMessage(message: unknown): Promise<unknown> {
    return browser.runtime.sendMessage(message);
  }

  onMessage(cb: (message: unknown) => Promise<unknown> | unknown): void {
    browser.runtime.onMessage.addListener((msg: unknown) => cb(msg));
  }
}
