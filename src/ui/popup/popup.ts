// Всплывающее окно — быстрые действия (С-П1..С-П4, FR-UI-1).
// Список сессий: открытые сверху, закрытые ниже; щелчок по открытой — фокус окна,
// по закрытой — восстановление; «Сохранить» для текущего окна; переход в панель.

import { getAdapter } from '../../platform/adapter.ts';
import { sendCommand } from '../common/rpc.ts';
import { STRINGS, openWithTabs, relativeUpdated } from '../common/i18n.ts';
import { SessionSummary } from '../../core/types.ts';

const adapter = getAdapter();

const titleEl = document.getElementById('title') as HTMLElement;
const sessionsEl = document.getElementById('sessions') as HTMLElement;
const saveBtn = document.getElementById('save') as HTMLButtonElement;
const saveName = document.getElementById('save-name') as HTMLInputElement;
const openPanelBtn = document.getElementById('open-panel') as HTMLButtonElement;
const errorEl = document.getElementById('error') as HTMLElement;

titleEl.textContent = STRINGS.appName;
openPanelBtn.textContent = STRINGS.openPanel;
saveBtn.textContent = STRINGS.save;

function showError(message: string): void {
  errorEl.textContent = message;
}

function row(summary: SessionSummary, onClick: () => void): HTMLElement {
  const rowEl = document.createElement('div');
  rowEl.className = 'session-row';
  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = summary.name;
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = summary.state === 'open'
    ? openWithTabs(summary.tabCount)
    : `${STRINGS.stateClosed} · ${relativeUpdated(summary.updatedAt)}`;
  rowEl.append(name, meta);
  rowEl.addEventListener('click', onClick);
  return rowEl;
}

async function refresh(): Promise<void> {
  const sessions = await sendCommand<SessionSummary[]>('list');
  const active = sessions
    .filter((s) => s.state === 'open' && s.trashedAt === null)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const inactive = sessions
    .filter((s) => s.state !== 'open' && s.trashedAt === null)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  sessionsEl.textContent = '';

  if (active.length > 0 || inactive.length > 0) {
    const openTitle = document.createElement('div');
    openTitle.className = 'section-title';
    openTitle.textContent = STRINGS.sectionOpen;
    const closedTitle = document.createElement('div');
    closedTitle.className = 'section-title';
    closedTitle.textContent = STRINGS.sectionClosed;
    if (active.length > 0) sessionsEl.append(openTitle);
    for (const s of active) {
      sessionsEl.append(row(s, () => {
        sendCommand('focus', { sessionId: s.sessionId })
          .then(() => window.close())
          .catch((err: unknown) => showError(String(err instanceof Error ? err.message : err)));
      }));
    }
    if (inactive.length > 0) sessionsEl.append(closedTitle);
    for (const s of inactive) {
      sessionsEl.append(row(s, () => {
        sendCommand('restore', { sessionId: s.sessionId })
          .then(() => refresh())
          .catch((err: unknown) => showError(String(err instanceof Error ? err.message : err)));
      }));
    }
  } else {
    const empty = document.createElement('div');
    empty.className = 'meta';
    empty.textContent = 'Сессий пока нет. Нажмите «Сохранить».';
    sessionsEl.append(empty);
  }
}

saveBtn.addEventListener('click', () => {
  // С-П2: «Сохранить» для текущего окна. Если окно уже связано — новая версия;
  // если нет — требуется имя, показываем поле и меняем кнопку на «Сохранить сессию».
  sendCommand('save', {})
    .then(() => refresh())
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('name-required')) {
        saveName.style.display = 'block';
        saveName.focus();
        saveBtn.textContent = STRINGS.saveSession;
        errorEl.textContent = '';
      } else {
        showError(message);
      }
    });
});

saveName.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') saveBtn.click();
});

openPanelBtn.addEventListener('click', () => {
  adapter.openSidebar().catch((err: unknown) => {
    showError(`Не удалось открыть панель: ${err instanceof Error ? err.message : String(err)}`);
  });
});

void refresh();
