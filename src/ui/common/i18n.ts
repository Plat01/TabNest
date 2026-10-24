// Единый словарь русских строк интерфейса TabNest (FR-UI-4).
// Любой текст UI берётся отсюда; зашитых строк вне словаря быть не должно.

export const STRINGS = {
  appName: 'TabNest',
  sidebarTitle: 'TabNest — Сессии',
  openPanel: 'Открыть панель TabNest',
  popupStub: 'TabNest. Список сессий появится здесь.',
  sidebarStub: 'Менеджер сессий будет готов позже.',
  // Статусы сессии (3.1)
  stateOpen: 'Открыта',
  stateClosed: 'Закрыта',
  stateChanged: 'Есть изменения',
  stateCopyUnsaved: 'Копия — не сохранена',
  stateRestoredAfterExit: 'Восстановлена после закрытия браузера',
  stateEmptySuspicious: 'Похоже, окно стало пустым',
  // Кнопки и команды (3.1)
  save: 'Сохранить',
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
  // Подписи статусов
  openWithTabs: (n: number) => `Открыта (${n} вкладок)`,
} as const;

export type StringKey = keyof typeof STRINGS;

export function t(key: StringKey): string {
  const value = STRINGS[key];
  return typeof value === 'function' ? String(value(0)) : value;
}
