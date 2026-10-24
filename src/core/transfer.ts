// Экспорт и импорт сессий файлом (FR-XCH-1..4, 5.5, 8.2).
// Формат TabNestExport: formatVersion 1, постоянные идентификаторы сессий.
// По умолчанию — текущая версия и статистика, без истории [У].

import { StorageRepository } from './storage.ts';
import { pruneHistory } from './history.ts';
import { SessionMeta, SiteStat, Version } from './types.ts';
import { pageKeyForUrl, SPECIAL_SITE_KEY } from './psl.ts';

export interface ExportSession {
  meta: Omit<SessionMeta, 'state' | 'trashedAt' | 'pendingCopyOf'>;
  currentVersion: Version;
  history: Version[] | null;   // только если выбран флажок [У]
  stats: SiteStat[] | null;    // переносится [У]
}

export interface TabNestExport {
  formatVersion: 1;
  exportedAt: number;
  sourceBrowser: 'chrome' | 'firefox';
  sessions: ExportSession[];
}

export async function buildExport(
  repo: StorageRepository,
  sourceBrowser: 'chrome' | 'firefox',
  sessionIds: string[],
  options: { includeHistory: boolean; includeStats: boolean },
): Promise<TabNestExport> {
  const sessions: ExportSession[] = [];
  for (const sessionId of sessionIds) {
    const meta = await repo.getSessionMeta(sessionId);
    if (!meta || meta.trashedAt !== null) continue;
    const version = await repo.getVersion(sessionId, meta.currentVersionId);
    if (!version) continue;
    let history: Version[] | null = null;
    if (options.includeHistory) {
      const ids = await repo.listVersionIds(sessionId);
      const versions: Version[] = [];
      for (const versionId of ids) {
        const v = await repo.getVersion(sessionId, versionId);
        if (v) versions.push(v);
      }
      history = versions.sort((a, b) => a.savedAt - b.savedAt);
    }
    let stats: SiteStat[] | null = null;
    if (options.includeStats) {
      stats = await repo.getStats(sessionId);
    }
    sessions.push({
      meta: {
        sessionId: meta.sessionId,
        name: meta.name,
        createdAt: meta.createdAt,
        updatedAt: meta.updatedAt,
        autoSave: meta.autoSave,
        origin: meta.origin,
        currentVersionId: meta.currentVersionId,
      },
      currentVersion: version,
      history,
      stats,
    });
  }
  return {
    formatVersion: 1,
    exportedAt: Date.now(),
    sourceBrowser,
    sessions,
  };
}

// ---------- Импорт ----------

export interface ImportPreviewItem {
  sessionId: string;
  name: string;
  tabCount: number;
  // Совпадение по постоянному идентификатору: можно «заменить».
  exists: boolean;
  // Совпадение имени с другой сессией профиля.
  nameConflict: boolean;
  // Предлагаемый суффикс браузера-источника (FR-XCH-3).
  suggestedName: string;
}

export interface ImportDecision {
  sessionId: string;
  action: 'add' | 'replace' | 'skip';
  name?: string; // новое имя при конфликте
}

export function parseExport(text: string): TabNestExport {
  const parsed = JSON.parse(text) as TabNestExport;
  if (!parsed || typeof parsed !== 'object' || parsed.formatVersion !== 1 || !Array.isArray(parsed.sessions)) {
    throw new Error('tabnest: файл не является экспортом TabNest версии 1');
  }
  return parsed;
}

export async function importPreview(repo: StorageRepository, file: TabNestExport): Promise<ImportPreviewItem[]> {
  const index = await repo.getSessionsIndex();
  const items: ImportPreviewItem[] = [];
  for (const session of file.sessions) {
    const exists = index.some((s) => s.sessionId === session.meta.sessionId);
    const nameConflict = index.some((s) => s.name === session.meta.name && s.sessionId !== session.meta.sessionId);
    items.push({
      sessionId: session.meta.sessionId,
      name: session.meta.name,
      tabCount: session.currentVersion.tabs.length,
      exists,
      nameConflict,
      suggestedName: nameConflict
        ? session.meta.name + suffixForSource(file.sourceBrowser)
        : session.meta.name,
    });
  }
  return items;
}

function suffixForSource(source: 'chrome' | 'firefox'): string {
  return source === 'chrome' ? ' (из Chrome)' : ' (из Firefox)';
}

export async function applyImport(
  repo: StorageRepository,
  file: TabNestExport,
  decisions: ImportDecision[],
  options: { closeOpenWindow: (sessionId: string) => Promise<void> },
): Promise<{ added: number; replaced: number; skipped: number }> {
  const index = await repo.getSessionsIndex();
  let added = 0;
  let replaced = 0;
  let skipped = 0;

  for (const decision of decisions) {
    const session = file.sessions.find((s) => s.meta.sessionId === decision.sessionId);
    if (!session || decision.action === 'skip') {
      skipped += 1;
      continue;
    }
    const existingMeta = await repo.getSessionMeta(decision.sessionId);
    if (decision.action === 'replace' && existingMeta) {
      // Заменить: при открытой сессии — решение пользователя уже получено в UI (7.6).
      await options.closeOpenWindow(decision.sessionId);
      // удалить старые версии
      for (const versionId of await repo.listVersionIds(decision.sessionId)) {
        await repo.deleteVersion(decision.sessionId, versionId);
      }
      const now = Date.now();
      const meta: SessionMeta = {
        ...existingMeta,
        name: decision.name ?? session.meta.name,
        autoSave: session.meta.autoSave,
        updatedAt: now,
        currentVersionId: session.currentVersion.versionId,
      };
      await repo.saveVersion(session.currentVersion);
      await repo.saveSessionMeta(meta);
      if (session.history) {
        for (const v of session.history) {
          if (v.versionId !== session.currentVersion.versionId) await repo.saveVersion(v);
        }
        await pruneHistory(repo, meta.sessionId, await repo.getSettings());
      }
      if (session.stats) {
        await repo.saveStats(meta.sessionId, session.stats);
      }
      const pos = index.findIndex((s) => s.sessionId === meta.sessionId);
      const summary = {
        sessionId: meta.sessionId,
        name: meta.name,
        state: meta.state,
        updatedAt: meta.updatedAt,
        tabCount: session.currentVersion.tabs.length,
        autoSave: meta.autoSave,
        pendingCopyOf: meta.pendingCopyOf,
        trashedAt: meta.trashedAt,
      };
      if (pos >= 0) index[pos] = summary; else index.push(summary);
      replaced += 1;
      continue;
    }
    // Добавить как новую: собственные идентификаторы сохраняются; при совпадении
    // имени — имя из решения (суффикс источника или числовой, выбор пользователя).
    const now = Date.now();
    const meta: SessionMeta = {
      sessionId: session.meta.sessionId,
      name: decision.name ?? session.meta.name,
      createdAt: session.meta.createdAt,
      updatedAt: now,
      state: 'closed',
      currentVersionId: session.currentVersion.versionId,
      autoSave: session.meta.autoSave,
      pendingCopyOf: null,
      origin: session.meta.origin,
      trashedAt: null,
    };
    await repo.saveVersion(session.currentVersion);
    if (session.history) {
      for (const v of session.history) {
        if (v.versionId !== session.currentVersion.versionId) await repo.saveVersion(v);
      }
    } else {
      meta.currentVersionId = session.currentVersion.versionId;
    }
    await repo.saveSessionMeta(meta);
    if (session.stats) {
      await repo.saveStats(meta.sessionId, session.stats);
    }
    const summary = {
      sessionId: meta.sessionId,
      name: meta.name,
      state: meta.state,
      updatedAt: meta.updatedAt,
      tabCount: session.currentVersion.tabs.length,
      autoSave: meta.autoSave,
      pendingCopyOf: null,
      trashedAt: null,
    };
    if (!index.some((s) => s.sessionId === meta.sessionId)) index.push(summary);
    added += 1;
  }

  await repo.saveSessionsIndex(index);
  return { added, replaced, skipped };
}

// Экспорт не содержит данных, которых не должно быть в файле: страницы
// статистики нормализованы ключами (pageKeyForUrl), служебные — меткой SPECIAL.
export function normalizeStatsForTransfer(stats: SiteStat[]): SiteStat[] {
  return stats.map((site) => ({
    ...site,
    pages: site.pages.map((p) => ({ ...p, url: pageKeyForUrl(p.url) ?? SPECIAL_SITE_KEY })),
  }));
}
