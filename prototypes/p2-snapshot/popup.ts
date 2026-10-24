/* eslint-disable @typescript-eslint/no-explicit-any */
declare const browser: any;
declare const chrome: any;

const api: any = (globalThis as any).browser ?? (globalThis as any).chrome;

async function render(): Promise<void> {
  const stored = await api.storage.local.get(['s:test:draft', 'p2:log']);
  const draft = document.getElementById('draft') as HTMLElement;
  const logEl = document.getElementById('log') as HTMLElement;
  draft.textContent = stored['s:test:draft']
    ? JSON.stringify(stored['s:test:draft'], null, 1)
    : '(черновика нет)';
  const log: unknown[] = Array.isArray(stored['p2:log']) ? stored['p2:log'] : [];
  logEl.textContent = log.slice(-20).map((e) => JSON.stringify(e)).join('\n') || '(лога нет)';
}

void render();
