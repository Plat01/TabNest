// Копии сессий (FR-SES-6, FR-SES-7, раздел 7.4): восстановление с pendingCopyOf,
// предложение имени, создание собственной сессии только при первом «Сохранить».

import { type PlatformAdapter } from '../platform/adapter.ts';
import { StorageRepository } from '../core/storage.ts';
import { SessionMeta, WindowBindingInfo } from '../core/types.ts';
import { buildWindowFromVersion } from './restore.ts';
import { createSessionFromWindow, ensureUniqueName, refreshIndexEntry } from './tracker.ts';

// Окно носит статус «Копия — не сохранена»: изменения не пишутся в оригинал, потому что
// у связи нет sessionId, а запись в сессию идёт только через неё (7.4).
export async function restoreSessionCopy(adapter: PlatformAdapter, repo: StorageRepository, sessionId: string): Promise<number> {
  const meta = await repo.getSessionMeta(sessionId);
  if (!meta) throw new Error('tabnest: сессия не найдена');
  if (meta.trashedAt !== null) throw new Error('tabnest: сессия в корзине');
  const version = await repo.getVersion(sessionId, meta.currentVersionId);
  if (!version) throw new Error('tabnest: у сессии нет текущей версии');

  const windowId = await buildWindowFromVersion(adapter, version);
  const winmap = await repo.getWinmap();
  winmap[String(windowId)] = { sessionId: null, pendingCopyOf: sessionId };
  await repo.saveWinmap(winmap);
  return windowId;
}

// Метка времени «ГГГГ-ММ-ДД ЧЧ:ММ» в локальном времени.
export function formatStamp(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Предложение имени копии: «{оригинал} — копия ({ГГГГ-ММ-ДД ЧЧ:ММ})» (FR-SES-7).
export async function copySuggestedName(repo: StorageRepository, original: SessionMeta): Promise<string> {
  const base = `${original.name} — копия (${formatStamp(Date.now())})`;
  return ensureUniqueName(repo, base);
}

// Информация о привязке текущего окна для UI (popup, панель).
export async function windowBindingInfo(adapter: PlatformAdapter, repo: StorageRepository, windowId?: number): Promise<WindowBindingInfo> {
  const resolved = windowId ?? (await adapter.getCurrentWindow()).id;
  const winmap = await repo.getWinmap();
  const binding = winmap[String(resolved)];
  if (!binding) {
    return { kind: 'unbound', sessionId: null, pendingCopyOf: null };
  }
  if (binding.sessionId) {
    return { kind: 'bound', sessionId: binding.sessionId, pendingCopyOf: null };
  }
  const original = binding.pendingCopyOf ? await repo.getSessionMeta(binding.pendingCopyOf) : null;
  return {
    kind: 'copy',
    sessionId: null,
    pendingCopyOf: binding.pendingCopyOf,
    suggestedName: original ? await copySuggestedName(repo, original) : undefined,
  };
}

// Первое сохранение копии: диалог имени даёт UI; подтверждение создаёт собственную сессию.
// Вызывается из команды save, когда связь окна — копия без sessionId.
export async function saveCopyAsSession(
  adapter: PlatformAdapter,
  repo: StorageRepository,
  windowId: number,
  pendingCopyOf: string,
  name: string,
): Promise<SessionMeta> {
  const original = await repo.getSessionMeta(pendingCopyOf);
  const suggested = original ? await copySuggestedName(repo, original) : 'Копия';
  const finalName = name.trim().length > 0 ? name.trim() : suggested;
  // createSessionFromWindow генерирует собственный sessionId и перезаписывает связь окна (7.4).
  const meta = await createSessionFromWindow(adapter, repo, windowId, finalName);
  meta.pendingCopyOf = pendingCopyOf;
  await repo.saveSessionMeta(meta);
  await refreshIndexEntry(repo, meta, (await repo.getVersion(meta.sessionId, meta.currentVersionId))?.tabs.length ?? 0);
  return meta;
}
