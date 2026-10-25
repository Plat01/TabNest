// Корзина (2.5, С-Б9): список удалённых сессий, «Восстановить» и «Удалить навсегда».

import { sendCommand } from '../common/rpc.ts';
import { STRINGS, relativeSpan } from '../common/i18n.ts';
import { SessionSummary } from '../../core/types.ts';

export interface TrashActions {
  onError: (message: string) => void;
}

export async function renderTrashView(container: HTMLElement, actions: TrashActions): Promise<void> {
  const sessions = await sendCommand<SessionSummary[]>('list');
  const trashed = sessions.filter((s) => s.trashedAt !== null).sort((a, b) => (b.trashedAt ?? 0) - (a.trashedAt ?? 0));
  container.textContent = '';

  if (trashed.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'meta';
    empty.textContent = STRINGS.trashEmpty;
    container.append(empty);
    return;
  }

  for (const summary of trashed) {
    const row = document.createElement('div');
    row.className = 'session-row';
    const left = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = summary.name;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${STRINGS.trash} · ${STRINGS.deletedAgo(relativeSpan(summary.trashedAt ?? summary.updatedAt))}`;
    left.append(name, meta);

    const btns = document.createElement('div');
    btns.className = 'row-actions';
    const restoreBtn = document.createElement('button');
    restoreBtn.textContent = STRINGS.restore;
    restoreBtn.addEventListener('click', () => {
      sendCommand('trash-restore', { sessionId: summary.sessionId })
        .then(() => void renderTrashView(container, actions))
        .catch((err: unknown) => actions.onError(String(err instanceof Error ? err.message : err)));
    });
    const purgeBtn = document.createElement('button');
    purgeBtn.textContent = STRINGS.delete;
    purgeBtn.className = 'danger';
    purgeBtn.addEventListener('click', () => {
      if (!window.confirm(STRINGS.confirmPurge)) return;
      sendCommand('trash-purge', { sessionId: summary.sessionId })
        .then(() => void renderTrashView(container, actions))
        .catch((err: unknown) => actions.onError(String(err instanceof Error ? err.message : err)));
    });
    btns.append(restoreBtn, purgeBtn);

    row.append(left, btns);
    container.append(row);
  }

  // FR-PRI-2: полное удаление данных расширения с подтверждением.
  const wipeBtn = document.createElement('button');
  wipeBtn.textContent = STRINGS.wipeAllData;
  wipeBtn.className = 'danger';
  wipeBtn.addEventListener('click', () => {
    if (!window.confirm(STRINGS.wipeAllConfirm)) return;
    sendCommand('wipe-all', {})
      .then(() => {
        window.alert(STRINGS.wipeAllDone);
        void renderTrashView(container, actions);
      })
      .catch((err: unknown) => actions.onError(String(err instanceof Error ? err.message : err)));
  });
  const wipeRow = document.createElement('div');
  wipeRow.className = 'btn-row';
  wipeRow.append(wipeBtn);
  container.append(wipeRow);
}
