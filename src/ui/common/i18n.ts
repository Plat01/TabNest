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
  // Состояния окна в popup
  windowUnsaved: 'Окно не сохранено',
  windowSavedAs: (name: string) => `Сохранено как «${name}»`,
  openPanelError: 'Не удалось открыть панель',
  popupEmpty: 'Сессий пока нет. Нажмите «Сохранить».',
  sidebarEmpty: 'Сессий нет. Сохраните окно из всплывающего окна.',
  collapsedGroup: 'свёрнута',
  showTabs: 'Показать вкладки',
  showAllTabs: (n: number) => `Показать все вкладки (${n})`,
  noVersions: 'Версий нет.',
  trashEmpty: 'Корзина пуста.',
  deletedAgo: (s: string) => `удалена ${s}`,
  statsEmpty: 'Статистики пока нет.',
  transferEmpty: 'Сессий нет.',
  importAlreadyExists: 'уже есть с этой сессией',
  importNameTaken: 'имя занято',
  tabsCount: (n: number) => `${n} вкладок`,
  rebuildConfirm: 'Пересобрать окно?',
  wipeAllData: 'Удалить все данные расширения',
  wipeAllConfirm: 'Удалить ВСЕ данные TabNest (сессии, историю, статистику)? Действие необратимо.',
  wipeAllDone: 'Все данные расширения удалены.',
  // Причины версий (FR-HIS-1)
  triggerManual: 'вручную',
  triggerAuto: 'автосохранение',
  triggerWindowClose: 'закрытие окна',
  triggerBrowserExit: 'выход из браузера',
  triggerRestore: 'восстановление',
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
  return `обновлена ${relativeSpan(ts, now)}`;
}

// Относительный промежуток: «только что», «5 мин назад», «3 ч назад», «2 дн назад».
export function relativeSpan(ts: number, now: number = Date.now()): string {
  const diffSec = Math.max(0, Math.round((now - ts) / 1000));
  if (diffSec < 60) return 'только что';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin} мин назад`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return `${diffHours} ч назад`;
  const diffDays = Math.round(diffHours / 24);
  return `${diffDays} дн назад`;
}

// Подпись статуса сессии по сводке (FR-UI-3).
export function statusLabel(summary: { state: string; tabCount: number; changed?: boolean }): string {
  if (summary.state === 'open') {
    return summary.changed ? STRINGS.stateChanged : openWithTabs(summary.tabCount);
  }
  if (summary.state === 'closed-unknown') return STRINGS.stateRestoredAfterExit;
  return STRINGS.stateClosed;
}
