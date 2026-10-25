// История версий (3.4, С-Б5): список версий со временем и причиной, раскрытие
// содержимого, восстановление (новая версия trigger=restore; для открытой —
// подтверждение «Пересобрать окно?»).

import { sendCommand } from '../common/rpc.ts';
import { STRINGS } from '../common/i18n.ts';
import { HistoryEntry } from '../../core/history.ts';
import { Version } from '../../core/types.ts';

export interface HistoryActions {
  onChanged: () => void;
  onError: (message: string) => void;
}

// Причины сохранения версии (FR-HIS-1).
export function triggerLabel(trigger: string): string {
  switch (trigger) {
    case 'manual': return STRINGS.triggerManual;
    case 'auto': return STRINGS.triggerAuto;
    case 'window-close': return STRINGS.triggerWindowClose;
    case 'browser-exit': return STRINGS.triggerBrowserExit;
    case 'restore': return STRINGS.triggerRestore;
    default: return trigger;
  }
}

function stamp(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export async function renderHistoryView(
  container: HTMLElement,
  sessionId: string,
  sessionOpen: boolean,
  actions: HistoryActions,
): Promise<void> {
  const { entries } = await sendCommand<{ entries: HistoryEntry[] }>('history', { sessionId });
  container.textContent = '';

  const title = document.createElement('h3');
  title.className = 'view-title';
  title.textContent = STRINGS.versionHistory;
  container.append(title);

  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'meta';
    empty.textContent = STRINGS.noVersions;
    container.append(empty);
    return;
  }

  for (const entry of entries) {
    const details = document.createElement('details');
    details.className = 'version';
    const summary = document.createElement('summary');
    summary.textContent = `${STRINGS.versionOf(stamp(entry.savedAt))} · ${triggerLabel(entry.trigger)} · вкладок: ${entry.tabCount}`;
    details.append(summary);

    const body = document.createElement('div');
    const expand = document.createElement('button');
    expand.textContent = STRINGS.showTabs;
    expand.addEventListener('click', () => {
      void (async () => {
        const { version } = await sendCommand<{ version: Version }>('history', { sessionId, versionId: entry.versionId });
        body.textContent = '';
        for (const tab of version.tabs) {
          const line = document.createElement('div');
          line.className = 'tab-line';
          const top = document.createElement('div');
          top.className = 'tab-top';
          if (tab.pinned) {
            const pin = document.createElement('span');
            pin.className = 'badge';
            pin.textContent = STRINGS.pinnedTab;
            top.append(pin);
          }
          const title = document.createElement('span');
          title.className = 'tab-title';
          title.textContent = tab.title || tab.url;
          top.append(title);
          const url = document.createElement('span');
          url.className = 'tab-url';
          url.textContent = tab.url;
          line.append(top, url);
          body.append(line);
        }
        expand.hidden = true;
      })();
    });
    const restoreBtn = document.createElement('button');
    restoreBtn.textContent = STRINGS.restore;
    restoreBtn.addEventListener('click', () => {
      const rebuild = sessionOpen ? window.confirm(STRINGS.rebuildConfirm) : false;
      sendCommand('restore-version', { sessionId, versionId: entry.versionId, rebuild })
        .then(() => {
          void renderHistoryView(container, sessionId, sessionOpen, actions);
          actions.onChanged();
        })
        .catch((err: unknown) => actions.onError(String(err instanceof Error ? err.message : err)));
    });
    const btnRow = document.createElement('div');
    btnRow.className = 'btn-row';
    btnRow.append(expand, restoreBtn);
    body.append(btnRow);
    details.append(body);
    container.append(details);
  }
}
