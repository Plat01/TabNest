// Модель данных TabNest — точно по разделу 5.2 ТЗ, плюс протокол команд UI -> фон.
// Идентичность: sessionId (UUID) постоянен; windowId/tabId/groupId браузера преходящи (5.1).
// groupKey — собственный ключ группы версии, не groupId браузера.

// ---------- Состояния и триггеры ----------

export type SessionState = 'open' | 'closed' | 'closed-unknown';
export type VersionTrigger = 'manual' | 'auto' | 'window-close' | 'browser-exit' | 'restore';

// ---------- Сущности ----------

export interface SessionMeta {
  sessionId: string;          // постоянная идентичность
  name: string;               // уникально в пределах профиля
  createdAt: number;
  updatedAt: number;
  state: SessionState;        // closed-unknown = выход/авария
  currentVersionId: string;
  autoSave: boolean;
  pendingCopyOf: string | null; // sessionId оригинала для неназванной копии
  origin: 'chrome' | 'firefox'; // для суффиксов при импорте
  trashedAt: number | null;
}

// Хранилище связей sys:winmap; пересобирается при запуске (7.2). Ключ — windowId в виде строки.
export interface WindowBindingEntry {
  sessionId: string | null;   // null только у неназванной копии (pendingCopyOf заполнен)
  pendingCopyOf: string | null;
}
export type WindowBinding = Record<string, WindowBindingEntry>;

export interface TabRecord {
  orderIndex: number;
  url: string;
  title: string;
  favIconUrl: string | null;
  pinned: boolean;
  active: boolean;
  groupKey: string | null;
  cookieStoreId: string | null; // только Firefox
  restricted: boolean;          // адрес, который браузер может не открыть
}

export interface GroupRecord {
  groupKey: string;           // локальный ключ версии, не groupId браузера
  title: string | null;
  color: string | null;       // именованный цвет браузера
  collapsed: boolean;
}

export interface Version {
  versionId: string;
  sessionId: string;
  savedAt: number;
  trigger: VersionTrigger;
  activeTabIndex: number;
  tabs: TabRecord[];          // упорядочен по позиции
  groups: GroupRecord[];
}

// Rolling snapshot на диске (5.4)
export interface Draft {
  sessionId: string;
  updatedAt: number;
  tabs: TabRecord[];
  groups: GroupRecord[];
  activeTabIndex: number;
  emptySuspicious: boolean;   // защита FR-SAV-6
}

export interface PageStat {
  url: string;                // нормализованный
  switches: number;
  activeMs: number;
  lastActiveAt: number;
}

export interface SiteStat {
  siteKey: string;            // eTLD+1 или метка служебного адреса
  switches: number;
  activeMs: number;
  lastActiveAt: number;
  pages: PageStat[];          // до 50 [У], далее агрегат 'other'
}

export interface Settings {
  idleThresholdSec: number;
  debounceMs: number;
  flushIntervalMs: number;
  historyMax: number;
  autoBetweenManualMax: number;
  trashTtlDays: number;
  suppressMs: number;
}

export interface SchemaInfo {
  schemaVersion: number;
}

// ---------- Ключи хранилища (5.3): одна логическая запись — один ключ ----------

export const KEY_SCHEMA = 'sys:schema';
export const KEY_SETTINGS = 'sys:settings';
export const KEY_WINMAP = 'sys:winmap';
export const KEY_INDEX = 'idx:sessions';

export function keySessionMeta(sessionId: string): string {
  return `s:${sessionId}`;
}
export function keyVersion(sessionId: string, versionId: string): string {
  return `s:${sessionId}:v:${versionId}`;
}
export function keyDraft(sessionId: string): string {
  return `s:${sessionId}:draft`;
}
export function keyStats(sessionId: string): string {
  return `s:${sessionId}:stats`;
}

// ---------- Протокол команд UI -> фон (шаг 0.5) ----------

export type CommandName =
  | 'list' | 'get' | 'save' | 'restore' | 'focus' | 'copy'
  | 'rename' | 'trash' | 'history' | 'stats' | 'export' | 'import'
  | 'search' | 'set-autosave' | 'window-info' | 'trash-restore' | 'trash-purge'
  | 'suggest-name' | 'restore-version' | 'reset-stats' | 'import-apply' | 'wipe-all';

export interface TabNestRequest {
  id: string;
  command: CommandName;
  payload?: unknown;
}

export interface TabNestResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

// Краткие данные сессии для списков UI (idx:sessions).
export interface SessionSummary {
  sessionId: string;
  name: string;
  state: SessionState;
  updatedAt: number;
  tabCount: number;
  autoSave: boolean;
  pendingCopyOf: string | null;
  trashedAt: number | null;
  // Производное состояние «Есть изменения» (черновик новее последней версии).
  changed?: boolean;
}

// Состояние привязки текущего окна (для popup/панели).
export interface WindowBindingInfo {
  kind: 'unbound' | 'bound' | 'copy';
  sessionId: string | null;
  pendingCopyOf: string | null;
  // Предложение имени для первого сохранения копии (7.4).
  suggestedName?: string;
}
