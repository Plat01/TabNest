/* eslint-disable @typescript-eslint/no-explicit-any */
declare const browser: any;
declare const chrome: any;

const api: any = (globalThis as any).browser ?? (globalThis as any).chrome;

void (async () => {
  const stored = await api.storage.local.get('p4:log');
  const log: unknown[] = Array.isArray(stored['p4:log']) ? stored['p4:log'] : [];
  const el = document.getElementById('log') as HTMLElement;
  el.textContent = log.slice(-40).map((e) => JSON.stringify(e)).join('\n') || '(лога нет)';
})();
