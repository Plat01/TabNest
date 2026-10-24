// Сверка при запуске (3.3, 7.2, 7.3): сессии state=open без живых окон переводятся
// в closed-unknown, последний черновик фиксируется версией с триггером browser-exit;
// чистка sys:winmap от несуществующих окон; миграции и автоочистка корзины — в фоне.

import type { PlatformAdapter } from '../platform/adapter.ts';
import { StorageRepository } from '../core/storage.ts';
import { appendVersion, pruneHistory } from '../core/history.ts';
import { SessionMeta } from '../core/types.ts';
import type { WindowSnapshot } from './tracker.ts';

export async function reconcileOnStartup(adapter: PlatformAdapter, repo: StorageRepository): Promise<void> {
  const settings = await repo.getSettings();

  // Живые окна на момент запуска. Замечание: обработчик runtime.onStartup может
  // сработать до создания окон браузером — вызывающий код должен дать окнам
  // появиться (задержка или запуск по первому событию окон).
  const liveWindows = new Set((await adapter.getAllWindows()).map((w) => w.id));

  const winmap = await repo.getWinmap();
  let winmapDirty = false;

  for (const [windowIdStr, binding] of Object.entries(winmap)) {
    const windowId = Number(windowIdStr);
    const alive = liveWindows.has(windowId);
    if (alive) continue;

    // Окно не пережило перезапуск: снять связь.
    delete winmap[windowIdStr];
    winmapDirty = true;

    if (!binding.sessionId) continue; // несохранённая копия исчезла вместе с окном

    const meta = await repo.getSessionMeta(binding.sessionId);
    if (!meta || meta.state !== 'open' || meta.trashedAt !== null) continue;

    // FR-SAV-7: фиксация последнего черновика триггером browser-exit.
    const draft = await repo.getDraft(meta.sessionId);
    let snapshot: WindowSnapshot | null = null;
    if (draft && draft.tabs.length > 0) {
      snapshot = { tabs: draft.tabs, groups: draft.groups, activeTabIndex: draft.activeTabIndex };
    } else {
      // черновика нет: если есть текущая версия — сессия просто закрывается по ней;
      // пометка «похоже, окно стало пустым» устанавливается только при пустом черновике.
      if (draft && draft.emptySuspicious) {
        meta.state = 'closed-unknown';
        meta.updatedAt = Date.now();
        await repo.saveSessionMeta(meta);
        await updateIndex(repo, meta, 0);
        continue;
      }
    }
    if (snapshot) {
      await appendVersion(repo, meta, snapshot, 'browser-exit');
    }
    meta.state = 'closed-unknown';
    meta.updatedAt = Date.now();
    await repo.saveSessionMeta(meta);
    await repo.deleteDraft(meta.sessionId);
    const version = await repo.getVersion(meta.sessionId, meta.currentVersionId);
    await updateIndex(repo, meta, version?.tabs.length ?? 0);
    await pruneHistory(repo, meta.sessionId, settings);
  }

  if (winmapDirty) {
    await repo.saveWinmap(winmap);
  }
}

async function updateIndex(repo: StorageRepository, meta: SessionMeta, tabCount: number): Promise<void> {
  const index = await repo.getSessionsIndex();
  const pos = index.findIndex((s) => s.sessionId === meta.sessionId);
  if (pos >= 0) {
    index[pos] = { ...index[pos], state: meta.state, updatedAt: meta.updatedAt, tabCount };
    await repo.saveSessionsIndex(index);
  }
}
