// Боковая панель — полный менеджер сессий (FR-UI-2, сценарии С-Б1–С-Б12).
// Список с поиском, детали сессии, корзина; обновление по событиям фона.

import { getAdapter } from '../../platform/adapter.ts';
import { sendCommand } from '../common/rpc.ts';
import { STRINGS, relativeUpdated, statusLabel } from '../common/i18n.ts';
import { SessionSummary } from '../../core/types.ts';
import { renderSessionDetails } from './session-view.ts';
import { renderTrashView } from './trash-view.ts';
import { renderExportDialog, renderImportPreview } from './transfer-view.ts';

const adapter = getAdapter();

const titleEl = document.getElementById('title') as HTMLElement;
const searchInput = document.getElementById('search') as HTMLInputElement;
const listEl = document.getElementById('list') as HTMLElement;
const listView = document.getElementById('list-view') as HTMLElement;
const detailsView = document.getElementById('details-view') as HTMLElement;
const detailsEl = document.getElementById('details') as HTMLElement;
const backBtn = document.getElementById('back-btn') as HTMLButtonElement;
const trashView = document.getElementById('trash-view') as HTMLElement;
const trashListEl = document.getElementById('trash-list') as HTMLElement;
const trashBtn = document.getElementById('trash-btn') as HTMLButtonElement;
const trashBackBtn = document.getElementById('trash-back-btn') as HTMLButtonElement;
const exportBtn = document.getElementById('export-btn') as HTMLButtonElement;
const importBtn = document.getElementById('import-btn') as HTMLButtonElement;
const transferView = document.getElementById('transfer-view') as HTMLElement;
const transferBody = document.getElementById('transfer-body') as HTMLElement;
const transferBackBtn = document.getElementById('transfer-back-btn') as HTMLButtonElement;
const importFileInput = document.getElementById('import-file') as HTMLInputElement;
const errorEl = document.getElementById('error') as HTMLElement;

titleEl.textContent = STRINGS.sidebarTitle;
searchInput.placeholder = STRINGS.searchPlaceholder;
backBtn.textContent = STRINGS.back;
trashBackBtn.textContent = STRINGS.back;
trashBtn.textContent = STRINGS.trash;
exportBtn.textContent = STRINGS.exportAction;
importBtn.textContent = STRINGS.importAction;
transferBackBtn.textContent = STRINGS.back;

function showError(message: string): void {
  errorEl.textContent = message;
}

function showView(view: 'list' | 'details' | 'trash' | 'transfer'): void {
  listView.hidden = view !== 'list';
  detailsView.hidden = view !== 'details';
  trashView.hidden = view !== 'trash';
  transferView.hidden = view !== 'transfer';
}

// ---------- Список сессий (2.1) ----------

function sessionRow(summary: SessionSummary, onClick: () => void): HTMLElement {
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
  if (summary.changed) meta.classList.add('changed');
  top.append(dot, name);
  main.append(top, meta);
  rowEl.append(main);
  rowEl.addEventListener('click', onClick);
  return rowEl;
}

async function refreshList(): Promise<void> {
  const sessions = await sendCommand<SessionSummary[]>('search', { query: searchInput.value });
  const active = sessions.filter((s) => s.state === 'open');
  const inactive = sessions.filter((s) => s.state !== 'open');
  listEl.textContent = '';
  for (const section of [{ title: STRINGS.sectionOpen, items: active }, { title: STRINGS.sectionClosed, items: inactive }]) {
    if (section.items.length === 0) continue;
    const title = document.createElement('div');
    title.className = 'section-title';
    title.textContent = section.title;
    const count = document.createElement('span');
    count.className = 'count';
    count.textContent = String(section.items.length);
    title.append(count);
    listEl.append(title);
    for (const s of section.items) {
      listEl.append(sessionRow(s, () => {
        showView('details');
        renderSessionDetails(detailsEl, s.sessionId, {
          onBack: () => {
            showView('list');
            void refreshList();
          },
          onChanged: () => void refreshList(),
          onError: showError,
        }).catch((err: unknown) => showError(String(err instanceof Error ? err.message : err)));
      }));
    }
  }
  if (active.length === 0 && inactive.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'meta';
    empty.textContent = STRINGS.sidebarEmpty;
    listEl.append(empty);
  }
}

// Поиск (2.4): подстрока без регистра; фильтрация командой фона.
let searchTimer: ReturnType<typeof setTimeout> | null = null;
searchInput.addEventListener('input', () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void refreshList(), 150);
});

// Обновление списка по событиям фона (без перезагрузки панели).
adapter.onMessage((message) => {
  const msg = message as { broadcast?: string };
  if (msg && typeof msg === 'object' && msg.broadcast === 'index-changed') {
    if (!detailsView.hidden) return;
    void refreshList().catch(() => undefined);
  }
});

// ---------- Корзина (2.5) ----------

trashBtn.addEventListener('click', () => {
  showView('trash');
  renderTrashView(trashListEl, { onError: showError }).catch((err: unknown) => showError(String(err)));
});

trashBackBtn.addEventListener('click', () => {
  showView('list');
  void refreshList();
});

backBtn.addEventListener('click', () => {
  showView('list');
  void refreshList();
});

// ---------- Экспорт и импорт файлом (5.1-5.2) ----------

exportBtn.addEventListener('click', () => {
  showView('transfer');
  transferBody.textContent = '';
  renderExportDialog(transferBody, { onError: showError }).catch((err: unknown) => showError(String(err)));
});

importBtn.addEventListener('click', () => {
  importFileInput.click();
});

importFileInput.addEventListener('change', () => {
  const file = importFileInput.files?.[0];
  if (!file) return;
  void file.text().then((text) => {
    showView('transfer');
    transferBody.textContent = '';
    renderImportPreview(transferBody, text, { onError: showError })
      .catch((err: unknown) => showError(String(err instanceof Error ? err.message : err)));
  });
  importFileInput.value = '';
});

transferBackBtn.addEventListener('click', () => {
  showView('list');
  void refreshList();
});

void refreshList().catch((err: unknown) => showError(String(err instanceof Error ? err.message : err)));
