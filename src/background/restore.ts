// Восстановление сессии: окно, вкладки по порядку, закрепления после создания,
// группы (groupKey), активная вкладка, контейнеры Firefox; неоткрываемые адреса —
// вкладка-заглушка с адресом и кнопкой «Открыть адрес» (FR-SES-12, 7.1).

import { type PlatformAdapter } from '../platform/adapter.ts';
import { StorageRepository } from '../core/storage.ts';
import { Version } from '../core/types.ts';
import { bindWindow, findWindowBySession, refreshIndexEntry } from './tracker.ts';

function placeholderUrl(adapter: PlatformAdapter, url: string): string {
  return `${adapter.getURL('placeholder.html')}?url=${encodeURIComponent(url)}`;
}

// Собирает окно из версии: вкладки по порядку, закрепления, группы, активная вкладка.
// Возвращает идентификатор окна; связь окна с сессией — ответственность вызывающего.
export async function buildWindowFromVersion(adapter: PlatformAdapter, version: Version): Promise<number> {
  const win = await adapter.createWindow({ url: 'about:blank', focused: true });
  const initialTabs = await adapter.queryTabs({ windowId: win.id });
  const initialTabId = initialTabs.length === 1 ? initialTabs[0].id : null;

  const createdIds: (number | null)[] = [];
  for (let i = 0; i < version.tabs.length; i++) {
    const tab = version.tabs[i];
    try {
      const created = await adapter.createTab({
        windowId: win.id,
        url: tab.url,
        index: i,
        active: false,
        cookieStoreId: adapter.capabilities.containers ? tab.cookieStoreId : undefined,
      });
      createdIds.push(created.id);
    } catch {
      // Браузер запретил адрес — вкладка-заглушка с адресом и кнопкой (FR-SES-12).
      try {
        const placeholder = await adapter.createTab({
          windowId: win.id,
          url: placeholderUrl(adapter, tab.url),
          index: i,
          active: false,
        });
        createdIds.push(placeholder.id);
      } catch {
        createdIds.push(null);
      }
    }
  }

  if (initialTabId !== null) {
    await adapter.removeTabs([initialTabId]).catch(() => undefined);
  }

  // Закрепления после создания всех вкладок (создать сразу закреплённую нельзя надёжно).
  for (let i = 0; i < createdIds.length; i++) {
    const id = createdIds[i];
    if (id !== null && version.tabs[i].pinned) {
      await adapter.updateTab(id, { pinned: true }).catch(() => undefined);
    }
  }

  // Группы: состав по groupKey, затем названия/цвета/свёрнутость.
  if (adapter.capabilities.tabGroups && version.groups.length > 0) {
    for (const group of version.groups) {
      const ids = createdIds
        .map((id, i) => ({ id, tab: version.tabs[i] }))
        .filter((x) => x.id !== null && x.tab.groupKey === group.groupKey)
        .map((x) => x.id as number);
      if (ids.length === 0) continue;
      try {
        const groupId = await adapter.createGroup(win.id, ids);
        const props: { title?: string; color?: string; collapsed?: boolean } = { collapsed: group.collapsed };
        if (group.title !== null) props.title = group.title;
        if (group.color !== null) props.color = group.color;
        await adapter.updateGroup(groupId, props);
      } catch {
        // Группы недоступны/не создались: вкладки остаются негруппированными, данные не теряются.
      }
    }
  }

  const activeId = createdIds[version.activeTabIndex];
  if (activeId !== null && activeId !== undefined) {
    await adapter.updateTab(activeId, { active: true }).catch(() => undefined);
  }

  return win.id;
}

export async function restoreSession(adapter: PlatformAdapter, repo: StorageRepository, sessionId: string): Promise<number> {
  const meta = await repo.getSessionMeta(sessionId);
  if (!meta) throw new Error('tabnest: сессия не найдена');
  if (meta.trashedAt !== null) throw new Error('tabnest: сессия в корзине');
  const version = await repo.getVersion(sessionId, meta.currentVersionId);
  if (!version) throw new Error('tabnest: у сессии нет текущей версии');

  // Уже открытая и живая сессия восстанавливается повторно только как копия;
  // здесь — отказ, UI для открытой сессии использует «фокус».
  const existingWindowId = await findWindowBySession(repo, sessionId);
  if (existingWindowId !== null) {
    try {
      await adapter.getWindow(existingWindowId);
      throw new Error('session-already-open');
    } catch (err) {
      if (err instanceof Error && err.message === 'session-already-open') throw err;
      // окно не живо — связь устарела, продолжаем восстановление
    }
  }

  const windowId = await buildWindowFromVersion(adapter, version);

  const now = Date.now();
  meta.state = 'open';
  meta.updatedAt = now;
  await repo.saveSessionMeta(meta);
  await bindWindow(repo, windowId, sessionId);
  await refreshIndexEntry(repo, meta, version.tabs.length);

  return windowId;
}
