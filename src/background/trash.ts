// Корзина (FR-SES-10, FR-PRI-2): удаление в корзину с trashedAt, восстановление,
// окончательное удаление, автоочистка записей старше 30 дней при старте фона.

import { StorageRepository } from '../core/storage.ts';
import { SessionMeta, SessionSummary } from '../core/types.ts';

// Перенос в корзину. Открытое окно отвязывается (само окно не закрывается).
export async function trashSession(repo: StorageRepository, sessionId: string): Promise<void> {
  const meta = await repo.getSessionMeta(sessionId);
  if (!meta) throw new Error('tabnest: сессия не найдена');
  meta.trashedAt = Date.now();
  meta.updatedAt = Date.now();
  await repo.saveSessionMeta(meta);

  // снять привязку окна
  const winmap = await repo.getWinmap();
  for (const [windowId, entry] of Object.entries(winmap)) {
    if (entry.sessionId === sessionId) delete winmap[windowId];
  }
  await repo.saveWinmap(winmap);

  const index = await repo.getSessionsIndex();
  const pos = index.findIndex((s) => s.sessionId === sessionId);
  if (pos >= 0) {
    index[pos] = { ...index[pos], trashedAt: meta.trashedAt, state: meta.state, updatedAt: meta.updatedAt };
    await repo.saveSessionsIndex(index);
  }
}

// Восстановление из корзины.
export async function restoreFromTrash(repo: StorageRepository, sessionId: string): Promise<void> {
  const meta = await repo.getSessionMeta(sessionId);
  if (!meta) throw new Error('tabnest: сессия не найдена');
  meta.trashedAt = null;
  meta.updatedAt = Date.now();
  await repo.saveSessionMeta(meta);
  const index = await repo.getSessionsIndex();
  const pos = index.findIndex((s) => s.sessionId === sessionId);
  if (pos >= 0) {
    index[pos] = { ...index[pos], trashedAt: null, updatedAt: meta.updatedAt };
    await repo.saveSessionsIndex(index);
  }
}

// Окончательное удаление: все ключи сессии и запись индекса.
export async function purgeSession(repo: StorageRepository, sessionId: string): Promise<void> {
  await repo.purgeSession(sessionId);
  const index = await repo.getSessionsIndex();
  const filtered = index.filter((s) => s.sessionId !== sessionId);
  await repo.saveSessionsIndex(filtered);
}

// Автоочистка корзины: записи старше ttlDays удаляются окончательно (К-11 частично).
export async function cleanupTrash(repo: StorageRepository, ttlDays: number): Promise<string[]> {
  const horizon = Date.now() - ttlDays * 24 * 60 * 60 * 1000;
  const index = await repo.getSessionsIndex();
  const purged: string[] = [];
  for (const summary of index) {
    if (summary.trashedAt === null) continue;
    // Источник истины — метаданные сессии; индекс мог отстать.
    const meta = await repo.getSessionMeta(summary.sessionId);
    if (!meta || meta.trashedAt === null || meta.trashedAt >= horizon) continue;
    await purgeSession(repo, meta.sessionId);
    purged.push(meta.sessionId);
  }
  return purged;
}

// Проверка срока корзины для одной сессии (для UI).
export function trashExpired(meta: SessionMeta, ttlDays: number, now: number = Date.now()): boolean {
  return meta.trashedAt !== null && meta.trashedAt < now - ttlDays * 24 * 60 * 60 * 1000;
}
