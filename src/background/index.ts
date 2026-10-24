// Точка входа фонового процесса TabNest (service worker Chrome / event page Firefox).
// Правило жизни фона (6.2): процесс считается уничтожаемым; состояние — только в хранилище.
// Единая точка истины: UI не пишет в хранилище, только шлёт команды сюда.

import { getAdapter } from '../platform/adapter.ts';
import { StorageRepository } from '../core/storage.ts';
import { setPslText } from '../core/psl.ts';
import PSL_TEXT from '../../data/psl.dat';
import { createDispatcher, type CommandRegistry } from './messaging.ts';
import {
  bindWindow, createSessionFromWindow, findWindowBySession, getWindowBinding, updateSessionFromWindow, ensureUniqueName,
} from './tracker.ts';
import { restoreSession } from './restore.ts';
import { copySuggestedName, restoreSessionCopy, saveCopyAsSession, windowBindingInfo } from './copies.ts';
import { cleanupTrash, purgeSession, restoreFromTrash, trashSession } from './trash.ts';
import { SessionSummary } from '../core/types.ts';
import { AutosaveEngine } from './autosave.ts';
import { reconcileOnStartup } from './reconcile.ts';
import { appendVersion, getVersionContent, listHistory, pruneHistory } from '../core/history.ts';
import { buildWindowFromVersion } from './restore.ts';
import { StatsCollector } from './stats-collector.ts';
import {
  applyImport, buildExport, importPreview, parseExport,
  type ImportDecision, type ImportPreviewItem,
} from '../core/transfer.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;
declare const browser: any;

setPslText(PSL_TEXT);

const adapter = getAdapter();

// Ядро работает с портом get/set/remove; адаптер даёт localGet/localSet/localRemove.
const kvStorage = {
  get: (keys: string[] | null) => adapter.storage.localGet(keys),
  set: (items: Record<string, unknown>) => adapter.storage.localSet(items),
  remove: (keys: string[]) => adapter.storage.localRemove(keys),
};
const repo = new StorageRepository(kvStorage);

function runtimeNs(): any {
  const g = globalThis as Record<string, any>;
  return g.browser ?? g.chrome;
}

// Миграция схемы идемпотентна и дешева; выполняется при каждом пробуждении фона.
void repo.migrateIfNeeded().catch((err: unknown) => {
  console.error('TabNest: миграция схемы не выполнена', err);
});

// Автоочистка корзины при старте фона (FR-PRI-2).
void repo.getSettings().then((settings) => cleanupTrash(repo, settings.trashTtlDays)).catch((err: unknown) => {
  console.error('TabNest: автоочистка корзины не выполнена', err);
});

const autosave = new AutosaveEngine(adapter, repo);
void autosave.start().catch((err: unknown) => {
  console.error('TabNest: автосохранение не запущено', err);
});

const stats = new StatsCollector(adapter, repo);
void stats.start().catch((err: unknown) => {
  console.error('TabNest: сбор статистики не запущен', err);
});

// Сверка при запуске браузера (FR-SAV-7): окнам дают появиться — onStartup может
// сработать раньше создания окон; задержка 3 с — практический компромисс [Г, проверить].
runtimeNs().runtime.onStartup.addListener(() => {
  setTimeout(() => {
    void reconcileOnStartup(adapter, repo).catch((err: unknown) => {
      console.error('TabNest: сверка при запуске не выполнена', err);
    });
  }, 3000);
});

runtimeNs().runtime.onInstalled.addListener((details: { reason?: string }) => {
  void repo.migrateIfNeeded().catch((err: unknown) => {
    console.error('TabNest: миграция схемы не выполнена', err);
  });
  // Обновление расширения: окна не пересоздаются, связи проверяются той же сверкой (7.3).
  if (details.reason === 'update') {
    setTimeout(() => {
      void reconcileOnStartup(adapter, repo).catch((err: unknown) => {
        console.error('TabNest: сверка после обновления не выполнена', err);
      });
    }, 3000);
  }
});

// Рассылка UI о изменении списка сессий (панель обновляется без перезагрузки).
function broadcastIndexChanged(): void {
  adapter.sendMessage({ broadcast: 'index-changed' }).catch(() => undefined);
}

// Сводки сессий с производным статусом «Есть изменения» (черновик новее последней версии).
async function computeSummaries(): Promise<SessionSummary[]> {
  const index = await repo.getSessionsIndex();
  const winmap = await repo.getWinmap();
  const boundSessionIds = new Set(
    Object.values(winmap)
      .filter((entry) => entry.sessionId !== null)
      .map((entry) => entry.sessionId as string),
  );
  const summaries: SessionSummary[] = [];
  for (const summary of index) {
    let changed = false;
    if (boundSessionIds.has(summary.sessionId)) {
      const draft = await repo.getDraft(summary.sessionId);
      changed = draft !== null && draft.updatedAt > summary.updatedAt;
    }
    summaries.push({ ...summary, changed });
  }
  return summaries;
}

// ---------- Команды UI -> фон ----------

interface SavePayload { windowId?: number; sessionId?: string; name?: string }
interface SessionIdPayload { sessionId?: string }
interface RenamePayload { sessionId?: string; name?: string }
interface AutosavePayload { sessionId?: string; autoSave?: boolean }
interface SearchPayload { query?: string }

function requireSessionId(payload: unknown): string {
  const { sessionId } = (payload ?? {}) as SessionIdPayload;
  if (!sessionId) throw new Error('session-required');
  return sessionId;
}

const registry: CommandRegistry = {
  list: () => computeSummaries(),

  // Детали сессии: метаданные, текущая версия и черновик (для панели).
  get: async (payload) => {
    const sessionId = requireSessionId(payload);
    const meta = await repo.getSessionMeta(sessionId);
    if (!meta) throw new Error('tabnest: сессия не найдена');
    const version = await repo.getVersion(sessionId, meta.currentVersionId);
    const draft = await repo.getDraft(sessionId);
    return { meta, version, draft };
  },

  // С-П2 / С-Б2 / С-Б4: сохранить текущее (или указанное) окно.
  // Связанное окно — новая версия (FR-SAV-1); несвязанное — новая сессия (нужно имя);
  // копия без sessionId — первое сохранение, нужно имя (предложение в ошибке).
  save: async (payload) => {
    const { windowId, sessionId, name } = (payload ?? {}) as SavePayload;
    const resolved = windowId ?? (await adapter.getCurrentWindow()).id;
    const binding = await getWindowBinding(repo, resolved);
    if (binding?.sessionId) {
      const meta = await updateSessionFromWindow(adapter, repo, resolved, binding.sessionId, 'manual');
      broadcastIndexChanged();
      return { sessionId: meta.sessionId };
    }
    if (binding?.pendingCopyOf) {
      if (!name || name.trim().length === 0) {
        const info = await windowBindingInfo(adapter, repo, resolved);
        throw new Error(`copy-name-required:${info.suggestedName ?? ''}`);
      }
      const meta = await saveCopyAsSession(adapter, repo, resolved, binding.pendingCopyOf, name);
      broadcastIndexChanged();
      return { sessionId: meta.sessionId };
    }
    if (sessionId) {
      // «Обновить сессию» из панели по конкретной сессии (С-Б2).
      const window = await findWindowBySession(repo, sessionId);
      if (window === null) throw new Error('no-window');
      const meta = await updateSessionFromWindow(adapter, repo, window, sessionId, 'manual');
      broadcastIndexChanged();
      return { sessionId: meta.sessionId };
    }
    if (!name || name.trim().length === 0) {
      throw new Error('name-required');
    }
    const meta = await createSessionFromWindow(adapter, repo, resolved, name.trim());
    broadcastIndexChanged();
    return { sessionId: meta.sessionId };
  },

  // С-Б1: восстановить закрытую сессию в новом окне.
  restore: async (payload) => {
    const sessionId = requireSessionId(payload);
    const windowId = await restoreSession(adapter, repo, sessionId);
    stats.noteRestoreBurst(sessionId);
    broadcastIndexChanged();
    return { windowId };
  },

  // С-П1: переключиться на открытое окно (фокус, распаковка из свёрнутого).
  focus: async (payload) => {
    const sessionId = requireSessionId(payload);
    const windowId = await findWindowBySession(repo, sessionId);
    if (windowId === null) throw new Error('no-window');
    await adapter.focusWindow(windowId);
    return {};
  },

  // С-П3 / С-Б4: открыть копию в новом окне (без связи с оригиналом).
  copy: async (payload) => {
    const sessionId = requireSessionId(payload);
    const windowId = await restoreSessionCopy(adapter, repo, sessionId);
    stats.noteRestoreBurst(sessionId);
    broadcastIndexChanged();
    return { windowId };
  },

  // FR-STAT-1..3: статистика сессии (сохранённый снимок).
  stats: async (payload) => {
    const sessionId = requireSessionId(payload);
    return stats.readStats(sessionId);
  },

  // FR-STAT-9: сброс статистики с подтверждением в UI.
  'reset-stats': async (payload) => {
    const sessionId = requireSessionId(payload);
    await stats.resetStats(sessionId);
    broadcastIndexChanged();
    return {};
  },

  // FR-SES-9: переименование с контролем уникальности; конфликт — предложение варианта.
  rename: async (payload) => {
    const { sessionId, name } = (payload ?? {}) as RenamePayload;
    if (!sessionId) throw new Error('session-required');
    if (!name || name.trim().length === 0) throw new Error('name-required');
    const meta = await repo.getSessionMeta(sessionId);
    if (!meta) throw new Error('tabnest: сессия не найдена');
    const unique = await ensureUniqueName(repo, name.trim(), sessionId);
    meta.name = unique;
    meta.updatedAt = Date.now();
    await repo.saveSessionMeta(meta);
    const version = await repo.getVersion(sessionId, meta.currentVersionId);
    const index = await repo.getSessionsIndex();
    const pos = index.findIndex((s) => s.sessionId === sessionId);
    if (pos >= 0) {
      index[pos] = { ...index[pos], name: unique, updatedAt: meta.updatedAt };
      await repo.saveSessionsIndex(index);
    }
    broadcastIndexChanged();
    return { name: unique, conflict: unique !== name.trim() };
  },

  // FR-SES-10: удаление в корзину.
  trash: async (payload) => {
    const sessionId = requireSessionId(payload);
    await trashSession(repo, sessionId);
    broadcastIndexChanged();
    return {};
  },

  'trash-restore': async (payload) => {
    const sessionId = requireSessionId(payload);
    await restoreFromTrash(repo, sessionId);
    broadcastIndexChanged();
    return {};
  },

  'trash-purge': async (payload) => {
    const sessionId = requireSessionId(payload);
    await purgeSession(repo, sessionId);
    broadcastIndexChanged();
    return {};
  },

  // FR-SES-11: поиск по названию и адресам вкладок (подстрока, без регистра).
  search: async (payload) => {
    const { query } = (payload ?? {}) as SearchPayload;
    const q = (query ?? '').trim().toLowerCase();
    const index = await repo.getSessionsIndex();
    const visible = index.filter((s) => s.trashedAt === null);
    if (q.length === 0) return visible;
    const result: SessionSummary[] = [];
    for (const summary of visible) {
      if (summary.name.toLowerCase().includes(q)) {
        result.push(summary);
        continue;
      }
      const version = await repo.getVersion(summary.sessionId, summary.currentVersionId);
      if (version && version.tabs.some((tab) => tab.url.toLowerCase().includes(q))) {
        result.push(summary);
      }
    }
    return result;
  },

  // FR-SAV-2 / С-Б10: переключатель автосохранения сессии.
  'set-autosave': async (payload) => {
    const { sessionId, autoSave } = (payload ?? {}) as AutosavePayload;
    if (!sessionId) throw new Error('session-required');
    if (typeof autoSave !== 'boolean') throw new Error('boolean-required');
    const meta = await repo.getSessionMeta(sessionId);
    if (!meta) throw new Error('tabnest: сессия не найдена');
    meta.autoSave = autoSave;
    await repo.saveSessionMeta(meta);
    const index = await repo.getSessionsIndex();
    const pos = index.findIndex((s) => s.sessionId === sessionId);
    if (pos >= 0) {
      index[pos] = { ...index[pos], autoSave };
      await repo.saveSessionsIndex(index);
    }
    void autosave.refreshSettings();
    broadcastIndexChanged();
    return {};
  },

  // FR-HIS-2: история версий (список) и содержимое версии.
  history: async (payload) => {
    const { sessionId, versionId } = (payload ?? {}) as { sessionId?: string; versionId?: string };
    if (!sessionId) throw new Error('session-required');
    if (versionId) {
      return { version: await getVersionContent(repo, sessionId, versionId) };
    }
    return { entries: await listHistory(repo, sessionId) };
  },

  // FR-HIS-3, 7.5: восстановление версии — новая версия trigger=restore; для открытой
  // сессии с rebuild=true окно пересобирается (старое закрывается после успеха).
  'restore-version': async (payload) => {
    const { sessionId, versionId, rebuild } = (payload ?? {}) as { sessionId?: string; versionId?: string; rebuild?: boolean };
    if (!sessionId || !versionId) throw new Error('session-required');
    const meta = await repo.getSessionMeta(sessionId);
    if (!meta) throw new Error('tabnest: сессия не найдена');
    const old = await getVersionContent(repo, sessionId, versionId);
    const version = await appendVersion(repo, meta, old, 'restore');
    await pruneHistory(repo, sessionId, await repo.getSettings());
    const versionCount = version.tabs.length;
    const index = await repo.getSessionsIndex();
    const pos = index.findIndex((s) => s.sessionId === sessionId);
    if (pos >= 0) {
      index[pos] = { ...index[pos], updatedAt: meta.updatedAt, tabCount: versionCount };
      await repo.saveSessionsIndex(index);
    }
    let newWindowId: number | null = null;
    if (rebuild && meta.state === 'open') {
      const oldWindowId = await findWindowBySession(repo, sessionId);
      newWindowId = await buildWindowFromVersion(adapter, version);
      if (oldWindowId !== null && oldWindowId !== newWindowId) {
        await adapter.closeWindow(oldWindowId).catch(() => undefined);
      }
      await bindWindow(repo, newWindowId, sessionId);
      stats.noteRestoreBurst(sessionId);
    }
    broadcastIndexChanged();
    return { versionId: version.versionId, windowId: newWindowId };
  },

  // FR-XCH-1: экспорт выбранных сессий в файл JSON в папку загрузок.
  export: async (payload) => {
    const { sessionIds, includeHistory } = (payload ?? {}) as { sessionIds?: string[]; includeHistory?: boolean };
    if (!Array.isArray(sessionIds) || sessionIds.length === 0) throw new Error('sessions-required');
    const file = await buildExport(repo, adapter.name, sessionIds, { includeHistory: !!includeHistory, includeStats: true });
    const json = JSON.stringify(file, null, 2);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    await adapter.download(`data:application/json;charset=utf-8,${encodeURIComponent(json)}`, `tabnest-export-${stamp}.json`);
    return { sessions: file.sessions.length };
  },

  // FR-XCH-2: предпросмотр импорта.
  import: async (payload) => {
    const { text } = (payload ?? {}) as { text?: string };
    if (!text) throw new Error('file-required');
    const file = parseExport(text);
    const preview: ImportPreviewItem[] = await importPreview(repo, file);
    return { file: { formatVersion: file.formatVersion, sourceBrowser: file.sourceBrowser, exportedAt: file.exportedAt }, preview };
  },

  // FR-XCH-2..3: применение решений импорта (добавить/заменить/пропустить).
  'import-apply': async (payload) => {
    const { text, decisions } = (payload ?? {}) as { text?: string; decisions?: ImportDecision[] };
    if (!text || !Array.isArray(decisions)) throw new Error('file-required');
    const file = parseExport(text);
    const result = await applyImport(repo, file, decisions, {
      closeOpenWindow: async (sessionId) => {
        const windowId = await findWindowBySession(repo, sessionId);
        if (windowId !== null) {
          // Замена при открытой сессии: окно закрывается и перезаписывается (7.6, решение в UI).
          await adapter.closeWindow(windowId).catch(() => undefined);
        }
      },
    });
    broadcastIndexChanged();
    return result;
  },

  // FR-PRI-2: удаление всех данных расширения (подтверждение в UI).
  // Сборщики останавливаются, чтобы не записать старое состояние после очистки.
  'wipe-all': async () => {
    autosave.stop();
    stats.stop();
    const all = await repo.getAll();
    const keys = Object.keys(all);
    if (keys.length > 0) await repo.removeKeys(keys);
    await repo.migrateIfNeeded();
    autosave.resetContext();
    stats.resetContext();
    void autosave.start();
    void stats.start();
    broadcastIndexChanged();
    return { wiped: keys.length };
  },

  // Состояние привязки текущего окна (popup, панель).
  'window-info': async (payload) => {
    const { windowId } = (payload ?? {}) as { windowId?: number };
    return windowBindingInfo(adapter, repo, windowId);
  },

  // Предложение имени сессии (для копий — «оригинал — копия (дата время)»).
  'suggest-name': async (payload) => {
    const sessionId = requireSessionId(payload);
    const meta = await repo.getSessionMeta(sessionId);
    if (!meta) throw new Error('tabnest: сессия не найдена');
    return copySuggestedName(repo, meta);
  },
};

adapter.onMessage(createDispatcher(registry));
