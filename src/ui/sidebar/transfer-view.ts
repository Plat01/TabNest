// Экспорт и импорт файлом (5.1-5.2, С-Б11, FR-XCH-1..4).
// UI честно называет перенос переносом файла, не синхронизацией (FR-XCH-4).

import { sendCommand } from '../common/rpc.ts';
import { STRINGS } from '../common/i18n.ts';
import { ImportPreviewItem, TabNestExport } from '../../core/transfer.ts';

export interface TransferActions {
  onError: (message: string) => void;
}

export async function renderExportDialog(
  container: HTMLElement,
  actions: TransferActions,
): Promise<void> {
  const sessions = await sendCommand<{ sessionId: string; name: string; tabCount: number; trashedAt: number | null }[]>('list');
  const active = sessions.filter((s) => s.trashedAt === null);
  container.textContent = '';

  const hint = document.createElement('p');
  hint.className = 'meta';
  hint.textContent = STRINGS.transferHint;
  container.append(hint);

  if (active.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'meta';
    empty.textContent = STRINGS.transferEmpty;
    container.append(empty);
    return;
  }

  const boxes: HTMLInputElement[] = [];
  for (const s of active) {
    const label = document.createElement('label');
    label.style.display = 'flex';
    label.style.gap = '6px';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = s.sessionId;
    boxes.push(box);
    label.append(box, document.createTextNode(`${s.name} (${s.tabCount})`));
    container.append(label);
  }

  const historyLabel = document.createElement('label');
  historyLabel.style.display = 'flex';
  historyLabel.style.gap = '6px';
  const historyBox = document.createElement('input');
  historyBox.type = 'checkbox';
  historyLabel.append(historyBox, document.createTextNode(STRINGS.exportWithHistory));
  container.append(historyLabel);

  const btn = document.createElement('button');
  btn.className = 'primary';
  btn.textContent = STRINGS.exportAction;
  btn.addEventListener('click', () => {
    const ids = boxes.filter((b) => b.checked).map((b) => b.value);
    if (ids.length === 0) {
      actions.onError(STRINGS.sessionRequired);
      return;
    }
    sendCommand('export', { sessionIds: ids, includeHistory: historyBox.checked })
      .catch((err: unknown) => actions.onError(String(err instanceof Error ? err.message : err)));
  });
  container.append(btn);
}

export async function renderImportPreview(
  container: HTMLElement,
  text: string,
  actions: TransferActions,
): Promise<void> {
  const { file, preview } = await sendCommand<{ file: Pick<TabNestExport, 'formatVersion' | 'sourceBrowser' | 'exportedAt'>; preview: ImportPreviewItem[] }>('import', { text });
  container.textContent = '';

  if (preview.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'meta';
    empty.textContent = STRINGS.importNothing;
    container.append(empty);
    return;
  }

  const decisions: { sessionId: string; action: 'add' | 'replace' | 'skip'; name?: string }[] = [];

  for (const item of preview) {
    const row = document.createElement('div');
    row.className = 'session-row';
    const left = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = item.name;
    const meta = document.createElement('div');
    meta.className = 'meta';
    const parts = [STRINGS.tabsCount(item.tabCount)];
    if (item.exists) parts.push(STRINGS.importAlreadyExists);
    if (item.nameConflict) parts.push(STRINGS.importNameTaken);
    meta.textContent = parts.join(' · ');
    left.append(name, meta);

    const select = document.createElement('select');
    const optionAdd = document.createElement('option');
    optionAdd.value = 'add';
    optionAdd.textContent = STRINGS.importActionAdd;
    const optionReplace = document.createElement('option');
    optionReplace.value = 'replace';
    optionReplace.textContent = STRINGS.importActionReplace;
    const optionSkip = document.createElement('option');
    optionSkip.value = 'skip';
    optionSkip.textContent = STRINGS.importActionSkip;
    select.append(optionAdd, optionReplace, optionSkip);
    if (item.exists) select.value = 'replace';
    else select.value = 'add';

    // Совпадающие имена: суффикс источника по умолчанию, имя можно поправить (FR-XCH-3).
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.value = item.suggestedName;
    nameInput.style.display = item.nameConflict ? 'block' : 'none';

    select.addEventListener('change', () => {
      nameInput.style.display = select.value !== 'skip' && item.nameConflict ? 'block' : 'none';
    });

    if (item.exists) {
      const warn = document.createElement('div');
      warn.className = 'meta';
      warn.textContent = STRINGS.importReplaceOpenWarning;
      left.append(warn);
    }

    decisions.push({ sessionId: item.sessionId, action: 'add' });
    select.addEventListener('change', () => {
      const d = decisions.find((x) => x.sessionId === item.sessionId);
      if (d) d.action = select.value as 'add' | 'replace' | 'skip';
    });
    nameInput.addEventListener('input', () => {
      const d = decisions.find((x) => x.sessionId === item.sessionId);
      if (d) d.name = nameInput.value;
    });

    row.append(left, select);
    container.append(row, nameInput);
  }

  const applyBtn = document.createElement('button');
  applyBtn.className = 'primary';
  applyBtn.textContent = STRINGS.importApply;
  applyBtn.addEventListener('click', () => {
    sendCommand<{ added: number; replaced: number; skipped: number }>('import-apply', { text, decisions })
      .then((res) => {
        container.textContent = STRINGS.importDone(res.added, res.replaced, res.skipped);
      })
      .catch((err: unknown) => actions.onError(String(err instanceof Error ? err.message : err)));
  });
  container.append(applyBtn);
}
