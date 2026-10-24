// Детали сессии (2.2): вкладки текущей версии (адрес, заголовок, значки закрепления
// и группы), кнопка «Обновить сессию», переименование, удаление, автосохранение, копия.

import { sendCommand } from '../common/rpc.ts';
import { STRINGS, relativeUpdated, statusLabel } from '../common/i18n.ts';
import { GroupRecord, SessionMeta, TabRecord, Version } from '../../core/types.ts';
import { renderHistoryView } from './history-view.ts';
import { renderStatsBox } from './stats-view.ts';

export interface DetailsActions {
  onBack: () => void;
  onChanged: () => void;
  onError: (message: string) => void;
}

function groupTitleOf(version: Version, groupKey: string | null): string | null {
  if (!groupKey) return null;
  const group: GroupRecord | undefined = version.groups.find((g) => g.groupKey === groupKey);
  if (!group) return null;
  const parts: string[] = [];
  if (group.title) parts.push(group.title);
  if (group.color) parts.push(group.color);
  if (group.collapsed) parts.push(STRINGS.collapsedGroup);
  return parts.length > 0 ? parts.join(', ') : null;
}

function tabLine(tab: TabRecord, version: Version): HTMLElement {
  const line = document.createElement('div');
  line.className = 'tab-line';
  if (tab.pinned) {
    const pin = document.createElement('span');
    pin.className = 'badge';
    pin.textContent = STRINGS.pinnedTab;
    line.append(pin);
  }
  const group = groupTitleOf(version, tab.groupKey);
  if (group) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = `${STRINGS.groupTab}: ${group}`;
    line.append(badge);
  }
  const url = document.createElement('span');
  url.className = 'tab-url';
  url.textContent = tab.url;
  line.append(url);
  return line;
}

export async function renderSessionDetails(
  container: HTMLElement,
  sessionId: string,
  actions: DetailsActions,
): Promise<void> {
  const { meta, version, draft } = await sendCommand<{ meta: SessionMeta; version: Version | null; draft: { emptySuspicious?: boolean } | null }>('get', { sessionId });
  container.textContent = '';
  const historyBox = document.createElement('div');
  const statsBox = document.createElement('div');

  const heading = document.createElement('h3');
  heading.textContent = meta.name;
  heading.style.margin = '6px 0 2px';
  const status = document.createElement('div');
  status.className = 'meta';
  status.textContent = version
    ? `${statusLabel({ state: meta.state, tabCount: version.tabs.length })} · ${relativeUpdated(meta.updatedAt)}`
    : statusLabel({ state: meta.state, tabCount: 0 });

  // FR-SAV-6: пометка «Похоже, окно стало пустым» с запросом подтверждения.
  const emptyWarning = document.createElement('div');
  if (draft?.emptySuspicious) {
    emptyWarning.className = 'changed';
    emptyWarning.style.margin = '4px 0';
    emptyWarning.textContent = STRINGS.stateEmptySuspicious;
  }

  // Переключатель автосохранения (2.6, FR-SAV-2, С-Б10).
  const autoRow = document.createElement('label');
  autoRow.style.display = 'flex';
  autoRow.style.gap = '6px';
  autoRow.style.alignItems = 'center';
  autoRow.style.margin = '6px 0';
  const autoCheck = document.createElement('input');
  autoCheck.type = 'checkbox';
  autoCheck.checked = meta.autoSave;
  autoCheck.addEventListener('change', () => {
    sendCommand('set-autosave', { sessionId, autoSave: autoCheck.checked })
      .then(() => actions.onChanged())
      .catch((err: unknown) => {
        autoCheck.checked = meta.autoSave;
        actions.onError(String(err instanceof Error ? err.message : err));
      });
  });
  const autoLabel = document.createElement('span');
  autoLabel.textContent = STRINGS.autoSave;
  autoRow.append(autoCheck, autoLabel);

  // Вкладки текущей версии (ленивое раскрытие больших списков — этап 6.1).
  const tabsBox = document.createElement('div');
  if (version && version.tabs.length > 0) {
    const limit = 100;
    for (const tab of version.tabs.slice(0, limit)) tabsBox.append(tabLine(tab, version));
    if (version.tabs.length > limit) {
      const more = document.createElement('button');
      more.textContent = STRINGS.showAllTabs(version.tabs.length);
      more.addEventListener('click', () => {
        tabsBox.textContent = '';
        for (const tab of version.tabs) tabsBox.append(tabLine(tab, version));
      });
      tabsBox.append(more);
    }
  } else {
    const empty = document.createElement('div');
    empty.className = 'meta';
    empty.textContent = STRINGS.noTabs;
    tabsBox.append(empty);
  }

  // Кнопки действий.
  const btnRow = document.createElement('div');
  btnRow.className = 'btn-row';

  function addButton(label: string, onClick: () => void, primary = false): void {
    const btn = document.createElement('button');
    btn.textContent = label;
    if (primary) btn.className = 'primary';
    btn.addEventListener('click', onClick);
    btnRow.append(btn);
  }

  addButton(STRINGS.updateSession, () => {
    // С-Б2: текущее состояние окна записывается как новая версия под тем же именем.
    sendCommand('save', { sessionId })
      .then(() => {
        void renderSessionDetails(container, sessionId, actions);
        actions.onChanged();
      })
      .catch((err: unknown) => actions.onError(String(err instanceof Error ? err.message : err)));
  }, meta.state === 'open');

  addButton(STRINGS.openCopy, () => {
    sendCommand('copy', { sessionId })
      .then(() => actions.onChanged())
      .catch((err: unknown) => actions.onError(String(err instanceof Error ? err.message : err)));
  });

  addButton(STRINGS.rename, () => {
    // С-Б8: при совпадении имён — предупреждение и предложение уникального варианта.
    const input = window.prompt(STRINGS.renamePrompt, meta.name);
    if (input === null) return;
    sendCommand<{ name: string; conflict: boolean }>('rename', { sessionId, name: input })
      .then((res) => {
        if (res.conflict) {
          actions.onError(`${STRINGS.nameConflictSuggestion} ${res.name}`);
        }
        void renderSessionDetails(container, sessionId, actions);
        actions.onChanged();
      })
      .catch((err: unknown) => actions.onError(String(err instanceof Error ? err.message : err)));
  });

  addButton(STRINGS.delete, () => {
    sendCommand('trash', { sessionId })
      .then(() => actions.onBack())
      .catch((err: unknown) => actions.onError(String(err instanceof Error ? err.message : err)));
  });

  addButton(STRINGS.versionHistory, () => {
    // С-Б5: список версий со временем и причиной; восстановление — новая версия.
    renderHistoryView(historyBox, sessionId, meta.state === 'open', {
      onChanged: actions.onChanged,
      onError: actions.onError,
    }).catch((err: unknown) => actions.onError(String(err instanceof Error ? err.message : err)));
  });

  addButton(STRINGS.topSites, () => {
    // С-Б6: рейтинг сайтов с раскрытием страниц и сбросом статистики.
    renderStatsBox(statsBox, sessionId, { onError: actions.onError })
      .catch((err: unknown) => actions.onError(String(err instanceof Error ? err.message : err)));
  });

  container.append(heading, status, autoRow, emptyWarning, tabsBox, btnRow, historyBox, statsBox);
}
