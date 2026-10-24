// Единый словарь русских строк интерфейса TabNest (FR-UI-4).
// Любой текст UI берётся отсюда; зашитых строк вне словаря быть не должно.

export const STRINGS = {
  appName: 'TabNest',
  sidebarTitle: 'TabNest — Сессии',
  openPanel: 'Открыть панель TabNest',
  popupStub: 'TabNest. Список сессий появится здесь.',
  sidebarStub: 'Менеджер сессий будет готов позже.',
  placeholderPrompt: 'Браузер не открыл сохранённый адрес:',
  openAddress: 'Открыть адрес',
  // Статусы сессии (3.1)
  stateOpen: 'Открыта',
  stateClosed: 'Закрыта',
  stateChanged: 'Есть изменения',
  stateCopyUnsaved: 'Копия — не сохранена',
  stateRestoredAfterExit: 'Восстановлена после закрытия браузера',
  stateEmptySuspicious: 'Похоже, окно стало пустым',
  // Кнопки и команды (3.1)
  save: 'Сохранить',
  saveSession: 'Сохранить сессию',
  saveAs: 'Сохранить как…',
  updateSession: 'Обновить сессию',
  openCopy: 'Открыть копию…',
  versionHistory: 'История версий',
  topSites: 'Топ сайтов',
  sitePages: 'Страницы сайта',
  trash: 'Корзина',
  restore: 'Восстановить',
  delete: 'Удалить',
  rename: 'Переименовать',
  importAction: 'Импорт…',
  exportAction: 'Экспорт…',
  resetStats: 'Сбросить статистику',
  autoSave: 'Автосохранение',
  // Разделы popup
  sectionOpen: 'Открытые',
  sectionClosed: 'Закрытые',
  namePlaceholder: 'Имя сессии',
} as const;

export type StringKey = keyof typeof STRINGS;

export function t(key: StringKey): string {
  const value = STRINGS[key];
  return typeof value === 'function' ? String(value(0)) : value;
}

// «Открыта (N вкладок)» — подпись с числом.
export function openWithTabs(n: number): string {
  return `Открыта (${n} вкладок)`;
}

// Относительное время «обновлена N мин назад» (FR-UI-3).
export function relativeUpdated(ts: number, now: number = Date.now()): string {
  const diffSec = Math.max(0, Math.round((now - ts) / 1000));
  if (diffSec < 60) return 'обновлена только что';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `обновлена ${diffMin} мин назад`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return `обновлена ${diffHours} ч назад`;
  const diffDays = Math.round(diffHours / 24);
  return `обновлена ${diffDays} дн назад`;
}
