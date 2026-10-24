// Единый интерфейс платформы TabNest: вкладки, окна, группы, панель, бездействие, загрузки, хранилище.
// Ядро (src/core) не знает о browser.* API и общается только через этот интерфейс.
import { ChromeAdapter } from './chrome.ts';
import { FirefoxAdapter } from './firefox.ts';

export interface Capabilities {
  tabGroups: boolean;
  containers: boolean;
}

export interface TabInfo {
  id: number | null;
  windowId: number;
  index: number;
  url: string;
  title: string;
  favIconUrl: string | null;
  pinned: boolean;
  active: boolean;
  incognito: boolean;
  groupId: number | null;
  cookieStoreId: string | null;
}

export interface GroupInfo {
  id: number;
  windowId: number;
  title: string | null;
  color: string | null;
  collapsed: boolean;
}

export interface WindowInfo {
  id: number;
  focused: boolean;
  state: 'normal' | 'minimized' | 'maximized' | 'fullscreen' | 'docked';
  incognito: boolean;
}

export interface CreateTabProps {
  url: string;
  active?: boolean;
  index?: number;
  windowId?: number;
  cookieStoreId?: string | null;
}

export interface CreateWindowProps {
  url?: string;
  focused?: boolean;
}

export interface TabChange {
  url?: string;
  title?: string;
  favIconUrl?: string | null;
  pinned?: boolean;
  status?: string;
}

export interface StoragePort {
  localGet(keys: string[] | null): Promise<Record<string, unknown>>;
  localSet(items: Record<string, unknown>): Promise<void>;
  localRemove(keys: string[]): Promise<void>;
  sessionGet(keys: string[] | null): Promise<Record<string, unknown>>;
  sessionSet(items: Record<string, unknown>): Promise<void>;
  sessionRemove(keys: string[]): Promise<void>;
}

export interface PlatformAdapter {
  readonly name: 'chrome' | 'firefox';
  readonly capabilities: Capabilities;

  readonly storage: StoragePort;

  // Окна
  getCurrentWindow(): Promise<WindowInfo>;
  getAllWindows(): Promise<WindowInfo[]>;
  getWindow(windowId: number): Promise<WindowInfo>;
  createWindow(props: CreateWindowProps): Promise<WindowInfo>;
  closeWindow(windowId: number): Promise<void>;
  focusWindow(windowId: number): Promise<void>;
  onWindowRemoved(cb: (windowId: number) => void): void;
  onWindowFocusChanged(cb: (windowId: number) => void): void;

  // Вкладки
  queryTabs(query: { windowId?: number; active?: boolean; lastFocusedWindow?: boolean }): Promise<TabInfo[]>;
  createTab(props: CreateTabProps): Promise<TabInfo>;
  updateTab(tabId: number, props: { active?: boolean; pinned?: boolean; url?: string }): Promise<void>;
  moveTab(tabId: number, props: { index: number; windowId?: number }): Promise<void>;
  removeTabs(tabIds: number[]): Promise<void>;
  onTabCreated(cb: (tab: TabInfo) => void): void;
  onTabUpdated(cb: (tabId: number, windowId: number, change: TabChange) => void): void;
  onTabRemoved(cb: (tabId: number, windowId: number, windowClosing: boolean) => void): void;
  onTabMoved(cb: (tabId: number, windowId: number, fromIndex: number, toIndex: number) => void): void;
  onTabActivated(cb: (tabId: number, windowId: number) => void): void;

  // Группы вкладок (вызывать только при capabilities.tabGroups)
  queryGroups(windowId: number): Promise<GroupInfo[]>;
  createGroup(windowId: number, tabIds: number[]): Promise<number>;
  addToGroup(groupId: number, tabIds: number[]): Promise<void>;
  removeGroup(groupId: number): Promise<void>;
  updateGroup(groupId: number, props: { title?: string | null; color?: string | null; collapsed?: boolean }): Promise<void>;

  // Боковая панель
  openSidebar(): Promise<void>;

  // Бездействие пользователя
  setIdleThreshold(seconds: number): Promise<void>;
  onIdleStateChanged(cb: (state: 'active' | 'idle' | 'locked') => void): void;

  // Загрузки (экспорт файла)
  download(url: string, filename: string): Promise<void>;

  // Адрес ресурса внутри расширения (для страниц-заглушек)
  getURL(path: string): string;

  // Сообщения (UI -> фон)
  sendMessage(message: unknown): Promise<unknown>;
  onMessage(cb: (message: unknown) => Promise<unknown> | unknown): void;
}

export function notImplemented(what: string): never {
  throw new Error(`not implemented: ${what}`);
}

// Выбор реализации по глобальному пространству имён: в Firefox доступен browser.*,
// в Chrome — только chrome.*. Firefox также определяет chrome.*, поэтому проверяется первым.
export function getAdapter(): PlatformAdapter {
  const g = globalThis as Record<string, unknown>;
  const browserNs = g.browser as { runtime?: { id?: unknown } } | undefined;
  const chromeNs = g.chrome as { runtime?: { id?: unknown } } | undefined;
  if (browserNs?.runtime?.id) return new FirefoxAdapter();
  if (chromeNs?.runtime?.id) return new ChromeAdapter();
  throw new Error('TabNest: окружение расширения не обнаружено');
}
