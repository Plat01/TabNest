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
  // Разделы popup и панели
  sectionOpen: 'Открытые',
  sectionClosed: 'Закрытые',
  namePlaceholder: 'Имя сессии',
  searchPlaceholder: 'Поиск по имени и адресам вкладок',
  back: 'Назад',
  versionOf: (ts: string) => `Версия от ${ts}`,
  pinnedTab: 'Закреплена',
  groupTab: 'Группа',
  noTabs: 'Вкладок нет',
  saveSessionFirst: 'Окно не сохранено',
  copyUnsavedHint: 'Копия — не сохранена. «Сохранить» создаст отдельную сессию.',
  copyAction: 'Копия',
  confirmPurge: 'Удалить сессию навсегда? Восстановить будет нельзя.',
  confirmResetStats: 'Сбросить статистику сессии?',
  renamePrompt: 'Новое имя сессии:',
  nameConflictSuggestion: 'Имя занято. Предложение:',
  statsSwitches: (n: number) => `переключений: ${n}`,
  statsMinutes: (n: number) => `время: ${n} мин`,
  statsScore: (n: number) => `очков: ${n}`,
  showSitePages: 'Страницы сайта',
  transferHint: 'TabNest переносит сессии между браузерами файлом: экспортируйте в одном, импортируйте в другом. Автоматическая синхронизация между Chrome и Firefox без дополнительных программ невозможна.',
  exportChoose: 'Экспорт…',
  importChoose: 'Импорт…',
  exportWithHistory: 'Включить историю версий',
  importActionAdd: 'Добавить',
  importActionReplace: 'Заменить',
  importActionSkip: 'Пропустить',
  importApply: 'Импортировать',
  importNothing: 'В файле нет сессий.',
  importDone: (a: number, r: number, s: number) => `Добавлено: ${a}, заменено: ${r}, пропущено: ${s}`,
  importReplaceOpenWarning: 'Сессия открыта: замена закроет её окно.',
  sessionRequired: 'Выберите хотя бы одну сессию.',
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

// Подпись статуса сессии по сводке (FR-UI-3).
export function statusLabel(summary: { state: string; tabCount: number; changed?: boolean }): string {
  if (summary.state === 'open') {
    return summary.changed ? STRINGS.stateChanged : openWithTabs(summary.tabCount);
  }
  if (summary.state === 'closed-unknown') return STRINGS.stateRestoredAfterExit;
  return STRINGS.stateClosed;
}
