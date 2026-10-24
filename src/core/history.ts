// История версий (FR-HIS-1..4, 7.5): перечисление версий, ограничение глубины
// (20 версий; не более 5 автоматических подряд между ручными; текущая не удаляется),
// восстановление версии как новой текущей.

import { StorageRepository } from '../core/storage.ts';
import { SessionMeta, Version, VersionTrigger } from '../core/types.ts';

export interface HistoryEntry {
  versionId: string;
  savedAt: number;
  trigger: VersionTrigger;
  tabCount: number;
}

export async function listHistory(repo: StorageRepository, sessionId: string): Promise<HistoryEntry[]> {
  const meta = await repo.getSessionMeta(sessionId);
  if (!meta) throw new Error('tabnest: сессия не найдена');
  const versionIds = await repo.listVersionIds(sessionId);
  const versions: Version[] = [];
  for (const versionId of versionIds) {
    const version = await repo.getVersion(sessionId, versionId);
    if (version) versions.push(version);
  }
  versions.sort((a, b) => b.savedAt - a.savedAt);
  return versions.map((v) => ({
    versionId: v.versionId,
    savedAt: v.savedAt,
    trigger: v.trigger,
    tabCount: v.tabs.length,
  }));
}

export async function getVersionContent(repo: StorageRepository, sessionId: string, versionId: string): Promise<Version> {
  const version = await repo.getVersion(sessionId, versionId);
  if (!version) throw new Error('tabnest: версия не найдена');
  return version;
}

// Удаление старейших версий с учётом лимитов 12.3. Возвращает удалённые versionId.
export async function pruneHistory(
  repo: StorageRepository,
  sessionId: string,
  settings: { historyMax: number; autoBetweenManualMax: number },
): Promise<string[]> {
  const meta = await repo.getSessionMeta(sessionId);
  if (!meta) return [];
  const versionIds = await repo.listVersionIds(sessionId);
  const versions: Version[] = [];
  for (const versionId of versionIds) {
    const version = await repo.getVersion(sessionId, versionId);
    if (version) versions.push(version);
  }
  versions.sort((a, b) => a.savedAt - b.savedAt); // старые первыми

  const deleted: string[] = [];
  let survivors = versions;

  // Лимит «не более 5 автоматических подряд между ручными»: старейшие автоматические
  // в длинной серии удаляются первыми; текущая не удаляется никогда.
  const autoLimit = settings.autoBetweenManualMax;
  const toDelete = new Set<number>();
  let runStart = -1;
  for (let i = 0; i <= survivors.length; i++) {
    const isAuto = i < survivors.length && survivors[i].trigger === 'auto';
    if (isAuto && runStart < 0) runStart = i;
    if (!isAuto && runStart >= 0) {
      const excess = i - runStart - autoLimit;
      for (let j = runStart; j < runStart + excess; j++) {
        if (survivors[j].versionId !== meta.currentVersionId) toDelete.add(j);
      }
      runStart = -1;
    }
  }
  if (toDelete.size > 0) {
    for (const i of toDelete) deleted.push(survivors[i].versionId);
    survivors = survivors.filter((v, i) => !toDelete.has(i));
  }

  // Общий лимит глубины: старейшие удаляются первыми, текущая никогда.
  const excess = survivors.length - settings.historyMax;
  if (excess > 0) {
    const removable = survivors.filter((v) => v.versionId !== meta.currentVersionId);
    const drop = removable.slice(0, Math.min(excess, removable.length));
    const dropIds = new Set(drop.map((v) => v.versionId));
    survivors = survivors.filter((v) => !dropIds.has(v.versionId));
    deleted.push(...drop.map((v) => v.versionId));
  }

  for (const versionId of deleted) {
    await repo.deleteVersion(sessionId, versionId);
  }
  return deleted;
}

// Фиксация новой версии из снапшота (создание, обновление, закрытие окна, восстановление).
export async function appendVersion(
  repo: StorageRepository,
  meta: SessionMeta,
  snapshot: { tabs: Version['tabs']; groups: Version['groups']; activeTabIndex: number },
  trigger: VersionTrigger,
): Promise<Version> {
  const now = Date.now();
  const version: Version = {
    versionId: crypto.randomUUID(),
    sessionId: meta.sessionId,
    savedAt: now,
    trigger,
    activeTabIndex: snapshot.activeTabIndex,
    tabs: snapshot.tabs,
    groups: snapshot.groups,
  };
  meta.currentVersionId = version.versionId;
  meta.updatedAt = now;
  await repo.saveVersion(version);
  await repo.saveSessionMeta(meta);
  return version;
}
