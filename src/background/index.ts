// Точка входа фонового процесса TabNest (service worker Chrome / event page Firefox).
// Правило жизни фона (6.2): процесс считается уничтожаемым; состояние — только в хранилище.
import { getAdapter } from '../platform/adapter.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;
declare const browser: any;

const adapter = getAdapter();

function runtimeNs(): any {
  const g = globalThis as Record<string, any>;
  return g.browser ?? g.chrome;
}

runtimeNs().runtime.onInstalled.addListener(() => {
  // sys:schema — версия схемы данных для миграций (5.3, 7.3).
  adapter.storage.localSet({ 'sys:schema': { schemaVersion: 1 } }).catch((err: unknown) => {
    console.error('TabNest: не удалось записать sys:schema', err);
  });
});
