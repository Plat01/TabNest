// Прототип П-3: сохранение и восстановление окна с группами, закреплениями и спецадресами.
// Вся работа в popup (жест пользователя нужен для создания окон); журнал в storage.local (p3:log).

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const browser: any;
declare const chrome: any;

const api: any = (globalThis as any).browser ?? (globalThis as any).chrome;
const SAVE_KEY = 'p3:saved';
const LOG_KEY = 'p3:log';
const MAX_LOG = 1000;

const TEST_URLS = [
  'chrome://settings/',
  'about:config',
  'about:preferences',
  'file:///etc/hosts',
  'https://chromewebstore.google.com/',
];

interface SavedGroup { groupKey: string; title: string | null; color: string | null; collapsed: boolean; }
interface SavedTab { index: number; url: string; title: string; pinned: boolean; active: boolean; groupKey: string | null; }
interface SavedWindow { savedAt: number; tabs: SavedTab[]; groups: SavedGroup[]; }

async function plog(ev: string, details: Record<string, unknown> = {}): Promise<void> {
  const entry = { ts: Date.now(), ev, ...details };
  console.log('[p3]', JSON.stringify(entry));
  const stored = await api.storage.local.get(LOG_KEY);
  const arr: unknown[] = Array.isArray(stored[LOG_KEY]) ? stored[LOG_KEY] : [];
  arr.push(entry);
  if (arr.length > MAX_LOG) arr.splice(0, arr.length - MAX_LOG);
  await api.storage.local.set({ [LOG_KEY]: arr });
  void renderLog();
}

async function renderLog(): Promise<void> {
  const stored = await api.storage.local.get(LOG_KEY);
  const log: unknown[] = Array.isArray(stored[LOG_KEY]) ? stored[LOG_KEY] : [];
  const el = document.getElementById('log') as HTMLElement;
  el.textContent = log.slice(-30).map((e) => JSON.stringify(e)).join('\n') || '(лога нет)';
}

async function saveCurrentWindow(): Promise<void> {
  const win = await api.windows.getCurrent();
  const tabList = await api.tabs.query({ windowId: win.id });
  const groupList: any[] = api.tabGroups
    ? await api.tabGroups.query({ windowId: win.id })
    : [];
  const groupKeyById = new Map<number, string>();
  const groups: SavedGroup[] = groupList.map((g, i) => {
    groupKeyById.set(g.id, `g${i}`);
    return { groupKey: `g${i}`, title: g.title ?? null, color: g.color ?? null, collapsed: !!g.collapsed };
  });
  const tabs: SavedTab[] = tabList.map((tb: any) => ({
    index: tb.index,
    url: tb.url ?? tb.pendingUrl ?? '',
    title: tb.title ?? '',
    pinned: !!tb.pinned,
    active: !!tb.active,
    groupKey: tb.groupId && tb.groupId !== -1 ? groupKeyById.get(tb.groupId) ?? null : null,
  }));
  const saved: SavedWindow = { savedAt: Date.now(), tabs, groups };
  await api.storage.local.set({ [SAVE_KEY]: saved });
  await plog('saved', { w: win.id, tabs: tabs.length, groups: groups.length });
}

async function openTestWindow(): Promise<void> {
  const win = await api.windows.create({ url: TEST_URLS[0], focused: true });
  for (const url of TEST_URLS.slice(1)) {
    try {
      await api.tabs.create({ windowId: win.id, url });
    } catch (err) {
      await plog('test.openFailed', { url, error: String(err) });
    }
  }
  await plog('test.windowOpened', { w: win.id });
}

async function restoreSaved(): Promise<void> {
  const stored = await api.storage.local.get(SAVE_KEY);
  const saved = stored[SAVE_KEY] as SavedWindow | undefined;
  if (!saved) {
    await plog('restore.noSaved', {});
    return;
  }
  const failures: { url: string; error: string }[] = [];
  const win = await api.windows.create({ url: 'about:blank', focused: true });
  const createdIds: (number | null)[] = [];
  for (const tb of saved.tabs) {
    try {
      const created = await api.tabs.create({ windowId: win.id, url: tb.url, active: false });
      createdIds.push(created.id);
    } catch (err) {
      createdIds.push(null);
      failures.push({ url: tb.url, error: String(err) });
      try {
        const blank = await api.tabs.create({ windowId: win.id, url: 'about:blank', active: false });
        createdIds.push(blank.id);
      } catch (err2) {
        createdIds.push(null);
        await plog('restore.blankFailed', { error: String(err2) });
      }
    }
  }
  await plog('restore.created', { w: win.id, requested: saved.tabs.length, failed: failures.length, failures });

  // Закрепление после создания всех вкладок (создать сразу закреплённую нельзя надёжно).
  for (let i = 0; i < createdIds.length; i++) {
    const id = createdIds[i];
    if (id !== null && saved.tabs[i].pinned) {
      try {
        await api.tabs.update(id, { pinned: true });
      } catch (err) {
        await plog('restore.pinFailed', { i, error: String(err) });
      }
    }
  }

  // Группы: состав -> createProperties, затем свойства.
  for (const gr of saved.groups) {
    const ids = createdIds.filter((id, i) => id !== null && saved.tabs[i].groupKey === gr.groupKey) as number[];
    if (ids.length === 0) continue;
    try {
      const groupId: number = await api.tabs.group({ createProperties: { windowId: win.id, tabIds: ids } });
      const props: Record<string, unknown> = {};
      if (gr.title !== null) props.title = gr.title;
      if (gr.color !== null) props.color = gr.color;
      props.collapsed = gr.collapsed;
      await api.tabGroups.update(groupId, props);
      await plog('restore.group', { groupKey: gr.groupKey, groupId, tabs: ids.length, props });
    } catch (err) {
      await plog('restore.groupFailed', { groupKey: gr.groupKey, error: String(err) });
    }
  }

  // Активная вкладка — последней, чтобы не перетереть эффекты закрепления/групп.
  const activeIdx = saved.tabs.findIndex((tb) => tb.active);
  if (activeIdx >= 0 && createdIds[activeIdx] !== null) {
    try {
      await api.tabs.update(createdIds[activeIdx] as number, { active: true });
    } catch (err) {
      await plog('restore.activateFailed', { i: activeIdx, error: String(err) });
    }
  }
  await plog('restore.done', { w: win.id });
}

(document.getElementById('save') as HTMLButtonElement).addEventListener('click', () => void saveCurrentWindow());
(document.getElementById('open-test') as HTMLButtonElement).addEventListener('click', () => void openTestWindow());
(document.getElementById('restore') as HTMLButtonElement).addEventListener('click', () => void restoreSaved());
void renderLog();
