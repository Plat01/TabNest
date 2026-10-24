// Точка входа фонового процесса TabNest (service worker Chrome / event page Firefox).
// Правило жизни фона (6.2): процесс считается уничтожаемым; состояние — только в хранилище.
// Единая точка истины: UI не пишет в хранилище, только шлёт команды сюда.

import { getAdapter } from '../platform/adapter.ts';
import { StorageRepository } from '../core/storage.ts';
import { setPslText } from '../core/psl.ts';
import PSL_TEXT from '../../data/psl.dat';
import { createDispatcher, type CommandRegistry } from './messaging.ts';
import {
  createSessionFromWindow, findWindowBySession, getWindowBinding, updateSessionFromWindow,
} from './tracker.ts';
import { restoreSession } from './restore.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;
declare const browser: any;

setPslText(PSL_TEXT);

const adapter = getAdapter();
const repo = new StorageRepository(adapter.storage);

function runtimeNs(): any {
  const g = globalThis as Record<string, any>;
  return g.browser ?? g.chrome;
}

// Миграция схемы идемпотентна и дешева; выполняется при каждом пробуждении фона.
void repo.migrateIfNeeded().catch((err: unknown) => {
  console.error('TabNest: миграция схемы не выполнена', err);
});

runtimeNs().runtime.onInstalled.addListener(() => {
  void repo.migrateIfNeeded().catch((err: unknown) => {
    console.error('TabNest: миграция схемы не выполнена', err);
  });
});

// ---------- Команды UI -> фон ----------

interface SavePayload { windowId?: number; name?: string }
interface SessionIdPayload { sessionId?: string }

const registry: CommandRegistry = {
  list: () => repo.getSessionsIndex(),

  // С-П2: сохранить текущее окно. Связанное окно — новая версия (FR-SAV-1);
  // несвязанное — новая сессия, требуется имя.
  save: async (payload) => {
    const { windowId, name } = (payload ?? {}) as SavePayload;
    const resolved = windowId ?? (await adapter.getCurrentWindow()).id;
    const binding = await getWindowBinding(repo, resolved);
    if (binding?.sessionId) {
      return updateSessionFromWindow(adapter, repo, resolved, binding.sessionId, 'manual');
    }
    if (!name || name.trim().length === 0) {
      throw new Error('name-required');
    }
    return createSessionFromWindow(adapter, repo, resolved, name.trim());
  },

  // С-Б1: восстановить закрытую сессию в новом окне.
  restore: async (payload) => {
    const { sessionId } = (payload ?? {}) as SessionIdPayload;
    if (!sessionId) throw new Error('session-required');
    const windowId = await restoreSession(adapter, repo, sessionId);
    return { windowId };
  },

  // С-П1: переключиться на открытое окно (фокус, распаковка из свёрнутого).
  focus: async (payload) => {
    const { sessionId } = (payload ?? {}) as SessionIdPayload;
    if (!sessionId) throw new Error('session-required');
    const windowId = await findWindowBySession(repo, sessionId);
    if (windowId === null) throw new Error('no-window');
    await adapter.focusWindow(windowId);
    return {};
  },
};

adapter.onMessage(createDispatcher(registry));
