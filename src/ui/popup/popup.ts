// Всплывающее окно — быстрые действия (С-П1..С-П4, FR-UI-1).
// Список сессий: открытые сверху, закрытые ниже; щелчок по открытой — фокус окна,
// по закрытой — восстановление; кнопка копии у сессии (С-П3); «Сохранить» для
// текущего окна; переход в панель.

import { getAdapter } from '../../platform/adapter.ts';
import { sendCommand } from '../common/rpc.ts';
import { STRINGS, openWithTabs, relativeUpdated, statusLabel } from '../common/i18n.ts';
import { SessionSummary, WindowBindingInfo } from '../../core/types.ts';

const adapter = getAdapter();

const titleEl = document.getElementById('title') as HTMLElement;
const sessionsEl = document.getElementById('sessions') as HTMLElement;
const windowStatusEl = document.getElementById('window-status') as HTMLElement;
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

function row(summary: SessionSummary, onPrimary: () => void, onCopy: () => void): HTMLElement {
  const rowEl = document.createElement('div');
  rowEl.className = 'session-row';
  const main = document.createElement('div');
  main.className = 'row-main';
  const top = document.createElement('div');
  top.className = 'row-top';
  const dot = document.createElement('span');
  dot.className = summary.state === 'open' ? (summary.changed ? 'dot dot-changed' : 'dot dot-open') : 'dot dot-closed';
  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = summary.name;
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = `${statusLabel(summary)} · ${relativeUpdated(summary.updatedAt)}`;
  top.append(dot, name);
  main.append(top, meta);
  const copyBtn = document.createElement('button');
  copyBtn.textContent = STRINGS.openCopy;
  copyBtn.className = 'copy-btn';
  copyBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    onCopy();
  });
  rowEl.append(main, copyBtn);
  rowEl.addEventListener('click', onPrimary);
  return rowEl;
}

// Статус текущего окна над кнопкой «Сохранить» (С-П2, С-Б4).
async function refreshWindowStatus(): Promise<void> {
  const info = await sendCommand<WindowBindingInfo>('window-info', {});
  if (info.kind === 'bound') {
    const sessions = await sendCommand<SessionSummary[]>('list');
    const own = sessions.find((s) => s.sessionId === info.sessionId);
    windowStatusEl.textContent = own ? STRINGS.windowSavedAs(own.name) : '';
  } else if (info.kind === 'copy') {
    windowStatusEl.textContent = STRINGS.stateCopyUnsaved;
  } else {
    windowStatusEl.textContent = STRINGS.windowUnsaved;
  }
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

  for (const section of [{ title: STRINGS.sectionOpen, items: active }, { title: STRINGS.sectionClosed, items: inactive }]) {
    if (section.items.length === 0) continue;
    const title = document.createElement('div');
    title.className = 'section-title';
    title.textContent = section.title;
    const count = document.createElement('span');
    count.className = 'count';
    count.textContent = String(section.items.length);
    title.append(count);
    sessionsEl.append(title);
    for (const s of section.items) {
      sessionsEl.append(row(
        s,
        () => {
          if (s.state === 'open') {
            // С-П1: фокус на связанное окно.
            sendCommand('focus', { sessionId: s.sessionId })
              .then(() => window.close())
              .catch((err: unknown) => showError(String(err instanceof Error ? err.message : err)));
          } else {
            sendCommand('restore', { sessionId: s.sessionId })
              .then(() => refresh())
              .catch((err: unknown) => showError(String(err instanceof Error ? err.message : err)));
          }
        },
        () => {
          // С-П3: открыть копию в новом окне.
          sendCommand('copy', { sessionId: s.sessionId })
            .then(() => refreshWindowStatus())
            .catch((err: unknown) => showError(String(err instanceof Error ? err.message : err)));
        },
      ));
    }
  }
  if (active.length === 0 && inactive.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'meta';
    empty.textContent = STRINGS.popupEmpty;
    sessionsEl.append(empty);
  }
  await refreshWindowStatus();
}

saveBtn.addEventListener('click', () => {
  // С-П2: «Сохранить» для текущего окна. Связанное — новая версия; несвязанное —
  // поле имени; копия без sessionId — диалог имени с предложением (7.4).
  sendCommand('save', {})
    .then(() => refresh())
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('name-required') || message.includes('copy-name-required')) {
        const suggestion = message.includes('copy-name-required:') ? message.split('copy-name-required:')[1] : '';
        if (suggestion) saveName.value = suggestion;
        saveName.hidden = false;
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
    showError(`${STRINGS.openPanelError}: ${err instanceof Error ? err.message : String(err)}`);
  });
});

void refresh();
