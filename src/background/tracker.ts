// Трекер окна: снятие снапшота, создание сессии из окна, обновление сессии новой версией.
// FR-SES-1..3, FR-SES-8, FR-SAV-1; нормализация недоступных свойств — в снапшоте.

import { StorageRepository } from '../core/storage.ts';
import { makeGroupRecord, makeTabRecord } from '../core/storage.ts';
import {
  GroupRecord, SessionMeta, SessionSummary, TabRecord, Version, VersionTrigger, WindowBinding,
} from '../core/types.ts';
import type { PlatformAdapter } from '../platform/adapter.ts';

// Адреса, которые браузер может не открыть при восстановлении [Г, уточняется П-3].
export function restrictedForUrl(url: string): boolean {
  if (!url) return true;
  const scheme = url.split(':', 1)[0]?.toLowerCase() ?? '';
  return ['chrome', 'about', 'file', 'moz-extension', 'chrome-extension', 'edge', 'browser', 'view-source', 'data', 'javascript'].includes(scheme);
}

export interface WindowSnapshot {
  tabs: TabRecord[];
  groups: GroupRecord[];
  activeTabIndex: number;
}

export async function snapshotWindow(targetAdapter: PlatformAdapter, windowId: number): Promise<WindowSnapshot> {
  const tabInfos = await targetAdapter.queryTabs({ windowId });
  tabInfos.sort((a, b) => a.index - b.index);
  const groups = targetAdapter.capabilities.tabGroups ? await targetAdapter.queryGroups(windowId) : [];
  const groupKeyById = new Map<number, string>();
  const groupRecords = groups.map((g, i) => {
    groupKeyById.set(g.id, `g${i}`);
    return makeGroupRecord(`g${i}`, { title: g.title, color: g.color, collapsed: g.collapsed });
  });
  const tabs = tabInfos.map((t, i) => makeTabRecord({
    orderIndex: i,
    url: t.url,
    title: t.title,
    favIconUrl: t.favIconUrl,
    pinned: t.pinned,
    active: t.active,
    groupKey: t.groupId !== null ? groupKeyById.get(t.groupId) ?? null : null,
    cookieStoreId: targetAdapter.capabilities.containers ? t.cookieStoreId : null,
    restricted: restrictedForUrl(t.url),
  }));
  const activeIndex = tabs.findIndex((t) => t.active);
  return { tabs, groups: groupRecords, activeTabIndex: activeIndex >= 0 ? activeIndex : 0 };
}

function uuid(): string {
  return crypto.randomUUID();
}

// Уникальность имени в пределах профиля; конфликт — числовой суффикс «(2)», «(3)» (7.4).
export async function ensureUniqueName(repo: StorageRepository, desired: string, excludeSessionId?: string): Promise<string> {
  const index = await repo.getSessionsIndex();
  const taken = new Set(index.filter((s) => s.sessionId !== excludeSessionId).map((s) => s.name));
  if (!taken.has(desired)) return desired;
  for (let n = 2; ; n++) {
    const candidate = `${desired} (${n})`;
    if (!taken.has(candidate)) return candidate;
  }
}

async function updateIndexEntry(repo: StorageRepository, summary: SessionSummary): Promise<void> {
  const index = await repo.getSessionsIndex();
  const pos = index.findIndex((s) => s.sessionId === summary.sessionId);
  if (pos >= 0) index[pos] = summary;
  else index.push(summary);
  await repo.saveSessionsIndex(index);
}

function summaryFromMeta(meta: SessionMeta, tabCount: number): SessionSummary {
  return {
    sessionId: meta.sessionId,
    name: meta.name,
    state: meta.state,
    updatedAt: meta.updatedAt,
    tabCount,
    autoSave: meta.autoSave,
    pendingCopyOf: meta.pendingCopyOf,
    trashedAt: meta.trashedAt,
  };
}

// Обновление записи индекса по метаданным (используется также восстановлением).
export async function refreshIndexEntry(repo: StorageRepository, meta: SessionMeta, tabCount: number): Promise<void> {
  await updateIndexEntry(repo, summaryFromMeta(meta, tabCount));
}

// ---------- Связь окно — сессия (sys:winmap) ----------

export async function bindWindow(repo: StorageRepository, windowId: number, sessionId: string): Promise<void> {
  const winmap = await repo.getWinmap();
  winmap[String(windowId)] = { sessionId, pendingCopyOf: null };
  await repo.saveWinmap(winmap);
}

export async function unbindWindow(repo: StorageRepository, windowId: number): Promise<void> {
  const winmap = await repo.getWinmap();
  delete winmap[String(windowId)];
  await repo.saveWinmap(winmap);
}

export async function findWindowBySession(repo: StorageRepository, sessionId: string): Promise<number | null> {
  const winmap = await repo.getWinmap();
  for (const [windowId, entry] of Object.entries(winmap)) {
    if (entry.sessionId === sessionId) return Number(windowId);
  }
  return null;
}

// ---------- Создание и обновление сессий ----------

export async function createSessionFromWindow(
  targetAdapter: PlatformAdapter,
  repo: StorageRepository,
  windowId: number,
  name: string,
): Promise<SessionMeta> {
  const snapshot = await snapshotWindow(targetAdapter, windowId);
  const now = Date.now();
  const sessionId = uuid();
  const versionId = uuid();
  const uniqueName = await ensureUniqueName(repo, name);
  const meta: SessionMeta = {
    sessionId,
    name: uniqueName,
    createdAt: now,
    updatedAt: now,
    state: 'open',
    currentVersionId: versionId,
    autoSave: true,
    pendingCopyOf: null,
    origin: targetAdapter.name,
    trashedAt: null,
  };
  const version: Version = {
    versionId,
    sessionId,
    savedAt: now,
    trigger: 'manual',
    activeTabIndex: snapshot.activeTabIndex,
    tabs: snapshot.tabs,
    groups: snapshot.groups,
  };
  await repo.saveSessionMeta(meta);
  await repo.saveVersion(version);
  await updateIndexEntry(repo, summaryFromMeta(meta, snapshot.tabs.length));
  await bindWindow(repo, windowId, sessionId);
  return meta;
}

export async function updateSessionFromWindow(
  targetAdapter: PlatformAdapter,
  repo: StorageRepository,
  windowId: number,
  sessionId: string,
  trigger: VersionTrigger = 'manual',
): Promise<SessionMeta> {
  const meta = await repo.getSessionMeta(sessionId);
  if (!meta) throw new Error(`tabnest: сессия ${sessionId} не найдена`);
  const snapshot = await snapshotWindow(targetAdapter, windowId);
  const now = Date.now();
  const versionId = uuid();
  const version: Version = {
    versionId,
    sessionId,
    savedAt: now,
    trigger,
    activeTabIndex: snapshot.activeTabIndex,
    tabs: snapshot.tabs,
    groups: snapshot.groups,
  };
  meta.currentVersionId = versionId;
  meta.updatedAt = now;
  await repo.saveVersion(version);
  await repo.saveSessionMeta(meta);
  await updateIndexEntry(repo, summaryFromMeta(meta, snapshot.tabs.length));
  await bindWindow(repo, windowId, sessionId);
  return meta;
}

export async function getWindowBinding(repo: StorageRepository, windowId: number): Promise<WindowBinding[string] | null> {
  const winmap = await repo.getWinmap();
  return winmap[String(windowId)] ?? null;
}
